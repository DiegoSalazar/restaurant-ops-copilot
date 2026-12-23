import type { Client } from './db'

export const CHANGES_CHANNEL = 'copilot_changes'

/** Carries IDs only. Browsers fetch the current data, so a lost message can't show wrong data. */
export type Change = { restaurantId: string; findingId?: string; eventId?: string }

/** Postgres delivers this when the transaction commits, and drops it on rollback. */
export const notifyChange = (client: Client, change: Change) =>
  client.query('select pg_notify($1, $2)', [CHANGES_CHANNEL, JSON.stringify(change)])
