import { spawn, type ChildProcess } from 'node:child_process'
import { once } from 'node:events'
import type { PgBoss } from 'pg-boss'
import { afterAll, afterEach, beforeAll, describe, expect, it } from 'vitest'
import { createAi } from '@/ai'
import { analyzeFinding } from '@/server/analysis'
import { pool } from '@/server/db'
import { groupEvent } from '@/server/grouping'
import { migrate } from '@/server/migrate'
import { createBoss } from '@/server/queue'
import { crashNextAnalysis } from '@/server/simulator'
import { getFinding } from '@/server/views'
import { newRestaurant, openFindings, sampleFor, send, waitFor, waitForSettled } from './harness'

/** Only adds jobs, like the web app. The workers here are separate processes that we can kill. */
let boss: PgBoss
let worker: ChildProcess

beforeAll(async () => {
  await migrate()
  boss = await createBoss('web').start()
})
afterEach(() => kill(worker))
afterAll(async () => {
  await boss.stop({ graceful: false })
})

/** Runs the real worker with the scripted AI, whatever keys this computer has set. */
function startWorkerProcess(aiDelayMs: number) {
  return spawn(process.execPath, ['--import', 'tsx', 'src/worker/index.ts'], {
    env: { ...process.env, AI_BASE_URL: '', ANTHROPIC_API_KEY: '', FAKE_AI_DELAY_MS: String(aiDelayMs) },
    stdio: ['ignore', 'ignore', 'inherit'],
  })
}

/** SIGKILL can't be caught, so the worker gets no chance to clean up. */
async function kill(process: ChildProcess) {
  if (process.exitCode !== null || process.signalCode !== null) return
  const exited = once(process, 'exit')
  process.kill('SIGKILL')
  await exited
}

async function analysisJobs(findingId: string) {
  const { rows } = await pool.query(
    `select state, retry_count from pgboss.job where name = 'analyze-finding' and singleton_key = $1`,
    [findingId],
  )
  return rows
}

describe('when a worker dies', () => {
  it('finishes the analysis after a restart, exactly once', { timeout: 60_000 }, async () => {
    const restaurantId = await newRestaurant()
    // The AI takes a minute, so this worker can't finish before we kill it.
    worker = startWorkerProcess(60_000)
    await send(boss, restaurantId, sampleFor(restaurantId)[0])
    const findingId = await waitFor('the analysis to start', async () => {
      const [finding] = await openFindings(restaurantId)
      const [job] = finding ? await analysisJobs(finding.id) : []
      return job?.state === 'active' && (finding.id as string)
    })

    await kill(worker)
    expect(await getFinding(restaurantId, findingId)).toMatchObject({ processing: 'analyzing', summary: null })

    worker = startWorkerProcess(20)
    const [finding] = await waitForSettled(restaurantId, 40_000)
    expect(finding).toMatchObject({ id: findingId, event_ids: ['evt_1001'], ready_analyses: 1 })
    // The same job ran again. Nobody had to send the event twice.
    await waitFor('the job to complete', async () => (await analysisJobs(findingId))[0]?.state === 'completed')
    expect(await analysisJobs(findingId)).toEqual([{ state: 'completed', retry_count: 1 }])
  })

  it('loses nothing and doubles nothing when the simulator crashes it', { timeout: 60_000 }, async () => {
    const restaurantId = await newRestaurant()
    const event = sampleFor(restaurantId)[0]
    await crashNextAnalysis()
    worker = startWorkerProcess(20)
    const died = once(worker, 'exit')
    expect(await send(boss, restaurantId, event)).toMatchObject({ status: 'accepted' })
    expect(await send(boss, restaurantId, event)).toMatchObject({ status: 'duplicate' })
    expect(await died).toEqual([null, 'SIGKILL'])

    // Docker does this part in the real app.
    worker = startWorkerProcess(20)
    const findings = await waitForSettled(restaurantId, 40_000)
    expect(findings).toMatchObject([{ event_ids: ['evt_1001'], ready_analyses: 1 }])
  })

  it('changes nothing when a job runs again after its work was already saved', async () => {
    const restaurantId = await newRestaurant()
    worker = startWorkerProcess(20)
    await send(boss, restaurantId, sampleFor(restaurantId)[0])
    const [finding] = await waitForSettled(restaurantId)
    const before = await getFinding(restaurantId, finding.id)

    // A worker that dies after saving, but before telling the queue, leaves exactly these repeats.
    await groupEvent(boss, createAi(), { restaurantId, eventId: 'evt_1001' })
    await analyzeFinding(boss, createAi(), { restaurantId, findingId: finding.id })

    expect(await openFindings(restaurantId)).toMatchObject([{ evidence_version: 1, ready_analyses: 1 }])
    expect(await getFinding(restaurantId, finding.id)).toEqual(before)
  })
})
