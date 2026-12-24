import type { z } from 'zod'
import { config } from '@/config'
import { checkDraft } from '@/core/claims'
import { fakeProvider } from './fake'
import {
  AiError,
  analysisSchema,
  MalformedOutputError,
  readingSchema,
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
  const check = (output: Analysis) => checkDraft(output, input.evidence, input.timeZone)

  const first = await ask().catch((error) => {
    if (!(error instanceof MalformedOutputError)) throw error
    return ask({ previous: error.rawOutput, problems: [error.message] })
  })
  const draft = check(first.output)
  if (!draft.rejected.length) return { provider, output: draft.checked, rejected: [], raw: [first.raw] }

  const problems = draft.rejected.map(({ text, reason }) => `"${text}" was rejected: ${reason}`)
  try {
    const second = await ask({ previous: first.output, problems })
    const rewrite = check(second.output)
    return {
      provider,
      output: rewrite.checked,
      rejected: [...draft.rejected, ...rewrite.rejected],
      raw: [first.raw, second.raw],
    }
  } catch (error) {
    // The first answer was usable apart from the rejected claims, so keep the rest of it.
    if (!(error instanceof AiError)) throw error
    return { provider, output: draft.checked, rejected: draft.rejected, raw: [first.raw] }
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
