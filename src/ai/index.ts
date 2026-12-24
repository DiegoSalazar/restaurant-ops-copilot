import type { z } from 'zod'
import { config } from '@/config'
import { checkDraft, removeRejected, safeTitle, titleClaim, type Claim, type Draft } from '@/core/claims'
import { fakeProvider } from './fake'
import {
  AiError,
  analysisSchema,
  MalformedOutputError,
  readingSchema,
  verdictsSchema,
  type AiProvider,
  type Analysis,
  type AnalysisInput,
  type Correction,
} from './provider'

/** Called before each request to a real AI. Throws when a limit is reached. */
type Reserve = (restaurantId: string, call: 'read' | 'write') => Promise<void>

/** Runs one provider call with a hard time limit and refuses output of the wrong shape. */
async function call<T>(schema: z.ZodType<T>, run: (signal: AbortSignal) => Promise<unknown>) {
  const signal = AbortSignal.timeout(config.aiTimeoutMs)
  let raw: unknown
  try {
    // Race as well as signal, so a provider that ignores the signal still can't hang a worker.
    raw = await Promise.race([
      run(signal),
      new Promise<never>((_, reject) =>
        signal.addEventListener('abort', () => reject(signal.reason), { once: true }),
      ),
    ])
  } catch (error) {
    if (signal.aborted) throw new AiError(`AI call timed out after ${config.aiTimeoutMs / 1000}s`)
    if (error instanceof AiError) throw error
    throw new AiError(error instanceof Error ? error.message : String(error))
  }
  const parsed = schema.safeParse(raw)
  if (!parsed.success) throw new MalformedOutputError(raw)
  return { output: parsed.data, raw }
}

/** Models sometimes object to words that aren't there. Those objections don't count. */
export const quotes = (text: string, words: string) =>
  words.trim() !== '' && text.toLowerCase().includes(words.trim().toLowerCase())

/**
 * The second check. It reads what code has already accepted and can only remove claims, so the worst a
 * wrong verdict can do is lose a good sentence. If it fails, the code checks still stand.
 */
async function judge(provider: AiProvider, reserve: Reserve, draft: Draft, input: AnalysisInput) {
  // Our own title needs no check, and next steps are advice. Models argue with advice instead of checking facts.
  const title = draft.issue === safeTitle(input.evidence) ? [] : [titleClaim(draft, input.evidence)]
  const claims = [...title, ...draft.summary]
  if (!claims.length) return { checked: draft, rejected: [], judged: true }
  try {
    await reserve(input.restaurantId, 'write')
    const { output } = await call(verdictsSchema, (signal) => provider.judgeClaims(claims, input, signal))
    const reasonsAgainst = ({ text }: Claim) =>
      output.verdicts
        .filter((verdict) => claims[verdict.claim - 1]?.text === text && quotes(text, verdict.unsupported_words))
        .map((verdict) => `"${verdict.unsupported_words}": ${verdict.reason.replace(/\.$/, '')} (second AI check)`)
    return { ...removeRejected(draft, input.evidence, reasonsAgainst), judged: true }
  } catch (error) {
    if (!(error instanceof AiError)) throw error
    console.warn('[analyze] the second AI check did not run:', error.message)
    return { checked: draft, rejected: [], judged: false }
  }
}

/**
 * One attempt: ask, repair the shape once if needed, then check every claim. Claims that fail get
 * one rewrite. Whatever still fails is dropped, and all rejections are kept for the manager to see.
 * The result says which provider wrote it.
 */
async function writeCheckedAnalysis(provider: AiProvider, reserve: Reserve, input: AnalysisInput) {
  const ask = async (correction?: Correction) => {
    await reserve(input.restaurantId, 'write')
    return call(analysisSchema, (signal) => provider.writeAnalysis(input, signal, correction))
  }
  const check = async (output: Analysis) => {
    const byCode = checkDraft(output, input.evidence, input.timeZone)
    const byAi = await judge(provider, reserve, byCode.checked, input)
    return { ...byAi, rejected: [...byCode.rejected, ...byAi.rejected] }
  }

  const first = await ask().catch((error) => {
    if (!(error instanceof MalformedOutputError)) throw error
    return ask({ previous: error.rawOutput, problems: [error.message] })
  })
  const draft = await check(first.output)
  const usable = { provider, output: draft.checked, rejected: draft.rejected, judged: draft.judged, raw: [first.raw] }
  if (!draft.rejected.length) return usable

  const problems = draft.rejected.map(({ text, reason }) => `"${text}" was rejected: ${reason}`)
  try {
    const second = await ask({ previous: first.output, problems })
    const rewrite = await check(second.output)
    return {
      provider,
      output: rewrite.checked,
      rejected: [...draft.rejected, ...rewrite.rejected],
      judged: rewrite.judged,
      raw: [first.raw, second.raw],
    }
  } catch (error) {
    // The first answer was usable apart from the rejected claims, so keep the rest of it.
    if (!(error instanceof AiError)) throw error
    return usable
  }
}

export function createAi(provider: AiProvider = fakeProvider, limit?: Reserve) {
  // The scripted AI is free, so it has no limits.
  const reserve: Reserve = async (...args) => {
    if (!provider.simulated) await limit?.(...args)
  }
  return {
    provider,
    async readText(restaurantId: string, text: string) {
      await reserve(restaurantId, 'read')
      return call(readingSchema, (signal) => provider.readText(text, signal))
    },
    writeAnalysis: (input: AnalysisInput) => writeCheckedAnalysis(provider, reserve, input),
  }
}
export type Ai = ReturnType<typeof createAi>
