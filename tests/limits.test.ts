import type { PgBoss } from 'pg-boss'
import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAi } from '@/ai'
import { fakeProvider } from '@/ai/fake'
import type { AiProvider } from '@/ai/provider'
import { config } from '@/config'
import { reserveAiCall } from '@/server/ai-limits'
import { analyzeFinding } from '@/server/analysis'
import { pool } from '@/server/db'
import { groupEvent } from '@/server/grouping'
import { migrate } from '@/server/migrate'
import { createBoss } from '@/server/queue'
import { newRestaurant, openFindings, sampleFor, send } from './harness'

/** Only adds jobs. Each test runs the steps itself, so it decides when a limit is reached. */
let boss: PgBoss
beforeAll(async () => {
  await migrate()
  boss = await createBoss('web').start()
})
afterAll(async () => {
  // These jobs never ran, and would confuse the next file's worker.
  await pool.query('delete from pgboss.job')
  await boss.stop({ graceful: false })
})

const usual = { ...config }
beforeEach(() => pool.query('delete from ai_usage'))
afterEach(() => {
  Object.assign(config, usual)
})

const real: AiProvider = { ...fakeProvider, name: 'real', simulated: false }
const outcomes = async (calls: Promise<void>[]) =>
  (await Promise.allSettled(calls)).filter((result) => result.status === 'fulfilled').length

/** Groups the sample's first event, which has no text to read, and returns its analysis job. */
async function findingToAnalyze() {
  const restaurantId = await newRestaurant()
  await send(boss, restaurantId, sampleFor(restaurantId)[0])
  await groupEvent(boss, createAi(), { restaurantId, eventId: 'evt_1001' })
  const [finding] = await openFindings(restaurantId)
  await pool.query(`delete from pgboss.job where singleton_key = $1`, [finding.id])
  return { restaurantId, findingId: finding.id as string }
}

describe('limits on AI calls', () => {
  it('lets through exactly the limit, for all restaurants together', async () => {
    config.aiCallsPerMinute = 5
    const calls = Array.from({ length: 12 }, (_, i) => reserveAiCall(`rest_${i}`, 'write'))
    expect(await outcomes(calls)).toBe(5)
  })

  it('keeps half of each minute for writing summaries', async () => {
    config.aiCallsPerMinute = 5
    expect(await outcomes(Array.from({ length: 5 }, () => reserveAiCall('rest_a', 'read')))).toBe(2)
    expect(await outcomes(Array.from({ length: 5 }, () => reserveAiCall('rest_a', 'write')))).toBe(3)
  })

  it('gives each restaurant its own daily budget, and a refused call does not use it', async () => {
    config.aiCallsPerDay = 2
    config.aiCallsPerMinute = 0
    await expect(reserveAiCall('rest_a', 'write')).rejects.toMatchObject({ unit: 'minute', permanent: false })
    config.aiCallsPerMinute = 100
    expect(await outcomes(Array.from({ length: 4 }, () => reserveAiCall('rest_a', 'write')))).toBe(2)
    await expect(reserveAiCall('rest_a', 'write')).rejects.toMatchObject({ unit: 'day', permanent: true })
    await reserveAiCall('rest_b', 'write')
  })

  it('does not count the scripted AI', async () => {
    config.aiCallsPerMinute = 0
    await createAi(fakeProvider, reserveAiCall).readText('rest_a', 'It was late')
  })

  it('postpones an analysis when the minute is used up, without using up an attempt', async () => {
    config.aiCallsPerMinute = 0
    const job = await findingToAnalyze()
    expect(await analyzeFinding(boss, createAi(real, reserveAiCall), job)).toEqual({ done: true })
    expect(await openFindings(job.restaurantId)).toMatchObject([{ analysis_status: 'analyzing', failed_attempts: 0 }])
    const { rows } = await pool.query(
      `select extract(epoch from start_after - now()) as wait from pgboss.job where singleton_key = $1`,
      [job.findingId],
    )
    expect(rows).toHaveLength(1)
    expect(Number(rows[0].wait)).toBeGreaterThan(-1)
    expect(Number(rows[0].wait)).toBeLessThanOrEqual(60)
  })

  it('fails an analysis at once, with the reason, when the day is used up', async () => {
    config.aiCallsPerDay = 0
    const job = await findingToAnalyze()
    expect(await analyzeFinding(boss, createAi(real, reserveAiCall), job)).toMatchObject({ done: false })
    expect(await openFindings(job.restaurantId)).toMatchObject([
      { analysis_status: 'failed', failed_attempts: 1, last_error: 'This restaurant has used its 0 AI calls for today' },
    ])
  })

  it('groups by keywords when no call is left for reading', async () => {
    config.aiCallsPerMinute = 0
    const restaurantId = await newRestaurant()
    await send(boss, restaurantId, sampleFor(restaurantId)[1])
    await groupEvent(boss, createAi(real, reserveAiCall), { restaurantId, eventId: 'evt_1002' })
    const { rows } = await pool.query('select problems, problems_source from events where restaurant_id = $1', [
      restaurantId,
    ])
    expect(rows).toEqual([{ problems: ['late_delivery', 'missing_items'], problems_source: 'keywords' }])
  })
})

it('refuses new events while the queue is full, and saves nothing', async () => {
  const restaurantId = await newRestaurant()
  const [event, next] = sampleFor(restaurantId)
  // The count is kept for a second, so move the clock past it each time.
  const now = Date.now()
  vi.useFakeTimers({ toFake: ['Date'], now: now + 2000 })
  try {
    await send(boss, restaurantId, event)
    config.maxWaitingEvents = 1
    vi.useFakeTimers({ toFake: ['Date'], now: now + 4000 })
    expect(await send(boss, restaurantId, next)).toEqual({ status: 'busy' })
    config.maxWaitingEvents = usual.maxWaitingEvents
    expect(await send(boss, restaurantId, next)).toMatchObject({ status: 'accepted' })
  } finally {
    vi.useRealTimers()
  }
})
