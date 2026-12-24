import { AiLimitError } from '@/ai/provider'
import { config } from '@/config'
import { transaction, type Client } from './db'

export type AiCall = 'read' | 'write'

/**
 * Counts one AI call before it's made, or refuses it. The counts are in Postgres, so the limits hold
 * however many workers run. Limits are per clock minute, so two bursts can meet at the turn of one.
 */
export async function reserveAiCall(restaurantId: string, call: AiCall) {
  await transaction(async (client) => {
    if (!(await count(client, restaurantId, 'day', config.aiCallsPerDay))) {
      throw new AiLimitError(`This restaurant has used its ${config.aiCallsPerDay} AI calls for today`, 'day')
    }
    // Reading has a fallback and writing doesn't. So a burst of complaints can't use up the whole minute.
    const perMinute = call === 'read' ? Math.floor(config.aiCallsPerMinute / 2) : config.aiCallsPerMinute
    // Throwing rolls back the daily count too, because no call is made.
    if (!(await count(client, 'everyone', 'minute', perMinute))) {
      throw new AiLimitError('All AI calls for this minute are used', 'minute')
    }
  })
}

/** One statement, so two workers can't both take the last call. */
async function count(client: Client, scope: string, unit: 'minute' | 'day', limit: number): Promise<boolean> {
  const { rowCount } = await client.query(
    `insert into ai_usage as used (scope, unit, period, calls)
     select $1, $2, date_trunc($2, now(), 'UTC'), 1 where $3 >= 1
     on conflict (scope, unit, period) do update set calls = used.calls + 1 where used.calls + 1 <= $3`,
    [scope, unit, limit],
  )
  return rowCount === 1
}
