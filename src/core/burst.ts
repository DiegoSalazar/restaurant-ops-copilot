/** The load test, shared by the simulator's button and scripts/burst.ts. */

/** The assignment's traffic spike: 100,000 events in 10 minutes. */
export const SPIKE_PER_SECOND = 100_000 / 600
export const DEMO_RESTAURANTS = ['rest_123', 'rest_456', 'rest_789']

/** The same mix every time: 7 in 10 are structured, and 3 in 10 have text for the AI to read. */
const MIX = [
  { type: 'delivery_delay', delay_minutes: 15 },
  { type: 'customer_complaint', message: 'The food was cold when it got here.' },
  { type: 'delivery_delay', delay_minutes: 25 },
  { type: 'missing_item', items: ['fries'] },
  { type: 'cancellation' },
  { type: 'customer_complaint', message: 'You sent the wrong order.' },
  { type: 'delivery_delay', delay_minutes: 45 },
  { type: 'refund', amount: 12.5 },
  { type: 'negative_review', rating: 2, message: 'The drinks were missing from my bag.' },
  { type: 'missing_item', items: ['drink'] },
]

export const burstEvent = (run: string, index: number) => ({
  ...MIX[index % MIX.length],
  event_id: `${run}_${index}`,
  order_id: `${run}_order_${index}`,
  timestamp: new Date().toISOString(),
})

/**
 * Keeps to the schedule without waiting for replies, so a slow server can't reduce the load.
 * Returns the seconds until the last reply.
 */
export async function sendAtRate(total: number, perSecond: number, send: (index: number) => Promise<void>) {
  const started = performance.now()
  const requests: Promise<void>[] = []
  for (let index = 0; index < total; index++) {
    const wait = (index / perSecond) * 1000 - (performance.now() - started)
    await new Promise((resolve) => setTimeout(resolve, Math.max(0, wait)))
    requests.push(send(index))
  }
  await Promise.all(requests)
  return (performance.now() - started) / 1000
}
