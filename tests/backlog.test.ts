import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pool } from '@/server/db'
import { migrate } from '@/server/migrate'
import { createBoss } from '@/server/queue'
import { getDashboard } from '@/server/views'
import { newRestaurant, sampleFor, send, startWorker, waitFor } from './harness'

/** Only adds jobs. No worker runs until the last test, so they wait. */
let boss: PgBoss
beforeAll(async () => {
  await migrate()
  boss = await createBoss('web').start()
})
afterAll(async () => {
  await boss.stop({ graceful: false })
})

const moveJobs = (restaurantId: string, seconds: number) =>
  pool.query(`update pgboss.job set start_after = now() + make_interval(secs => $2) where group_id = $1`, [
    restaurantId,
    seconds,
  ])

describe('the "processing is behind" banner', () => {
  it('appears only for the restaurant whose jobs have waited too long', async () => {
    const [busy, quiet] = [await newRestaurant(), await newRestaurant()]
    for (const event of sampleFor(busy)) await send(boss, busy, event)
    expect((await getDashboard(busy)).backlog).toBeNull()

    await moveJobs(busy, -45)
    expect((await getDashboard(busy)).backlog).toEqual({ waiting: 3, oldestSeconds: 45 })
    expect((await getDashboard(quiet)).backlog).toBeNull()
  })

  it('ignores jobs that are waiting on purpose', async () => {
    const restaurantId = await newRestaurant()
    await send(boss, restaurantId, sampleFor(restaurantId)[0])
    await moveJobs(restaurantId, 7)
    expect((await getDashboard(restaurantId)).backlog).toBeNull()
  })
})

it('clears a backlog without pausing between jobs', async () => {
  const restaurantId = await newRestaurant()
  const [delay] = sampleFor(restaurantId)
  for (let i = 0; i < 40; i++) await send(boss, restaurantId, { ...delay, event_id: `evt_${i}` })

  const worker = await startWorker()
  try {
    // This takes over 10 seconds when each job is followed by a wait for the next poll.
    const allGrouped = async () => {
      const { rows } = await pool.query('select 1 from finding_events where restaurant_id = $1', [restaurantId])
      return rows.length === 40
    }
    await waitFor('40 events to join a finding', allGrouped, 5_000)
  } finally {
    await worker.stop({ graceful: false })
  }
})
