import { randomUUID } from 'node:crypto'
import { setTimeout as sleep } from 'node:timers/promises'
import { parseArgs } from 'node:util'
import { burstEvent, DEMO_RESTAURANTS, sendAtRate, SPIKE_PER_SECOND } from '@/core/burst'
import { pool } from '@/server/db'
import { QUEUES } from '@/server/queue'

/**
 * Sends events at the assignment's rate (100,000 in 10 minutes), waits for the workers to catch up,
 * and prints what it measured.
 *
 *   scripts/burst.ts                                       1,000 events to the 3 demo restaurants
 *   scripts/burst.ts --events 100000 --restaurants 200     the whole spike, from a chain of 200
 */
const { values: options } = parseArgs({
  options: {
    events: { type: 'string', default: '1000' },
    restaurants: { type: 'string' },
    url: { type: 'string', default: 'http://localhost:3000' },
  },
})
const total = Number(options.events)
const run = `burst_${randomUUID().slice(0, 8)}`
const restaurants = options.restaurants ? await createChain(Number(options.restaurants)) : DEMO_RESTAURANTS
const giveUpAfterMs = (total / SPIKE_PER_SECOND) * 1000 + 5 * 60_000
/** Counting is slower with more events, so do it less often. */
const pollMs = Math.max(250, total / 50)

async function createChain(size: number) {
  const { rows } = await pool.query<{ id: string }>(
    `insert into restaurants (id, name, timezone)
     select $1 || '_' || n, 'Burst test ' || n, 'America/New_York' from generate_series(1, $2::int) n
     returning id`,
    [run, size],
  )
  return rows.map((row) => row.id)
}

const latencies: number[] = []
const responses: Record<string, number> = {}

async function sendEvent(index: number) {
  // Random, because taking turns could give a restaurant the same type of event every time.
  const restaurant = restaurants[Math.floor(Math.random() * restaurants.length)]
  const started = performance.now()
  const status = await fetch(`${options.url}/restaurants/${restaurant}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(burstEvent(run, index)),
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
const rate = Math.round(SPIKE_PER_SECOND)
console.log(`Sending ${total} events for ${restaurants.length} restaurants to ${options.url} at ${rate} per second…`)

let sentAfter = 0
const sending = sendAtRate(total, SPIKE_PER_SECOND, sendEvent).then((duration) => {
  sentAfter = duration
})

let peakWaiting = 0
let groupedAfter = 0
let nextReport = 15
let now: Awaited<ReturnType<typeof progress>>
for (;;) {
  const allSent = sentAfter > 0
  now = await progress()
  peakWaiting = Math.max(peakWaiting, now.waiting)
  if (allSent && !groupedAfter && now.grouped === now.saved) groupedAfter = seconds()
  if (allSent && now.ready === now.saved) break
  if (performance.now() - started > giveUpAfterMs) break
  if (seconds() > nextReport) {
    console.log(`${Math.round(seconds())} s: ${now.saved} saved, ${now.grouped} in a finding, ${now.waiting} jobs waiting`)
    nextReport += 15
  }
  await sleep(pollMs)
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
if (now.saved !== total || now.ready !== total) process.exitCode = 1
