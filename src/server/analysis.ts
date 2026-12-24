import type { PgBoss } from 'pg-boss'
import type { Ai } from '@/ai'
import { AiError, AiLimitError, type AiProvider, type Analysis } from '@/ai/provider'
import { config, maxAttempts } from '@/config'
import type { Evidence } from '@/core/evidence'
import type { Rejection } from '@/core/claims'
import { buildFacts, buildUnknowns } from '@/core/facts'
import { transaction, type Client } from './db'
import { loadEvidence } from './grouping'
import { notifyChange } from './notify'
import { enqueueAnalysis, QUEUES, type AnalyzeJob } from './queue'

export type Outcome = { done: true } | { done: false; error: string }

/**
 * Step 2 of processing: ask the AI about a finding's current evidence and save the result, unless a
 * newer one is already saved. Safe to run repeatedly and by several workers.
 */
export async function analyzeFinding(boss: PgBoss, ai: Ai, job: AnalyzeJob): Promise<Outcome> {
  const work = await startAnalysis(job.findingId)
  if (work.kind === 'nothing_to_do') return { done: true }
  if (work.kind === 'already_failed') return { done: false, error: work.error }

  const { version, evidence, eventIds, timeZone, handledActions } = work
  try {
    const result = await ai.writeAnalysis({
      restaurantId: job.restaurantId,
      evidence,
      facts: buildFacts(evidence),
      unknowns: buildUnknowns(evidence),
      timeZone,
      handledActions,
    })

    await saveAnalysis(job, version, eventIds, result)

    return { done: true }
  } catch (error) {
    if (!(error instanceof AiError)) throw error
    if (error instanceof AiLimitError && error.unit === 'minute') {
      // Nothing went wrong, so this doesn't use up an attempt. Wait for the next minute.
      const secondsLeft = 60 - new Date().getSeconds()
      await transaction((client) => enqueueAnalysis(boss, client, job, secondsLeft))
      return { done: true }
    }
    return recordFailure(boss, ai, job, version, error)
  }
}

type Work =
  | { kind: 'nothing_to_do' }
  | { kind: 'already_failed'; error: string }
  | {
      kind: 'analyze'
      version: number
      evidence: Evidence[]
      /** Every event this analysis settles, including any too old to be sent to the AI. */
      eventIds: string[]
      timeZone: string
      handledActions: string[]
    }

async function startAnalysis(findingId: string): Promise<Work> {
  return transaction(async (client) => {
    // Waits for any grouping change in progress, so we never read evidence that's about to change.
    const { rows } = await client.query(
      `select f.state, f.evidence_version, f.analyzed_version, f.analysis_status, f.last_error, r.timezone
         from findings f join restaurants r on r.id = f.restaurant_id where f.id = $1 for update of f`,
      [findingId],
    )
    const finding = rows[0]
    if (!finding || finding.state !== 'open') return { kind: 'nothing_to_do' }
    if (finding.analyzed_version === finding.evidence_version) return { kind: 'nothing_to_do' }
    // A worker died between recording the final failure and reporting it. Report it now.
    if (finding.analysis_status === 'failed') return { kind: 'already_failed', error: String(finding.last_error) }

    const handled = await client.query<{ text: string }>(
      `select text from actions where finding_id = $1 and status <> 'todo'`,
      [findingId],
    )
    const unsettled = await client.query<{ event_id: string }>(
      `select e.event_id
         from finding_events fe
         join events e on e.restaurant_id = fe.restaurant_id and e.event_id = fe.event_id
        where fe.finding_id = $1 and e.status <> 'ready'`,
      [findingId],
    )
    return {
      kind: 'analyze',
      version: finding.evidence_version,
      evidence: await loadEvidence(client, findingId, config.analysisEventLimit),
      eventIds: unsettled.rows.map((row) => row.event_id),
      timeZone: finding.timezone,
      handledActions: handled.rows.map((row) => row.text),
    }
  })
}

type Result = { provider: AiProvider; output: Analysis; rejected: Rejection[]; judged: boolean; raw: unknown[] }

/**
 * If evidence arrived during the AI call, this summary is already a little old. It's saved anyway, and
 * the finding still shows "Updating" until the next job covers the rest. Otherwise a finding that keeps
 * getting events would never get a new summary.
 */
