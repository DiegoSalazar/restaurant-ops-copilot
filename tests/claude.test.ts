import Anthropic from '@anthropic-ai/sdk'
import { describe, expect, it } from 'vitest'
import { createClaudeProvider } from '@/ai/claude'

/** A provider whose HTTP client is replaced, so no request leaves the machine. */
function claudeWith(reply: () => unknown) {
  const requests: Record<string, unknown>[] = []
  const create = async (request: Record<string, unknown>) => {
    requests.push(request)
    return reply()
  }
  const client = { messages: { create } } as unknown as Anthropic
  const provider = createClaudeProvider('test-key', undefined, client)
  return { requests, read: () => provider.readText('My food was late', new AbortController().signal) }
}
const message = (text: string, stop_reason = 'end_turn') => ({ stop_reason, content: [{ type: 'text', text }] })
const httpError = (status: number) => () => {
  throw Anthropic.APIError.generate(status, undefined, 'failed', new Headers())
}

describe('the Claude provider', () => {
  it('returns the JSON, and gives the model no tools', async () => {
    const { requests, read } = claudeWith(() => message('{"problems":["late_delivery"]}'))
    expect(await read()).toEqual({ problems: ['late_delivery'] })
    expect(requests[0]).toMatchObject({ model: 'claude-opus-5-6', output_config: { effort: 'low' } })
    expect(requests[0]).not.toHaveProperty('tools')
  })

  it.each([
    ['refusal', 'declined'],
    ['max_tokens', 'ran out of room'],
  ])('treats %s as a failure', async (stopReason, expected) => {
    await expect(claudeWith(() => message('{"problems":[]}', stopReason)).read()).rejects.toThrow(expected)
  })

  it('passes text that is not JSON to the shape check', async () => {
    expect(await claudeWith(() => message('Sorry, here is')).read()).toBe('Sorry, here is')
  })

  it.each([
    [401, true],
    [400, true],
    [429, false],
    [529, false],
  ])('knows whether retrying a %s can help', async (status, permanent) => {
    await expect(claudeWith(httpError(status)).read()).rejects.toMatchObject({ name: 'AiError', permanent })
  })
})
