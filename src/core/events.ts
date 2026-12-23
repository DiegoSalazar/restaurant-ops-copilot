import { z } from 'zod'

// Postgres can't store NUL characters, so reject them here instead of failing on insert.
const text = (max: number) =>
  z.string().trim().min(1).max(max).refine((s) => !s.includes('\u0000'), 'must not contain NUL characters')

const base = {
  event_id: text(200),
  restaurant_id: text(200).optional(),
  timestamp: z.iso.datetime({ offset: true }),
}
const order_id = text(200)
const message = text(4000)

// Loose objects: a sender can add fields without breaking ingestion, and we keep them.
export const eventSchema = z.discriminatedUnion('type', [
  z.looseObject({
    ...base,
    type: z.literal('delivery_delay'),
    order_id,
    delay_minutes: z.number().int().positive().max(24 * 60),
  }),
  z.looseObject({ ...base, type: z.literal('cancellation'), order_id, reason: message.optional() }),
  z.looseObject({ ...base, type: z.literal('missing_item'), order_id, items: z.array(text(200)).max(50).optional() }),
  z.looseObject({
    ...base,
    type: z.literal('refund'),
    order_id,
    amount: z.number().positive().optional(),
    reason: message.optional(),
  }),
  z.looseObject({ ...base, type: z.literal('customer_complaint'), order_id: order_id.optional(), message }),
  z.looseObject({
    ...base,
    type: z.literal('negative_review'),
    order_id: order_id.optional(),
    rating: z.number().int().min(1).max(5),
    message: message.optional(),
  }),
  z.looseObject({ ...base, type: z.literal('store_availability'), available: z.boolean(), reason: message.optional() }),
])

export type OpsEvent = z.infer<typeof eventSchema>
export type EventType = OpsEvent['type']

export const EVENT_LABELS: Record<EventType, string> = {
  delivery_delay: 'Late delivery',
  cancellation: 'Cancellation',
  missing_item: 'Missing item',
  refund: 'Refund',
  customer_complaint: 'Customer complaint',
  negative_review: 'Negative review',
  store_availability: 'Store availability',
}

/** The words a person wrote, if this event has any. Treat it as untrusted. */
export function customerText(event: OpsEvent): string | undefined {
  if (event.type === 'customer_complaint' || event.type === 'negative_review') return event.message
  if (event.type === 'cancellation' || event.type === 'refund' || event.type === 'store_availability') {
    return event.reason
  }
  return undefined
}

/** The structured part of an event in a few words. */
export function eventDetail(event: OpsEvent): string | undefined {
  switch (event.type) {
    case 'delivery_delay':
      return `${event.delay_minutes} minutes late`
    case 'missing_item':
      return event.items?.length ? `Missing: ${event.items.join(', ')}` : undefined
    case 'refund':
      return event.amount === undefined ? undefined : `Refund of ${event.amount}`
    case 'negative_review':
      return `${event.rating} out of 5 stars`
    case 'store_availability':
      return event.available ? 'Store available' : 'Store unavailable'
    default:
      return undefined
  }
}

/** Reports that come from a customer, as opposed to our own or a provider's systems. */
export const isCustomerReport = (event: OpsEvent) =>
  event.type === 'customer_complaint' || event.type === 'negative_review'
