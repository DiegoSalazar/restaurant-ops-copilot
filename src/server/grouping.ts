import { randomUUID } from 'node:crypto'
import type { PgBoss } from 'pg-boss'
import type { Ai } from '@/ai'
import { config } from '@/config'
import type { Evidence } from '@/core/evidence'
import { customerText, type OpsEvent } from '@/core/events'
import { addTotals, prioritize, totalsOf, type Totals } from '@/core/priority'
import { keywordProblems, structuredProblems, type Problem } from '@/core/problems'
import { pool, transaction, type Client } from './db'
import { notifyChange } from './notify'
import { enqueueAnalysis, type GroupJob } from './queue'

type ProblemSource = 'structured' | 'ai' | 'keywords'

/** Step 1 of processing: read the event, then attach it to a finding. Safe to run repeatedly. */
export async function groupEvent(boss: PgBoss, ai: Ai, { restaurantId, eventId }: GroupJob) {
  const event = await startProcessing(restaurantId, eventId)
  if (!event) return

  // The AI call happens before the lock, so a slow model never blocks a restaurant.
  const { problems, source } = await readProblems(ai, restaurantId, event)

  await transaction(async (client) => {
    // One grouping change per restaurant at a time. Released when the transaction ends.
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [restaurantId])

    const already = await client.query(
      'select 1 from finding_events where restaurant_id = $1 and event_id = $2',
      [restaurantId, eventId],
    )
    if (already.rowCount) return

    await client.query(
      'update events set problems = $3, problems_source = $4 where restaurant_id = $1 and event_id = $2',
      [restaurantId, eventId, problems, source],
    )

    const matches = await findRelated(client, restaurantId, eventId, 'open')
    const findingId = matches[0] ?? (await createFinding(client, restaurantId, eventId))
    let totals = addTotals(await loadTotals(client, findingId), totalsOf([{ event, problems }]))
    for (const other of matches.slice(1)) {
      totals = addTotals(totals, await loadTotals(client, other))
      await mergeInto(client, findingId, other)
    }

    await client.query('insert into finding_events (restaurant_id, event_id, finding_id) values ($1, $2, $3)', [
      restaurantId,
      eventId,
      findingId,
    ])

    // Change the row before queuing: the analysis job locks it, so it always sees this version.
    const { priority, reason } = prioritize(totals)
    await client.query(
      `update findings
          set evidence_version = evidence_version + 1, analysis_status = 'analyzing', failed_attempts = 0,
              last_error = null, priority = $2, priority_reason = $3, totals = $4, updated_at = now()
        where id = $1`,
      [findingId, priority, reason, JSON.stringify(totals)],
    )
    await enqueueAnalysis(boss, client, { restaurantId, findingId }, config.analysisDelaySeconds)
    await notifyChange(client, { restaurantId, findingId, eventId })
  })
}

async function startProcessing(restaurantId: string, eventId: string): Promise<OpsEvent | undefined> {
  return transaction(async (client) => {
    const { rows } = await client.query<{ payload: OpsEvent }>(
      `update events set status = 'processing', error = null
        where restaurant_id = $1 and event_id = $2 and status in ('accepted', 'processing', 'failed')
          and not exists (select 1 from finding_events fe where fe.restaurant_id = $1 and fe.event_id = $2)
      returning payload`,
      [restaurantId, eventId],
    )
    if (rows[0]) await notifyChange(client, { restaurantId, eventId })
    return rows[0]?.payload
  })
}

async function readProblems(
  ai: Ai,
  restaurantId: string,
  event: OpsEvent,
): Promise<{ problems: Problem[]; source: ProblemSource }> {
  const known = structuredProblems(event)
  const text = customerText(event)

  if (!text) return { problems: known, source: 'structured' }

  try {
    const { output } = await ai.readText(restaurantId, text)
    return { problems: [...new Set([...known, ...output.problems])], source: 'ai' }
  } catch (error) {
    console.warn(`[group] AI could not read ${event.event_id}, using keywords:`, (error as Error).message)
    return { problems: [...new Set([...known, ...keywordProblems(text)])], source: 'keywords' }
  }
}

