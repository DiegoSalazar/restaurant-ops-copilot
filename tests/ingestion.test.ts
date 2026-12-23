import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pool } from '@/server/db'
import { newRestaurant, openFindings, sampleFor, send, startWorker, waitForSettled } from './harness'

let boss: PgBoss
beforeAll(async () => {
  boss = await startWorker()
})
afterAll(async () => {
  await boss.stop({ graceful: false })
})

describe('receiving events', () => {
  it('turns the same event sent five times at once into one event and one finding', async () => {
    const restaurantId = await newRestaurant()
    const [event] = sampleFor(restaurantId)

    const results = await Promise.all(Array.from({ length: 5 }, () => send(boss, restaurantId, event)))
    expect(results.map((r) => r.status).sort()).toEqual([
      'accepted',
      'duplicate',
      'duplicate',
      'duplicate',
      'duplicate',
    ])

    const findings = await waitForSettled(restaurantId)
    expect(findings).toHaveLength(1)
    expect(findings[0]).toMatchObject({ event_ids: ['evt_1001'], evidence_version: 1, ready_analyses: 1 })

    // A copy that arrives after processing changes nothing either.
    expect(await send(boss, restaurantId, event)).toMatchObject({ status: 'duplicate' })
    const { rows } = await pool.query('select count(*)::int as n from events where restaurant_id = $1', [restaurantId])
    expect(rows[0].n).toBe(1)
    expect(await openFindings(restaurantId)).toEqual(findings)
  })

  it('refuses a reused ID with different content and keeps the original', async () => {
    const restaurantId = await newRestaurant()
    const [event] = sampleFor(restaurantId)
    await send(boss, restaurantId, event)
    expect(await send(boss, restaurantId, { ...event, delay_minutes: 5 })).toMatchObject({ status: 'conflict' })
    const { rows } = await pool.query('select payload from events where restaurant_id = $1', [restaurantId])
    expect(rows[0].payload.delay_minutes).toBe(42)
  })

  it('names the bad fields and saves nothing when an event is invalid', async () => {
    const restaurantId = await newRestaurant()
    const [event] = sampleFor(restaurantId)
    const bad = await send(boss, restaurantId, { ...event, delay_minutes: 'lots', timestamp: 'yesterday' })
    expect(bad).toMatchObject({ status: 'invalid', errors: [{ field: 'timestamp' }, { field: 'delay_minutes' }] })
    expect(await send(boss, restaurantId, { ...event, type: 'alien_landing' })).toMatchObject({
      status: 'invalid',
      errors: [{ field: 'type' }],
    })
    expect(await send(boss, restaurantId, { ...event, restaurant_id: 'rest_other' })).toMatchObject({
      status: 'invalid',
      errors: [{ field: 'restaurant_id' }],
    })
    const { rowCount } = await pool.query('select 1 from events where restaurant_id = $1', [restaurantId])
    expect(rowCount).toBe(0)
  })
})