async function saveAnalysis(
  job: AnalyzeJob,
  version: number,
  eventIds: string[],
  { provider, output, rejected, judged, raw }: Result,
) {
  await transaction(async (client) => {
    const { rows } = await client.query<{ failed_attempts: number }>(
      `update findings
          set analyzed_version = $2, updated_at = now(),
              analysis_status = case when evidence_version = $2 then 'ready' else analysis_status end,
              last_error = case when evidence_version = $2 then null else last_error end
        where id = $1 and state = 'open' and coalesce(analyzed_version, 0) < $2
      returning failed_attempts`,
      [job.findingId, version],
    )
    // Another worker already saved this version or a newer one.
    if (!rows[0]) return

    await client.query(
      `insert into analyses
         (finding_id, evidence_version, status, provider, model, attempts, issue, statements, rejected, raw_output, judged)
       values ($1, $2, 'ready', $3, $4, $5, $6, $7, $8, $9, $10)`,
      [
        job.findingId,
        version,
        provider.name,
        provider.model,
        rows[0].failed_attempts + 1,
        output.issue,
        JSON.stringify(output.summary),
        JSON.stringify(rejected),
        JSON.stringify(raw),
        judged,
      ],
    )
    await replaceOpenActions(client, job.findingId, output.actions)
    await setEventStatus(client, job.findingId, 'ready', eventIds)
    await notifyChange(client, job)
  })
}

/** Done and dismissed actions are the manager's record, so only open ones are replaced. */
async function replaceOpenActions(client: Client, findingId: string, actions: Analysis['actions']) {
  await client.query(`delete from actions where finding_id = $1 and status = 'todo'`, [findingId])
  for (const action of actions) {
    await client.query(
      `insert into actions (finding_id, text, event_ids)
       select $1, $2, $3
        where not exists (select 1 from actions where finding_id = $1 and text = $2)`,
      [findingId, action.text, action.event_ids],
    )
  }
}

async function recordFailure(
  boss: PgBoss,
  ai: Ai,
  job: AnalyzeJob,
  version: number,
  error: AiError,
): Promise<Outcome> {
  return transaction(async (client) => {
    const { rows } = await client.query<{ failed_attempts: number }>(
      `update findings set failed_attempts = failed_attempts + 1, last_error = $3, updated_at = now()
        where id = $1 and evidence_version = $2 and state = 'open' and analyzed_version is distinct from $2
      returning failed_attempts`,
      [job.findingId, version, error.message],
    )
    if (!rows[0]) return { done: true }

    const attempts = rows[0].failed_attempts
    if (!error.permanent && attempts < maxAttempts) {
      await client.query(`update findings set analysis_status = 'retrying' where id = $1`, [job.findingId])
      await enqueueAnalysis(boss, client, job, config.retryWaitsSeconds[attempts - 1]!)
      await notifyChange(client, job)
      return { done: true }
    }

    await client.query(`update findings set analysis_status = 'failed' where id = $1`, [job.findingId])
    await client.query(
      `insert into analyses (finding_id, evidence_version, status, provider, model, attempts, raw_output, error)
       values ($1, $2, 'failed', $3, $4, $5, $6, $7)`,
      [
        job.findingId,
        version,
        ai.provider.name,
        ai.provider.model,
        attempts,
        error.rawOutput === undefined ? null : JSON.stringify(error.rawOutput),
        error.message,
      ],
    )
    await setEventStatus(client, job.findingId, 'failed')
    await notifyChange(client, job)
    return { done: false, error: error.message }
  })
}

/** Changes all of a finding's unsettled events, or only the ones listed. */
const setEventStatus = (client: Client, findingId: string, status: 'ready' | 'failed', eventIds?: string[]) =>
  client.query(
    `update events e set status = $2
       from finding_events fe
      where fe.finding_id = $1 and e.restaurant_id = fe.restaurant_id and e.event_id = fe.event_id
        and e.status <> 'ready' and ($3::text[] is null or e.event_id = any($3))`,
    [findingId, status, eventIds ?? null],
  )

/**
 * Called when a job ran out of crash retries, so the finding doesn't look like it's still running.
 * If another job is waiting or running, the finding was retried or got new evidence, so leave it.
 */
export async function failFinding(job: AnalyzeJob, message: string) {
  await transaction(async (client) => {
    const { rowCount } = await client.query(
      `update findings set analysis_status = 'failed', last_error = $2, updated_at = now()
        where id = $1 and state = 'open' and analysis_status in ('analyzing', 'retrying')
          and analyzed_version is distinct from evidence_version
          and not exists (select 1 from pgboss.job
                           where name = $3 and singleton_key = $1 and state in ('created', 'retry', 'active'))`,
      [job.findingId, message, QUEUES.analyze],
    )
    if (!rowCount) return
    await setEventStatus(client, job.findingId, 'failed')
    await notifyChange(client, job)
  })
}
