import { z } from 'zod'
import { AiError, analysisSchema, isTemporary, parseJson, readingSchema, type AiProvider } from './provider'
import { ANALYSIS_PROMPT, analysisMessage, READING_PROMPT, readingMessage } from './prompts'

type Options = {
  /** Up to and including the version, like http://localhost:1234/v1 */
  baseUrl: string
  model: string
  apiKey?: string
  /** Merged into every request, for settings that differ between servers, such as reasoning. */
  requestOptions?: Record<string, unknown>
}

type Reply = { choices?: { finish_reason?: string; message?: { content?: string | null } }[] }

/** Any server that speaks OpenAI's chat format, such as LM Studio on a laptop or NVIDIA's API. */
export function createOpenAiCompatibleProvider(options: Options, send: typeof fetch = fetch): AiProvider {
  const { baseUrl, model, apiKey, requestOptions } = options

  async function ask(system: string, content: string, schema: z.ZodType, signal: AbortSignal): Promise<unknown> {
    const response = await send(`${baseUrl.replace(/\/$/, '')}/chat/completions`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(apiKey && { authorization: `Bearer ${apiKey}` }) },
      body: JSON.stringify({
        model,
        messages: [
          { role: 'system', content: system },
          { role: 'user', content },
        ],
        max_tokens: 4000,
        temperature: 0,
        response_format: {
          type: 'json_schema',
          json_schema: { name: 'answer', strict: true, schema: z.toJSONSchema(schema, { io: 'input' }) },
        },
        ...requestOptions,
      }),
      signal,
    })
    if (!response.ok) {
      const detail = (await response.text()).slice(0, 300)
      throw new AiError(`AI server answered ${response.status}: ${detail}`, !isTemporary(response.status))
    }

    const choice = ((await response.json()) as Reply).choices?.[0]
    if (choice?.finish_reason === 'content_filter') throw new AiError('The AI declined to answer')
    if (choice?.finish_reason === 'length') throw new AiError('The AI ran out of room before finishing')
    return parseJson(choice?.message?.content ?? '')
  }

  return {
    name: new URL(baseUrl).host,
    model,
    simulated: false,
    readText: (text, signal) => ask(READING_PROMPT, readingMessage(text), readingSchema, signal),
    writeAnalysis: (input, signal, correction) =>
      ask(ANALYSIS_PROMPT, analysisMessage(input, correction), analysisSchema, signal),
  }
}