/**
 * Findings with an event that shares this one's order, or shares a problem close in time.
 * It compares event times, not arrival times, so late arrivals group the same way.
 */
async function findRelated(client: Client, restaurantId: string, eventId: string, state: 'open' | 'resolved') {
  const { rows } = await client.query<{ id: string }>(
    `select f.id
       from findings f
      where f.restaurant_id = $1 and f.state = $3 and exists (
        select 1
          from finding_events fe
          join events other on other.restaurant_id = fe.restaurant_id and other.event_id = fe.event_id
          join events mine on mine.restaurant_id = $1 and mine.event_id = $2
         where fe.finding_id = f.id
           and (other.order_id = mine.order_id
                or (other.problems && mine.problems
                    and other.occurred_at > mine.occurred_at - make_interval(hours => $4)
                    and other.occurred_at < mine.occurred_at + make_interval(hours => $4))))
      order by case when $3 = 'open' then f.created_at end, f.resolved_at desc, f.id`,
    [restaurantId, eventId, state, config.groupingWindowHours],
  )
  return rows.map((row) => row.id)
}

async function createFinding(client: Client, restaurantId: string, eventId: string) {
  const [previous] = await findRelated(client, restaurantId, eventId, 'resolved')
  const id = `finding_${randomUUID().slice(0, 8)}`
  // Priority is set for real once the event is attached, in the same transaction.
  await client.query(
    `insert into findings (id, restaurant_id, priority, priority_reason, previous_finding_id)
     values ($1, $2, 'low', '', $3)`,
    [id, restaurantId, previous ?? null],
  )
  return id
}

/** Moves everything from one finding to another. Actions come along, so handled work isn't lost. */
async function mergeInto(client: Client, target: string, source: string) {
  await client.query('update finding_events set finding_id = $1 where finding_id = $2', [target, source])
  await client.query('update actions set finding_id = $1 where finding_id = $2', [target, source])
  const { rows } = await client.query<{ restaurant_id: string }>(
    `update findings set state = 'merged', merged_into = $1, updated_at = now() where id = $2
     returning restaurant_id`,
    [target, source],
  )
  await notifyChange(client, { restaurantId: rows[0]!.restaurant_id, findingId: source })
}

/** Call this before adding or moving events. A finding from before we kept totals is counted here, once. */
async function loadTotals(client: Client, findingId: string): Promise<Totals> {
  const { rows } = await client.query<{ totals: Totals | null }>('select totals from findings where id = $1', [findingId])
  return rows[0]?.totals ?? totalsOf(await loadEvidence(client, findingId))
}

/** In the order things happened. With a limit, only the newest events. */
export async function loadEvidence(client: Client, findingId: string, limit?: number): Promise<Evidence[]> {
  const { rows } = await client.query<{ payload: OpsEvent; problems: Problem[] }>(
    `select e.payload, e.problems
       from finding_events fe
       join events e on e.restaurant_id = fe.restaurant_id and e.event_id = fe.event_id
      where fe.finding_id = $1
      order by e.occurred_at desc, e.event_id desc
      limit $2`,
    [findingId, limit ?? null],
  )
  return rows.reverse().map((row) => ({ event: row.payload, problems: row.problems }))
}

/** Called when grouping has failed for good, so the event doesn't look like it's still running. */
export async function failEvent({ restaurantId, eventId }: GroupJob, message: string) {
  const { rowCount } = await pool.query(
    `update events set status = 'failed', error = $3
      where restaurant_id = $1 and event_id = $2 and status <> 'ready'
        and not exists (select 1 from finding_events fe where fe.restaurant_id = $1 and fe.event_id = $2)`,
    [restaurantId, eventId, message],
  )
  if (rowCount) await transaction((client) => notifyChange(client, { restaurantId, eventId }))
}
