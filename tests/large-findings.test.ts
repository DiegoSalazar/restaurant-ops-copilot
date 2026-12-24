import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { fakeProvider } from '@/ai/fake'
import type { AiProvider, AnalysisInput } from '@/ai/provider'
import { config } from '@/config'
import { eventSchema } from '@/core/events'
import type { Evidence } from '@/core/evidence'
import { addTotals, prioritize, totalsOf } from '@/core/priority'
import { pool } from '@/server/db'
import { newRestaurant, sampleFor, send, startWorker, waitForGrouped, waitForSettled } from './harness'

const event = (index: number, fields: object) =>
  eventSchema.parse({ event_id: `evt_${index}`, order_id: 'order_1', timestamp: '2026-07-20T17:55:00Z', ...fields })

describe('running totals', () => {
  const evidence: Evidence[] = [
    { event: event(1, { type: 'delivery_delay', delay_minutes: 25 }), problems: ['late_delivery'] },
    { event: event(2, { type: 'customer_complaint', message: 'Cold' }), problems: ['food_quality'] },
    { event: event(3, { type: 'refund' }), problems: ['refund'] },
    { event: event(4, { type: 'cancellation' }), problems: ['cancellation'] },
    { event: event(5, { type: 'negative_review', rating: 1, message: 'Cold' }), problems: ['food_quality'] },
    { event: event(6, { type: 'store_availability', available: false }), problems: ['store_unavailable'] },
  ]

  it('match a full count after every event, in either direction', () => {
    for (const list of [evidence, evidence.toReversed()]) {
      let totals = totalsOf([])
      list.forEach((item, index) => {
        totals = addTotals(totals, totalsOf([item]))
        expect(totals).toEqual(totalsOf(list.slice(0, index + 1)))
      })
    }
  })

  it('count every customer report in the reason', () => {
    const late: Evidence = { event: evidence[1]!.event, problems: ['late_delivery'] }
    expect(prioritize(totalsOf([evidence[1]!, late]))).toEqual({ priority: 'medium', reason: '2 customer reports' })
  })
})

describe('a finding with many events', () => {
  let boss: PgBoss
  const inputs: AnalysisInput[] = []
  const usual = config.analysisEventLimit
  const provider: AiProvider = {
    ...fakeProvider,
    writeAnalysis: (input, signal) => {
      inputs.push(input)
      return fakeProvider.writeAnalysis(input, signal)
    },
  }
  beforeAll(async () => {
    config.analysisEventLimit = 2
    boss = await startWorker(provider)
  })
  afterAll(async () => {
    config.analysisEventLimit = usual
    await boss.stop({ graceful: false })
  })

  it('sends the AI only the newest events, but settles and counts them all', async () => {
    const restaurantId = await newRestaurant()
    await Promise.all(sampleFor(restaurantId).map((e) => send(boss, restaurantId, e)))
    const [finding] = await waitForSettled(restaurantId)
    expect(inputs.at(-1)!.evidence.map((e) => e.event.event_id)).toEqual(['evt_1002', 'evt_1003'])
    // The delay is in the oldest event, which the AI didn't get.
    expect(finding.priority_reason).toBe('2 reports of missing items, delivery 42 minutes late')
    const { rows } = await pool.query('select distinct status from events where restaurant_id = $1', [restaurantId])
    expect(rows).toEqual([{ status: 'ready' }])
  })

  it('counts the evidence of a finding from before totals were kept', async () => {
    const restaurantId = await newRestaurant()
    const [delay, complaint] = sampleFor(restaurantId)
    await send(boss, restaurantId, delay)
    await waitForSettled(restaurantId)
    await pool.query('update findings set totals = null where restaurant_id = $1', [restaurantId])

    await send(boss, restaurantId, complaint)
    await waitForGrouped(restaurantId, 'evt_1002')
    const [finding] = await waitForSettled(restaurantId)
    expect(finding.totals).toMatchObject({ longestDelay: 42, customerReports: 1 })
  })
})
