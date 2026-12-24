import { describe, expect, it } from 'vitest'
import { createOpenAiCompatibleProvider } from '@/ai/openai-compatible'
import { buildFacts } from '@/core/facts'

/** A provider whose HTTP calls are replaced, so no request leaves the machine. */
function providerWith(reply: () => Response, judgeModel?: string) {
  const requests: { url: string; headers: Record<string, string>; body: Record<string, unknown> }[] = []
  const send = async (url: string, init: RequestInit) => {
    requests.push({ url, headers: init.headers as Record<string, string>, body: JSON.parse(init.body as string) })
    return reply()
  }
  const provider = createOpenAiCompatibleProvider(
    {
      baseUrl: 'http://ai.test/v1/',
      model: 'small',
      judgeModel,
      apiKey: 'secret',
      requestOptions: { reasoning_effort: 'none' },
    },
    send as typeof fetch,
  )
  return { provider, requests, read: () => provider.readText('My food was late', new AbortController().signal) }
}
const answer = (content: string | null, finish_reason = 'stop') => () =>
  Response.json({ choices: [{ finish_reason, message: { content } }] })

describe('a provider that speaks the OpenAI format', () => {
  it('sends the schema, the key and extra settings, and no tools', async () => {
    const { provider, requests, read } = providerWith(answer('{"problems":["late_delivery"]}'))
    expect(await read()).toEqual({ problems: ['late_delivery'] })
    expect(provider.name).toBe('ai.test')
    expect(requests[0]).toMatchObject({
      url: 'http://ai.test/v1/chat/completions',
      headers: { authorization: 'Bearer secret' },
      body: { model: 'small', reasoning_effort: 'none', response_format: { type: 'json_schema' } },
    })
    expect(requests[0]!.body).not.toHaveProperty('tools')
  })

  it('can check claims with a different model', async () => {
    const { requests, provider } = providerWith(answer('{"verdicts":[]}'), 'large')
    const input = { restaurantId: 'rest_a', evidence: [], facts: buildFacts([]), unknowns: [], timeZone: 'UTC', handledActions: [] }
    await provider.judgeClaims([{ text: 'Items were missing.', event_ids: [] }], input, new AbortController().signal)
    await provider.writeAnalysis(input, new AbortController().signal)
    expect(requests.map((request) => request.body.model)).toEqual(['large', 'small'])
  })

  it.each([
    ['content_filter', 'declined'],
    ['length', 'ran out of room'],
  ])('treats %s as a failure', async (finishReason, expected) => {
    await expect(providerWith(answer('{', finishReason)).read()).rejects.toThrow(expected)
  })

  it('passes an empty answer or text that is not JSON to the shape check', async () => {
    expect(await providerWith(answer(null)).read()).toBe('')
    expect(await providerWith(answer('Sure! Here')).read()).toBe('Sure! Here')
  })

  it.each([
    [401, true],
    [404, true],
    [429, false],
    [503, false],
  ])('knows whether retrying a %s can help', async (status, permanent) => {
    const { read } = providerWith(() => new Response('nope', { status }))
    await expect(read()).rejects.toMatchObject({ name: 'AiError', permanent })
  })
})
