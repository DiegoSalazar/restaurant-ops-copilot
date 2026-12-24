import { config, maxAttempts } from '@/config'
import { customerText, eventDetail, type EventType, type OpsEvent } from '@/core/events'
import { buildFacts, buildUnknowns, plainIssue, plainSummary } from '@/core/facts'
import type { Priority } from '@/core/priority'
import { PROBLEMS, type Problem } from '@/core/problems'
import { processingState, type AnalysisStatus, type Processing } from '@/core/status'
import { pool, transaction, type Client } from './db'
import { loadEvidence } from './grouping'
import { QUEUES } from './queue'
import { getAiFailure, type AiFailure } from './simulator'

/** Read-only queries that shape data for the dashboard. The types are shared with the browser. */

export type Restaurant = { id: string; name: string; timezone: string }

export type CitedText = { text: string; event_ids: string[] }

export type FindingSummary = {
  id: string
  state: 'open' | 'resolved' | 'merged'
  priority: Priority
  priorityReason: string
  issue: string
  /** Null until an analysis has succeeded. Empty when none of its sentences passed our checks. */
  summary: CitedText[] | null
  topAction: string | null
  evidenceCount: number
  evidenceVersion: number
  reviewed: boolean
  simulated: boolean
  processing: Processing
  attempt: number
  maxAttempts: number
  updatedAt: string
}

export type IncomingEvent = {
  id: string
  type: EventType
  orderId: string | null
  occurredAt: string
  status: 'accepted' | 'processing' | 'ready' | 'failed'
}

/** How many jobs could run now but haven't started, and how long the oldest has waited. */
export type Backlog = { waiting: number; oldestSeconds: number }

export type DashboardView = {
  open: FindingSummary[]
  resolved: FindingSummary[]
  /** Events that haven't joined a finding yet. */
  incoming: IncomingEvent[]
  /** Set only when processing is behind. */
  backlog: Backlog | null
  aiFailure: AiFailure | null
}

export type DismissReason = 'not_accurate' | 'not_useful' | 'already_handled'
export type ActionView = {
  id: string
  text: string
  eventIds: string[]
  status: 'todo' | 'done' | 'dismissed'
  dismissReason: DismissReason | null
}
export type EvidenceView = {
  id: string
  type: EventType
  orderId: string | null
  occurredAt: string
  detail: string | null
  customerText: string | null
}
export type AnalysisView = {
  provider: string
  model: string
  attempts: number
  rejected: { text: string; reason: string }[]
  /** False when only code checked the claims, because the second AI check failed. */
  judged: boolean
  rawOutput: unknown
  error: string | null
  createdAt: string
}

export type FindingDetail = FindingSummary & {
  mergedInto: string | null
  previousFindingId: string | null
  lastError: string | null
  /** How many of the newest events the AI reads for a summary. */
  summaryEventLimit: number
  /** Counts worked out in code, for when there is no AI summary. */
  plainSummary: string
  unknowns: string[]
  actions: ActionView[]
  evidence: EvidenceView[]
  /** The analysis behind the summary, and the failed one after it, if any. */
  analysis: AnalysisView | null
  failure: AnalysisView | null
}

type FindingRow = {
  id: string
  state: FindingSummary['state']
  priority: Priority
  priority_reason: string
  analysis_status: AnalysisStatus
  evidence_version: number
  analyzed_version: number | null
  reviewed_version: number | null
  failed_attempts: number
  last_error: string | null
  merged_into: string | null
  previous_finding_id: string | null
  updated_at: Date
  issue: string | null
  statements: CitedText[] | null
  provider: string | null
  top_action: string | null
  evidence_count: number
  problems: Problem[]
}

const SELECT_FINDINGS = `
  select f.*, a.issue, a.statements, a.provider,
         (select text from actions where finding_id = f.id and status = 'todo' order by id limit 1) as top_action,
         (select count(*)::int from finding_events where finding_id = f.id) as evidence_count,
         array(select distinct unnest(e.problems)
                 from finding_events fe
                 join events e on e.restaurant_id = fe.restaurant_id and e.event_id = fe.event_id
                where fe.finding_id = f.id) as problems
    from findings f
    left join lateral (
      select issue, statements, provider from analyses where finding_id = f.id and status = 'ready' order by id desc limit 1
    ) a on true`

function toSummary(row: FindingRow): FindingSummary {
  return {
    id: row.id,
    state: row.state,
    priority: row.priority,
    priorityReason: row.priority_reason,
    issue: row.issue ?? plainIssue(PROBLEMS.filter((p) => row.problems.includes(p))),
    summary: row.statements,
    topAction: row.top_action,
    evidenceCount: row.evidence_count,
    evidenceVersion: row.evidence_version,
    reviewed: row.reviewed_version === row.evidence_version,
    simulated: row.provider === 'fake',
    processing: processingState(row.analysis_status, row.analyzed_version),
    attempt: Math.min(row.failed_attempts + 1, maxAttempts),
    maxAttempts,
    updatedAt: row.updated_at.toISOString(),
  }
}

