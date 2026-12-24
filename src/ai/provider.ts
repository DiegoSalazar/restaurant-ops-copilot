import { z } from 'zod'
import type { Claim } from '@/core/claims'
import type { Evidence } from '@/core/evidence'
import type { Facts } from '@/core/facts'
import { PROBLEMS } from '@/core/problems'

export const readingSchema = z.object({ problems: z.array(z.enum(PROBLEMS)) })

const citedText = z.object({ text: z.string().trim().min(1).max(500), event_ids: z.array(z.string()).min(1) })
export const analysisSchema = z.object({
  issue: z.string().trim().min(1).max(120),
  summary: z.array(citedText).min(1).max(5),
  actions: z.array(citedText).min(1).max(4),
})
/** An objection has to quote the words it's about. Code checks that they're really there. */
export const verdictsSchema = z.object({
  verdicts: z.array(z.object({ claim: z.number().int(), unsupported_words: z.string().max(500), reason: z.string().max(500) })),
})
export type Reading = z.infer<typeof readingSchema>
export type Analysis = z.infer<typeof analysisSchema>

export type AnalysisInput = {
  restaurantId: string
  evidence: Evidence[]
  facts: Facts
  /** Things the AI must not state, because no event supports them. */
  unknowns: string[]
  timeZone: string
  /** Actions the manager already handled, so the AI doesn't suggest them again. */
  handledActions: string[]
}

/** Sent with a second request: the AI's previous answer, and what our code found wrong with it. */
export type Correction = { previous: unknown; problems: string[] }

/**
 * The only thing the rest of the app knows about an AI vendor. Providers return whatever the
 * model said as `unknown`; checking it is our job, not theirs.
 */
export interface AiProvider {
  readonly name: string
  readonly model: string
  /** True for the scripted stand-in, so the UI can label its output. */
  readonly simulated: boolean
  readText(text: string, signal: AbortSignal): Promise<unknown>
  writeAnalysis(input: AnalysisInput, signal: AbortSignal, correction?: Correction): Promise<unknown>
  /** Decides for each claim whether the events it cites support it. */
  judgeClaims(claims: Claim[], input: AnalysisInput, signal: AbortSignal): Promise<unknown>
}

export class AiError extends Error {
  constructor(
    message: string,
    /** Permanent errors (a bad key, a rejected request) can't be fixed by retrying. */
    readonly permanent = false,
    /** What the model returned, when it returned something we couldn't use. */
    readonly rawOutput?: unknown,
  ) {
    super(message)
    this.name = 'AiError'
  }
}

/** The answer had the wrong shape. Worth one repair request before the attempt counts as failed. */
export class MalformedOutputError extends AiError {
  constructor(rawOutput: unknown) {
    super('AI returned output in the wrong shape', false, rawOutput)
  }
}

/** Our own limit refused the call. The minute passes by itself, but a spent day can't be retried. */
export class AiLimitError extends AiError {
  constructor(
    message: string,
    readonly unit: 'minute' | 'day',
  ) {
    super(message, unit === 'day')
  }
}

/** Rate limits, timeouts and outages may pass. Any other rejected request fails the same way again. */
export const isTemporary = (status: number | undefined) =>
  status === undefined || status >= 500 || [408, 409, 429].includes(status)

/** Text that isn't JSON is returned as is. The shape check rejects it and keeps it for the manager to see. */
export function parseJson(text: string): unknown {
  try {
    return JSON.parse(text)
  } catch {
    return text
  }
}
