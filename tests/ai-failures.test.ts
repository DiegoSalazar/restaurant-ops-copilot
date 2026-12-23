import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fakeProvider } from '@/ai/fake'
import { AiError, type AiProvider, type AnalysisInput } from '@/ai/provider'
import { pool } from '@/server/db'
import { newRestaurant, openFindings, sampleFor, send, startWorker, waitFor, waitForGrouped, waitForSettled } from './harness'

let boss: PgBoss
let calls = 0
/** What the model does on each call. Tests replace it. */
let behavior: (call: number, input: AnalysisInput, signal: AbortSignal) => Promise<unknown>

const provider: AiProvider = {
  ...fakeProvider,
  writeAnalysis: (input, signal) => behavior(++calls, input, signal),
}

beforeAll(async () => {
  boss = await startWorker(provider)
})
afterAll(async () => {
  await boss.stop({ graceful: false })
})
beforeEach(() => {
  calls = 0
})

const waitForFailed = (restaurantId: string) =>
  waitFor('the finding to fail', async () => {
    const [finding] = await openFindings(restaurantId)
    return finding?.analysis_status === 'failed' && finding
  })

const deadLetters = async (findingId: string) =>
  (await pool.query(`select 1 from pgboss.job where name = 'dead-letter' and data->>'findingId' = $1`, [findingId]))
    .rowCount

describe('when the AI misbehaves', () => {
  it('recovers when an outage ends before the attempts run out', async () => {
    behavior = async (call, input, signal) => {
      if (call < 3) throw new Error('503 from provider')
      return fakeProvider.writeAnalysis(input, signal)
    }
    const restaurantId = await newRestaurant()
    await send(boss, restaurantId, sampleFor(restaurantId)[0])
    await waitFor('a visible retry', async () => (await openFindings(restaurantId))[0]?.analysis_status === 'retrying')
    const [finding] = await waitForSettled(restaurantId)
    expect(calls).toBe(3)
    expect(finding).toMatchObject({ ready_analyses: 1, last_error: null })
  })

  it('stops after three malformed answers, says so, and keeps the evidence', async () => {
    behavior = async () => ({ nonsense: true })
    const restaurantId = await newRestaurant()
    await send(boss, restaurantId, sampleFor(restaurantId)[0])
    const finding = await waitForFailed(restaurantId)
    expect(calls).toBe(3)
    expect(finding).toMatchObject({
      event_ids: ['evt_1001'],
      priority: 'high',
      analyzed_version: null,
      last_error: 'AI returned output in the wrong shape',
    })
    await waitFor('the dead letter', async () => (await deadLetters(finding.id)) === 1)
    const { rows } = await pool.query('select status from events where restaurant_id = $1', [restaurantId])
    expect(rows).toEqual([{ status: 'failed' }])
  })

  it('does not retry an error that retrying cannot fix', async () => {
    behavior = async () => {
      throw new AiError('invalid API key', true)
    }
    const restaurantId = await newRestaurant()
    await send(boss, restaurantId, sampleFor(restaurantId)[0])
    expect(await waitForFailed(restaurantId)).toMatchObject({ last_error: 'invalid API key' })
    expect(calls).toBe(1)
  })

  it('discards an answer about old evidence when a new event arrives during the call', async () => {
    let release!: () => void
    const held = new Promise<void>((resolve) => (release = resolve))
    behavior = async (call, input, signal) => {
      if (call === 1) await held
      return fakeProvider.writeAnalysis(input, signal)
    }
    const restaurantId = await newRestaurant()
    const [delay, complaint] = sampleFor(restaurantId)
    await send(boss, restaurantId, delay)
    await waitFor('the first AI call', async () => calls === 1)

    await send(boss, restaurantId, complaint)
    await waitForGrouped(restaurantId, 'evt_1002')
    release()

    const [finding] = await waitForSettled(restaurantId)
    expect(finding).toMatchObject({ event_ids: ['evt_1001', 'evt_1002'], evidence_version: 2, ready_analyses: 1 })
    const { rows } = await pool.query('select evidence_version from analyses where finding_id = $1', [finding.id])
    expect(rows).toEqual([{ evidence_version: 2 }])
  })
})
