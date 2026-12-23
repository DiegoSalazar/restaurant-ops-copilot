import { z } from 'zod'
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
export type Reading = z.infer<typeof readingSchema>
export type Analysis = z.infer<typeof analysisSchema>

export type AnalysisInput = {
  evidence: Evidence[]
  facts: Facts
  /** Actions the manager already handled, so the AI doesn't suggest them again. */
  handledActions: string[]
}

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
  writeAnalysis(input: AnalysisInput, signal: AbortSignal): Promise<unknown>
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
