import { PgBoss } from 'pg-boss'
import { config } from '@/config'
import type { Client } from './db'

export const QUEUES = {
  group: 'group-event',
  analyze: 'analyze-finding',
  deadLetter: 'dead-letter',
} as const

export type GroupJob = { restaurantId: string; eventId: string }
export type AnalyzeJob = { restaurantId: string; findingId: string }

/** The worker maintains the queue. The web app only adds jobs to it. */
export function createBoss(role: 'web' | 'worker' | 'migrate') {
  const boss = new PgBoss({
    connectionString: config.databaseUrl,
    max: role === 'web' ? 2 : 10,
    schedule: false,
    supervise: role === 'worker',
    migrate: role === 'migrate',
    createSchema: role === 'migrate',
    useListenNotify: role === 'worker',
    // How quickly a killed worker's jobs are noticed. The default is 60 seconds.
    superviseIntervalSeconds: 5,
    monitorIntervalSeconds: 5,
  })
  boss.on('error', (error) => console.error('[queue]', error))
  return boss
}

/**
 * pg-boss retries cover crashed workers and unexpected errors. AI failures are retried by our own
 * code instead, because they need exact waits and a status the dashboard can show.
 */
export async function createQueues(boss: PgBoss) {
  await boss.createQueue(QUEUES.deadLetter, { retryLimit: 5, retryDelay: 5 })
  const crashSafe = {
    deadLetter: QUEUES.deadLetter,
    retryLimit: 5,
    retryDelay: 1,
    heartbeatSeconds: 10,
    notify: true,
  }
  await boss.createQueue(QUEUES.group, crashSafe)
  // 'short' allows one waiting job per finding, so a burst of events costs one analysis.
  await boss.createQueue(QUEUES.analyze, { ...crashSafe, policy: 'short' })
}

/** Lets pg-boss write inside our transaction: the job exists only if our own rows do. */
const inTransaction = (client: Client) => ({
  executeSql: (text: string, values?: unknown[]) => client.query(text, values),
})

export async function enqueueGrouping(boss: PgBoss, client: Client, job: GroupJob) {
  const id = await boss.send(QUEUES.group, job, {
    db: inTransaction(client),
    group: { id: job.restaurantId },
  })
  if (!id) throw new Error(`Could not queue event ${job.eventId}`)
}

/**
 * Returns without adding a job when one is already waiting for this finding. That job will read
 * the newest evidence, because it locks the finding row before reading it.
 */
export async function enqueueAnalysis(boss: PgBoss, client: Client, job: AnalyzeJob, delaySeconds: number) {
  await boss.send(QUEUES.analyze, job, {
    db: inTransaction(client),
    group: { id: job.restaurantId },
    singletonKey: job.findingId,
    startAfter: delaySeconds,
  })
}

// Counting on every request would slow down exactly when the queue is long, so each web process
// counts at most once a second.
let waiting = { count: 0, until: 0 }

/** True when too many events are waiting to be grouped. The sender should try again later. */
export async function queueIsFull(client: Client): Promise<boolean> {
  if (Date.now() >= waiting.until) {
    waiting.until = Date.now() + 1000
    const { rows } = await client.query<{ count: number }>(
      `select count(*)::int as count from pgboss.job where name = $1 and state in ('created', 'retry')`,
      [QUEUES.group],
    )
    waiting.count = rows[0]!.count
  }
  return waiting.count >= config.maxWaitingEvents
}

// One started instance per web process, shared across reloads and concurrent first requests.
const store = globalThis as { __webBoss?: Promise<PgBoss> }
export function webBoss(): Promise<PgBoss> {
  store.__webBoss ??= createBoss('web')
    .start()
    .catch((error) => {
      store.__webBoss = undefined
      throw error
    })
  return store.__webBoss
}