export async function listRestaurants(): Promise<Restaurant[]> {
  return (await pool.query<Restaurant>('select id, name, timezone from restaurants order by id')).rows
}

export async function getDashboard(restaurantId: string): Promise<DashboardView> {
  return snapshot(async (client) => {
    const open = await client.query<FindingRow>(
      `${SELECT_FINDINGS} where f.restaurant_id = $1 and f.state = 'open'
        order by array_position(array['high', 'medium', 'low'], f.priority), f.updated_at desc`,
      [restaurantId],
    )
    const resolved = await client.query<FindingRow>(
      `${SELECT_FINDINGS} where f.restaurant_id = $1 and f.state = 'resolved' order by f.resolved_at desc limit 50`,
      [restaurantId],
    )
    const incoming = await client.query<{
      event_id: string
      type: EventType
      order_id: string | null
      occurred_at: Date
      status: IncomingEvent['status']
    }>(
      `select event_id, type, order_id, occurred_at, status from events e
        where restaurant_id = $1 and not exists (
          select 1 from finding_events fe where fe.restaurant_id = e.restaurant_id and fe.event_id = e.event_id)
        order by received_at desc limit 20`,
      [restaurantId],
    )
    return {
      open: open.rows.map(toSummary),
      resolved: resolved.rows.map(toSummary),
      incoming: incoming.rows.map((row) => ({
        id: row.event_id,
        type: row.type,
        orderId: row.order_id,
        occurredAt: row.occurred_at.toISOString(),
        status: row.status,
      })),
      backlog: await getBacklog(client, restaurantId),
      aiFailure: await getAiFailure(client),
    }
  })
}

/** Jobs waiting on purpose, for a retry or for more events, have a later start time and don't count. */
async function getBacklog(client: Client, restaurantId: string): Promise<Backlog | null> {
  const { rows } = await client.query<Backlog>(
    `select count(*)::int as waiting,
            coalesce(extract(epoch from now() - min(start_after)), 0)::int as "oldestSeconds"
       from pgboss.job
      where name in ($2, $3) and group_id = $1 and state in ('created', 'retry') and start_after < now()`,
    [restaurantId, QUEUES.group, QUEUES.analyze],
  )
  const backlog = rows[0]!
  return backlog.oldestSeconds > config.behindAfterSeconds ? backlog : null
}

type AnalysisRow = {
  status: 'ready' | 'failed'
  provider: string
  model: string
  attempts: number
  rejected: AnalysisView['rejected']
  judged: boolean
  raw_output: unknown
  error: string | null
  created_at: Date
}

export async function getFinding(restaurantId: string, findingId: string): Promise<FindingDetail | undefined> {
  return snapshot(async (client) => {
    const findings = await client.query<FindingRow>(`${SELECT_FINDINGS} where f.restaurant_id = $1 and f.id = $2`, [
      restaurantId,
      findingId,
    ])
    const row = findings.rows[0]
    if (!row) return undefined

    const evidence = await loadEvidence(client, findingId)
    const actions = await client.query<ActionView>(
      `select id, text, event_ids as "eventIds", status, dismiss_reason as "dismissReason"
         from actions where finding_id = $1 order by id`,
      [findingId],
    )
    const analyses = await client.query<AnalysisRow>(
      'select * from analyses where finding_id = $1 order by id desc',
      [findingId],
    )
    const newest = analyses.rows[0]
    const ready = analyses.rows.find((a) => a.status === 'ready')

    return {
      ...toSummary(row),
      mergedInto: row.merged_into,
      previousFindingId: row.previous_finding_id,
      lastError: row.last_error,
      summaryEventLimit: config.analysisEventLimit,
      plainSummary: plainSummary(buildFacts(evidence)),
      unknowns: buildUnknowns(evidence),
      actions: actions.rows,
      evidence: evidence.map(({ event }) => toEvidenceView(event)),
      analysis: ready ? toAnalysisView(ready) : null,
      failure: newest?.status === 'failed' ? toAnalysisView(newest) : null,
    }
  })
}

const toEvidenceView = (event: OpsEvent): EvidenceView => ({
  id: event.event_id,
  type: event.type,
  orderId: 'order_id' in event ? ((event.order_id as string | undefined) ?? null) : null,
  occurredAt: event.timestamp,
  detail: eventDetail(event) ?? null,
  customerText: customerText(event) ?? null,
})

const toAnalysisView = (row: AnalysisRow): AnalysisView => ({
  provider: row.provider,
  model: row.model,
  attempts: row.attempts,
  rejected: row.rejected,
  judged: row.judged,
  rawOutput: row.raw_output,
  error: row.error,
  createdAt: row.created_at.toISOString(),
})

/** Every query inside sees the same moment, so a summary can't cite an event we didn't load. */
const snapshot = <T>(run: (client: Client) => Promise<T>) =>
  transaction(async (client) => {
    await client.query('set transaction isolation level repeatable read, read only')
    return run(client)
  })
