import type { z } from 'zod'
import { config } from '@/config'
import { fakeProvider } from './fake'
import { AiError, analysisSchema, readingSchema, type AiProvider, type AnalysisInput } from './provider'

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
  if (!parsed.success) throw new AiError('AI returned output in the wrong shape', false, raw)
  return { output: parsed.data, raw }
}

export function createAi(provider: AiProvider = fakeProvider) {
  return {
    provider,
    readText: (text: string) => call(readingSchema, (signal) => provider.readText(text, signal)),
    writeAnalysis: (input: AnalysisInput) =>
      call(analysisSchema, (signal) => provider.writeAnalysis(input, signal)),
  }
}
export type Ai = ReturnType<typeof createAi>
