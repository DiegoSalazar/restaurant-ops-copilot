import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, describe, expect, it } from 'vitest'
import { pool } from '@/server/db'
import { migrate } from '@/server/migrate'
import { createBoss } from '@/server/queue'
import { getDashboard } from '@/server/views'
import { newRestaurant, sampleFor, send } from './harness'

/** No worker runs in this file, so jobs wait forever. */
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
