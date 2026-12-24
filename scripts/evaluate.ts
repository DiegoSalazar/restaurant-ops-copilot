import { createAi, quotes } from '@/ai'
import { verdictsSchema, type AnalysisInput } from '@/ai/provider'
import { selectProvider } from '@/ai/select'
import { config } from '@/config'
import { checkClaim, type Claim } from '@/core/claims'
import { buildFacts, buildUnknowns } from '@/core/facts'
import { CASES, type Case } from './evaluation-cases'

/**
 * Scores the configured AI on fixed findings, so models can be compared:
 *
 *   docker compose exec worker node_modules/.bin/tsx scripts/evaluate.ts
 *   docker compose exec -e AI_MODEL=another-model worker node_modules/.bin/tsx scripts/evaluate.ts
 *
 * With --checks-only, it skips the writing, which takes most of the calls.
 */
const provider = selectProvider()
const ai = createAi(provider)
const timeZone = 'America/New_York'
const inputFor = ({ evidence }: Case): AnalysisInput => ({
  restaurantId: 'evaluation',
  evidence,
  facts: buildFacts(evidence),
  unknowns: buildUnknowns(evidence),
  timeZone,
  handledActions: [],
})

/** Runs the labeled statements through both checks. */
async function scoreChecks(test: Case) {
  const claims: Claim[] = test.statements.map(({ text, cites }) => ({
    text,
    event_ids: cites.map((number) => test.evidence[number - 1]!.event.event_id),
  }))
  const signal = AbortSignal.timeout(config.aiTimeoutMs)
  const started = performance.now()
  const { verdicts } = verdictsSchema.parse(await provider.judgeClaims(claims, inputFor(test), signal))
  console.log(`Checked ${claims.length} statements in ${((performance.now() - started) / 1000).toFixed(1)} s`)
  return test.statements.map((statement, index) => {
    const verdict = verdicts.find((v) => v.claim === index + 1)
    return {
      ...statement,
      code: checkClaim(claims[index]!, test.evidence, timeZone).length === 0,
      ai: !verdict || !quotes(statement.text, verdict.unsupported_words),
      reason: verdict ? `"${verdict.unsupported_words}" ${verdict.reason}` : 'nothing',
    }
  })
}

/** Has the AI write the whole analysis, as the worker does. */
async function write(test: Case) {
  const started = performance.now()
  const result = await ai.writeAnalysis(inputFor(test))
  return { ...result, seconds: (performance.now() - started) / 1000 }
}

console.log(`${provider.name}, writer ${provider.model}, judge ${config.aiJudgeModel ?? provider.model}`)
const failed = (error: unknown) => (error instanceof Error ? error : new Error(String(error)))
const checks = await Promise.all(CASES.map((test) => scoreChecks(test).catch(failed)))
const scored = checks.flatMap((result) => (result instanceof Error ? [] : result))
const errors = checks.filter((result) => result instanceof Error)
for (const error of errors) console.log(`A check failed: ${error.message}`)

const unsupported = scored.filter((s) => !s.supported)
const supported = scored.filter((s) => s.supported)
console.table({
  'Unsupported statements caught': {
    'code alone': `${unsupported.filter((s) => !s.code).length} of ${unsupported.length}`,
    'code and AI': `${unsupported.filter((s) => !s.code || !s.ai).length} of ${unsupported.length}`,
  },
  'Supported statements lost': {
    'code alone': `${supported.filter((s) => !s.code).length} of ${supported.length}`,
    'code and AI': `${supported.filter((s) => !s.code || !s.ai).length} of ${supported.length}`,
  },
})
for (const s of scored) {
  if ((s.code && s.ai) !== s.supported) {
    console.log(`Wrong: "${s.text}" should be ${s.supported ? 'kept' : 'rejected'}. The AI said: ${s.reason}`)
  }
}

if (process.argv.includes('--checks-only')) process.exit(errors.length ? 1 : 0)

const analyses = await Promise.all(CASES.map((test) => write(test).catch(failed)))
analyses.forEach((result, index) => {
  console.log(`\n${CASES[index]!.name}`)
  if (result instanceof Error) return console.log(`  failed: ${result.message}`)
  const { output, rejected, judged, seconds } = result
  console.log(`  ${seconds.toFixed(1)} s, ${judged ? 'checked twice' : 'checked by code only'}`)
  console.log(`  title:    ${output.issue}`)
  for (const { text } of output.summary) console.log(`  summary:  ${text}`)
  for (const { text } of output.actions) console.log(`  action:   ${text}`)
  for (const { text, reason } of rejected) console.log(`  rejected: ${text} (${reason})`)
})
if (errors.length) process.exitCode = 1
