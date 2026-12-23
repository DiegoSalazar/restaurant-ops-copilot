import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { pool } from '@/server/db'
import { QUEUES } from '@/server/queue'

/**
 * Sends 1,000 events at the assignment's rate (100,000 in 10 minutes), then waits for the worker to
 * catch up and prints what it measured. Usage: scripts/burst.ts [base URL]
 */
const TOTAL = 1000
const PER_SECOND = 100_000 / 600
const GIVE_UP_AFTER_MS = 180_000
const RESTAURANTS = ['rest_123', 'rest_456', 'rest_789']

const baseUrl = process.argv[2] ?? 'http://localhost:3000'
const run = `burst_${randomUUID().slice(0, 8)}`

/** The same mix every run: 7 in 10 are structured, and 3 in 10 have text for the AI to read. */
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

const latencies: number[] = []
const responses: Record<string, number> = {}

async function sendEvent(index: number) {
  const event = {
    ...MIX[index % MIX.length],
    event_id: `${run}_${index}`,
    order_id: `${run}_order_${index}`,
    timestamp: new Date().toISOString(),
  }
  const started = performance.now()
  const status = await fetch(`${baseUrl}/restaurants/${RESTAURANTS[index % RESTAURANTS.length]}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
  }).then(
    async (response) => {
      await response.text()
      return String(response.status)
    },
    () => 'no response',
  )
  latencies.push(performance.now() - started)
  responses[status] = (responses[status] ?? 0) + 1
}

async function progress() {
  const { rows } = await pool.query<{ saved: number; grouped: number; ready: number; waiting: number }>(
    `select count(*)::int as saved,
            count(fe.event_id)::int as grouped,
            count(*) filter (where e.status = 'ready')::int as ready,
            (select count(*)::int from pgboss.job
              where name in ($2, $3) and state in ('created', 'retry') and start_after < now()) as waiting
       from events e left join finding_events fe using (restaurant_id, event_id)
      where e.event_id like $1 || '%'`,
    [run, QUEUES.group, QUEUES.analyze],
  )
  return rows[0]!
}

const started = performance.now()
const seconds = () => (performance.now() - started) / 1000
console.log(`Sending ${TOTAL} events to ${baseUrl} at ${Math.round(PER_SECOND)} per second…`)

let sentAfter = 0
const sending = (async () => {
  const requests: Promise<void>[] = []
  for (let index = 0; index < TOTAL; index++) {
    // Keeps to the schedule without waiting for replies, so a slow server can't reduce the load.
    await sleep(Math.max(0, (index / PER_SECOND) * 1000 - (performance.now() - started)))
    requests.push(sendEvent(index))
  }
  await Promise.all(requests)
  sentAfter = seconds()
})()

let peakWaiting = 0
let groupedAfter = 0
let now: Awaited<ReturnType<typeof progress>>
for (;;) {
  const allSent = sentAfter > 0
  now = await progress()
  peakWaiting = Math.max(peakWaiting, now.waiting)
  if (allSent && !groupedAfter && now.grouped === now.saved) groupedAfter = seconds()
  if (allSent && now.ready === now.saved) break
  if (performance.now() - started > GIVE_UP_AFTER_MS) break
  await sleep(250)
}
const finishedAfter = seconds()
await sending

const { rows } = await pool.query<{ findings: number; analyses: number }>(
  `select (select count(distinct finding_id)::int from finding_events where event_id like $1 || '%') as findings,
          (select count(*)::int from pgboss.job
            where name = $2 and state = 'completed' and completed_on > now() - make_interval(secs => $3)) as analyses`,
  [run, QUEUES.analyze, finishedAfter],
)
await pool.end()

latencies.sort((a, b) => a - b)
const percentile = (p: number) => `${Math.round(latencies[Math.ceil(p * latencies.length) - 1]!)} ms`
console.table({
  Responses: Object.entries(responses).map(([status, count]) => `${count} × ${status}`).join(', '),
  'Response time, median': percentile(0.5),
  'Response time, 95th percentile': percentile(0.95),
  'Response time, slowest': percentile(1),
  'Events saved': now.saved,
  'Events in a finding': now.grouped,
  Findings: rows[0]!.findings,
  'Analysis jobs run': rows[0]!.analyses,
  'Most jobs waiting at once': peakWaiting,
  'All answered after': `${sentAfter.toFixed(1)} s`,
  'All in a finding after': groupedAfter ? `${groupedAfter.toFixed(1)} s` : 'not finished',
  'All analyzed after': now.ready === now.saved ? `${finishedAfter.toFixed(1)} s` : 'not finished',
})
if (now.saved !== TOTAL || now.ready !== TOTAL) process.exitCode = 1
