import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pool } from '@/server/db'
import { newRestaurant, sampleFor, send, startWorker, waitForGrouped, waitForSettled } from './harness'

let boss: PgBoss
beforeAll(async () => {
  boss = await startWorker()
})
afterAll(async () => {
  await boss.stop({ graceful: false })
})

const EXPECTED = {
  event_ids: ['evt_1001', 'evt_1002', 'evt_1003'],
  priority: 'high',
  priority_reason: '2 reports of missing items, delivery 42 minutes late',
}

const ORDERS = [
  [0, 1, 2],
  [0, 2, 1],
  [1, 0, 2],
  [1, 2, 0],
  [2, 0, 1],
  [2, 1, 0],
]

describe('grouping events into findings', () => {
  it.concurrent.each(ORDERS)('builds the same finding when the sample arrives as %i, %i, %i', async (...order) => {
    const restaurantId = await newRestaurant()
    const events = sampleFor(restaurantId)
    for (const index of order) {
      await send(boss, restaurantId, events[index])
      await waitForGrouped(restaurantId, events[index]!.event_id)
    }
    const findings = await waitForSettled(restaurantId)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject(EXPECTED)
  })

  it('builds the same finding when related events are processed at the same time', async () => {
    const restaurantId = await newRestaurant()
    await Promise.all(sampleFor(restaurantId).map((event) => send(boss, restaurantId, event)))
    await Promise.all(sampleFor(restaurantId).map((event) => waitForGrouped(restaurantId, event.event_id)))
    const findings = await waitForSettled(restaurantId)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject(EXPECTED)
  })

  it('keeps the same problem apart when it happens more than four hours later', async () => {
    const restaurantId = await newRestaurant()
    const [delay] = sampleFor(restaurantId)
    const later = { ...delay, event_id: 'evt_later', order_id: 'order_9', timestamp: '2026-07-20T21:55:00Z' }
    await send(boss, restaurantId, delay)
    await send(boss, restaurantId, later)
    await waitForGrouped(restaurantId, 'evt_1001')
    await waitForGrouped(restaurantId, 'evt_later')
    expect(await waitForSettled(restaurantId)).toHaveLength(2)
  })

  it('starts a new, linked finding when a related event follows a resolved one', async () => {
    const restaurantId = await newRestaurant()
    const [delay, complaint] = sampleFor(restaurantId)
    await send(boss, restaurantId, delay)
    const [first] = await waitForSettled(restaurantId)
    await pool.query(`update findings set state = 'resolved', resolved_at = now() where id = $1`, [first.id])

    await send(boss, restaurantId, complaint)
    const [second] = await waitForSettled(restaurantId)
    expect(second).toMatchObject({ event_ids: ['evt_1002'], previous_finding_id: first.id })
  })
})
