import Anthropic from '@anthropic-ai/sdk'
import { zodOutputFormat } from '@anthropic-ai/sdk/helpers/zod'
import type { z } from 'zod'
import { AiError, analysisSchema, isTemporary, parseJson, readingSchema, verdictsSchema, type AiProvider } from './provider'
import { ANALYSIS_PROMPT, analysisMessage, JUDGE_PROMPT, judgeMessage, READING_PROMPT, readingMessage } from './prompts'

type Client = { messages: Pick<Anthropic['messages'], 'create'> }

/** The SDK's own retries are off, because the worker retries with waits the dashboard can show. */
export function createClaudeProvider(
  apiKey: string,
  model = 'claude-opus-5-6',
  client: Client = new Anthropic({ apiKey, maxRetries: 0 }),
  judgeModel = model,
): AiProvider {
  /** The model gets no tools, so the worst a hostile message can do is produce bad text. */
  async function ask(
    system: string,
    content: string,
    schema: z.ZodType,
    signal: AbortSignal,
    askModel = model,
  ): Promise<unknown> {
    const response = await client.messages
      .create(
        {
          model: askModel,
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

    return parseJson(response.content.findLast((block) => block.type === 'text')?.text ?? '')
  }

  return {
    name: 'claude',
    model,
    simulated: false,
    readText: (text, signal) => ask(READING_PROMPT, readingMessage(text), readingSchema, signal),
    writeAnalysis: (input, signal, correction) =>
      ask(ANALYSIS_PROMPT, analysisMessage(input, correction), analysisSchema, signal),
    judgeClaims: (claims, input, signal) =>
      ask(JUDGE_PROMPT, judgeMessage(claims, input), verdictsSchema, signal, judgeModel),
  }
}

function toAiError(error: unknown): AiError {
  if (!(error instanceof Anthropic.APIError)) return new AiError(error instanceof Error ? error.message : String(error))
  return new AiError(error.message, !isTemporary(error.status))
}
