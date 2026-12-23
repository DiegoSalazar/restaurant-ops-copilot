import type { PgBoss } from 'pg-boss'
import { transaction } from './db'
import { notifyChange } from './notify'
import { enqueueAnalysis } from './queue'
import type { ActionView, DismissReason } from './views'

/**
 * What the manager can do to a finding. Each returns false when the finding has changed so that the
 * request no longer applies. The page then reloads and shows why.
 */
type Target = { restaurantId: string; findingId: string }

/** Only when analysis has finished: a running one would stop and leave its events "processing". */
export async function resolveFinding({ restaurantId, findingId }: Target): Promise<boolean> {
  return transaction(async (client) => {
    // The same lock grouping takes, so an event can't join while the finding is being resolved.
    await client.query('select pg_advisory_xact_lock(hashtextextended($1, 0))', [restaurantId])
    const { rowCount } = await client.query(
      `update findings set state = 'resolved', resolved_at = now(), updated_at = now()
        where id = $2 and restaurant_id = $1 and state = 'open' and analysis_status in ('ready', 'failed')`,
      [restaurantId, findingId],
    )
    if (!rowCount) return false
    await notifyChange(client, { restaurantId, findingId })
    return true
  })
}

/** Starts over with a full set of attempts. */
export async function retryAnalysis(boss: PgBoss, target: Target): Promise<boolean> {
  return transaction(async (client) => {
    const { rowCount } = await client.query(
      `update findings
          set analysis_status = 'analyzing', failed_attempts = 0, last_error = null, updated_at = now()
        where id = $2 and restaurant_id = $1 and state = 'open' and analysis_status = 'failed'`,
      [target.restaurantId, target.findingId],
    )
    if (!rowCount) return false
    await client.query(
      `update events e set status = 'processing'
         from finding_events fe
        where fe.finding_id = $1 and e.restaurant_id = fe.restaurant_id and e.event_id = fe.event_id
          and e.status = 'failed'`,
      [target.findingId],
    )
    await enqueueAnalysis(boss, client, target, 0)
    await notifyChange(client, target)
    return true
  })
}

/** Takes the version the manager was looking at, so evidence they haven't seen stays "New". */
export async function markReviewed(target: Target, evidenceVersion: number): Promise<boolean> {
  return transaction(async (client) => {
    const { rowCount } = await client.query(
      `update findings set reviewed_version = $3
        where id = $2 and restaurant_id = $1 and evidence_version = $3`,
      [target.restaurantId, target.findingId, evidenceVersion],
    )
    if (!rowCount) return false
    await notifyChange(client, target)
    return true
  })
}

/** False when a newer analysis has replaced this action, or the finding is no longer open. */
export async function updateAction(
  target: Target,
  actionId: string,
  status: ActionView['status'],
  reason: DismissReason | null,
): Promise<boolean> {
  return transaction(async (client) => {
    const { rowCount } = await client.query(
      `update actions a set status = $4, dismiss_reason = $5, updated_at = now()
         from findings f
        where a.id = $3 and a.finding_id = $2 and f.id = a.finding_id and f.restaurant_id = $1 and f.state = 'open'`,
      [target.restaurantId, target.findingId, actionId, status, reason],
    )
    if (!rowCount) return false
    await notifyChange(client, target)
    return true
  })
}
