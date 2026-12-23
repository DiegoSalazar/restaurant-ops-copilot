import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import type { PgBoss } from 'pg-boss'
import { createAi } from '@/ai'
import type { AiProvider } from '@/ai/provider'
import { pool } from '@/server/db'
import { ingestEvent } from '@/server/ingest'
import { migrate } from '@/server/migrate'
import { createBoss } from '@/server/queue'
import { registerWorkers } from '@/worker/worker'
import sample from '../examples/sample-events.json'

/** Starts a real worker against the test database. */
export async function startWorker(provider?: AiProvider): Promise<PgBoss> {
  await migrate()
  const boss = createBoss('worker')
  await boss.start()
  await registerWorkers(boss, createAi(provider))
  return boss
}

/** A fresh restaurant per test keeps tests apart without clearing tables. */
export async function newRestaurant() {
  const id = `rest_${randomUUID().slice(0, 8)}`
  await pool.query(`insert into restaurants (id, name, timezone) values ($1, 'Test', 'America/New_York')`, [id])
  return id
}

export const sampleFor = (restaurantId: string) => sample.map((e) => ({ ...e, restaurant_id: restaurantId }))

export const send = (boss: PgBoss, restaurantId: string, event: unknown) => ingestEvent(boss, restaurantId, event)

export async function openFindings(restaurantId: string) {
  const { rows } = await pool.query(
    `select f.*, array(select event_id from finding_events where finding_id = f.id order by event_id) as event_ids,
            (select count(*)::int from analyses a where a.finding_id = f.id and a.status = 'ready') as ready_analyses
       from findings f where restaurant_id = $1 and state = 'open' order by created_at`,
    [restaurantId],
  )
  return rows
}

export async function waitFor<T>(what: string, check: () => Promise<T | undefined | false>, timeoutMs = 20_000) {
  const deadline = Date.now() + timeoutMs
  while (Date.now() < deadline) {
    const result = await check()
    if (result) return result
    await sleep(50)
  }
  throw new Error(`Timed out waiting for ${what}`)
}

export const waitForGrouped = (restaurantId: string, eventId: string) =>
  waitFor(`${eventId} to join a finding`, async () => {
    const { rowCount } = await pool.query(
      'select 1 from finding_events where restaurant_id = $1 and event_id = $2',
      [restaurantId, eventId],
    )
    return (rowCount ?? 0) > 0
  })

export const waitForSettled = (restaurantId: string, timeoutMs?: number) =>
  waitFor(
    'all findings to be analyzed',
    async () => {
      const findings = await openFindings(restaurantId)
      const settled = findings.every((f) => f.analysis_status === 'ready' && f.analyzed_version === f.evidence_version)
      return findings.length > 0 && settled && findings
    },
    timeoutMs,
  )
