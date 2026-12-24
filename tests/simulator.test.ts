import type { PgBoss } from 'pg-boss'
import { afterAll, afterEach, beforeAll, describe, expect, it, vi } from 'vitest'
import { createAi } from '@/ai'
import { fakeProvider } from '@/ai/fake'
import type { AiProvider, AnalysisInput, Correction } from '@/ai/provider'
import { eventSchema } from '@/core/events'
import type { Evidence } from '@/core/evidence'
import { buildFacts } from '@/core/facts'
import { migrate } from '@/server/migrate'
import { createBoss } from '@/server/queue'
import { crashNextAnalysis, setAiFailure, withSimulator } from '@/server/simulator'
import { getFinding } from '@/server/views'
import { registerWorkers } from '@/worker/worker'
import sample from '../examples/sample-events.json'
import { newRestaurant, sampleFor, send, waitForSettled } from './harness'

beforeAll(() => migrate())
afterEach(() => setAiFailure(null))

const evidence: Evidence[] = sample.map((event) => ({ event: eventSchema.parse(event), problems: [] }))
const input: AnalysisInput = {
  restaurantId: 'rest_test',
  evidence,
  facts: buildFacts(evidence),
  unknowns: [],
  timeZone: 'America/New_York',
  handledActions: [],
}
const cite = (text: string) => ({ text, event_ids: sample.map((event) => event.event_id) })

/** Stands in for a real model: it isn't the fake AI, and it keeps the corrections it was sent. */
function realModel(answer: string) {
  const corrections: (Correction | undefined)[] = []
  const provider: AiProvider = {
    ...fakeProvider,
    name: 'real',
    simulated: false,
    async writeAnalysis(_input, _signal, correction) {
      corrections.push(correction)
      return { issue: 'Missing items', summary: [cite(answer)], actions: [cite('Contact the affected customer')] }
    },
  }
  return { ai: withSimulator(createAi(provider)), corrections }
}

it('tells the real AI why its claims were rejected', async () => {
  const { ai, corrections } = realModel('Multiple customers reported missing items.')
  await ai.writeAnalysis(input)
  expect(corrections).toHaveLength(2)
  expect(corrections[1]!.problems[0]).toContain('do not identify customers')
})

it('crashes one worker once, however many are analyzing', async () => {
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  const { ai } = realModel('Items were missing.')
  await crashNextAnalysis()
  await Promise.all([ai.writeAnalysis(input), ai.writeAnalysis(input), ai.writeAnalysis(input)])
  await ai.writeAnalysis(input)
  expect(kill.mock.calls).toEqual([[process.pid, 'SIGKILL']])
  kill.mockRestore()
})

describe('with unsupported claims switched on', () => {
  let boss: PgBoss
  afterAll(() => boss.stop({ graceful: false }))

  it("rejects the assignment's two claims, saves the rewrite, and labels it as simulated", async () => {
    const { ai, corrections } = realModel('Items were missing.')
    await setAiFailure('unsupported_claims')
    boss = createBoss('worker')
    const restaurantId = await newRestaurant()
    // Queue all three before the worker starts, so they share one analysis.
    await boss.start()
    for (const event of sampleFor(restaurantId)) await send(boss, restaurantId, event)
    await registerWorkers(boss, ai)

    const [{ id }] = await waitForSettled(restaurantId)
    const finding = await getFinding(restaurantId, id)
    expect(finding).toMatchObject({
      processing: 'ready',
      simulated: true,
      summary: [{ text: 'Two reports mention missing items, and one order was delayed by 42 minutes.' }],
      actions: [
        { text: 'Review the packaging workflow' },
        { text: 'Contact the affected customer' },
        { text: 'Check whether delays are concentrated with a specific delivery provider' },
      ],
      analysis: { provider: 'fake', model: 'scripted', attempts: 1 },
    })
    expect(finding!.analysis!.rejected).toEqual([
      {
        text: 'Multiple customers reported missing items, including one order delayed by 42 minutes.',
        reason: '"customers": the events do not identify customers',
      },
      {
        text: 'Review the packaging workflow during the evening shift',
        reason: '"evening shift": the events do not say which shift or part of the day this was',
      },
    ])
    expect(corrections).toEqual([])
  })
})
