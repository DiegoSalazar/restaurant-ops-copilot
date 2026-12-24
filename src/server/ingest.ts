import type { PgBoss } from 'pg-boss'
import { eventSchema } from '@/core/events'
import { transaction } from './db'
import { notifyChange } from './notify'
import { enqueueGrouping, queueIsFull } from './queue'

export type IngestResult =
  | { status: 'accepted' | 'duplicate' | 'conflict'; eventId: string }
  | { status: 'invalid'; errors: { field: string; message: string }[] }
  | { status: 'unknown_restaurant' }
  | { status: 'busy' }

export async function ingestEvent(boss: PgBoss, restaurantId: string, body: unknown): Promise<IngestResult> {
  const parsed = eventSchema.safeParse(body)
  if (!parsed.success) {
    return {
      status: 'invalid',
      errors: parsed.error.issues.map((i) => ({ field: i.path.join('.') || 'body', message: i.message })),
    }
  }
  const event = parsed.data
  if (event.restaurant_id !== undefined && event.restaurant_id !== restaurantId) {
    return { status: 'invalid', errors: [{ field: 'restaurant_id', message: 'does not match the URL' }] }
  }

  const payload = JSON.stringify(event)
  const orderId = 'order_id' in event ? (event.order_id ?? null) : null

  return transaction(async (client) => {
    const restaurant = await client.query('select 1 from restaurants where id = $1', [restaurantId])
    if (!restaurant.rowCount) return { status: 'unknown_restaurant' }

    if (await queueIsFull(client)) return { status: 'busy' }

    // The primary key decides who is first, even when copies arrive at the same instant.
    const inserted = await client.query(
      `insert into events (restaurant_id, event_id, type, order_id, occurred_at, payload)
       values ($1, $2, $3, $4, $5, $6)
       on conflict do nothing`,
      [restaurantId, event.event_id, event.type, orderId, event.timestamp, payload],
    )
    if (inserted.rowCount) {
      await enqueueGrouping(boss, client, { restaurantId, eventId: event.event_id })
      await notifyChange(client, { restaurantId, eventId: event.event_id })
      return { status: 'accepted', eventId: event.event_id }
    }

    const { rows } = await client.query<{ same: boolean }>(
      'select payload = $3::jsonb as same from events where restaurant_id = $1 and event_id = $2',
      [restaurantId, event.event_id, payload],
    )
    return { status: rows[0]?.same ? 'duplicate' : 'conflict', eventId: event.event_id }
  })
}
