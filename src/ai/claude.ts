import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import type { z } from 'zod'
import { config } from '@/config'
import { AiError, analysisSchema, readingSchema, type AiProvider } from './provider'
import { ANALYSIS_PROMPT, analysisMessage, READING_PROMPT, readingMessage } from './prompts'

type Client = { messages: Pick<Anthropic['messages'], 'create'> }

/** The SDK's own retries are off, because the worker retries with waits the dashboard can show. */
export function createClaudeProvider(
  apiKey: string,
  client: Client = new Anthropic({ apiKey, maxRetries: 0 }),
): AiProvider {
  /** The model gets no tools, so the worst a hostile message can do is produce bad text. */
  async function ask(system: string, content: string, schema: z.ZodType, signal: AbortSignal): Promise<unknown> {
    const response = await client.messages
      .create(
        {
          model: config.aiModel,
          max_tokens: 16_000,
          system,
          messages: [{ role: 'user', content }],
          output_config: { effort: 'low', format: zodOutputFormat(schema) },
        },
        { signal },
      )
      .catch((error: unknown) => {
        throw toAiError(error)
      })
    if (response.stop_reason === 'refusal') throw new AiError('The AI declined to answer')
    if (response.stop_reason === 'max_tokens') throw new AiError('The AI ran out of room before finishing')

    const text = response.content.findLast((block) => block.type === 'text')?.text ?? ''
    try {
      return JSON.parse(text)
    } catch {
      // Not JSON, so our shape check will reject it and keep the text for "How this was made".
      return text
    }
  }

  return {
    name: 'claude',
    model: config.aiModel,
    simulated: false,
    readText: (text, signal) => ask(READING_PROMPT, readingMessage(text), readingSchema, signal),
    writeAnalysis: (input, signal, correction) =>
      ask(ANALYSIS_PROMPT, analysisMessage(input, correction), analysisSchema, signal),
  }
}

/** A bad key or a rejected request fails the same way every time. Rate limits and outages may not. */
function toAiError(error: unknown): AiError {
  if (!(error instanceof Anthropic.APIError)) return new AiError(error instanceof Error ? error.message : String(error))
  const status: number | undefined = error.status
  const temporary = status === undefined || status >= 500 || [408, 409, 429].includes(status)
  return new AiError(error.message, !temporary)
}
