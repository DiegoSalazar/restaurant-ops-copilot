import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fakeProvider } from '@/ai/fake'
import { AiError, type AiProvider, type AnalysisInput } from '@/ai/provider'
import { config } from '@/config'
import { pool } from '@/server/db'
import { getFinding } from '@/server/views'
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

const eventStatuses = async (restaurantId: string) =>
  (await pool.query('select status from events where restaurant_id = $1 order by event_id', [restaurantId])).rows.map(
    (row) => row.status,
  )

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
    // Three attempts, each with one repair request.
    expect(calls).toBe(6)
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

  it('gives up on an AI that never answers, even if it ignores being cancelled', async () => {
    const usual = config.aiTimeoutMs
    config.aiTimeoutMs = 100
    try {
      behavior = () => new Promise(() => {})
      const restaurantId = await newRestaurant()
      await send(boss, restaurantId, sampleFor(restaurantId)[0])
      expect(await waitForFailed(restaurantId)).toMatchObject({ last_error: 'AI call timed out after 0.1s' })
      expect(calls).toBe(3)
    } finally {
      config.aiTimeoutMs = usual
    }
  })

  it('falls back to plain counts when none of the AI’s claims pass, and records why', async () => {
    behavior = async () => {
      const claim = { text: 'Multiple customers complained in the evening shift.', event_ids: ['evt_1001'] }
      return { issue: 'Late deliveries', summary: [claim], actions: [claim] }
    }
    const restaurantId = await newRestaurant()
    await send(boss, restaurantId, sampleFor(restaurantId)[0])
    const [finding] = await waitForSettled(restaurantId)
    const detail = await getFinding(restaurantId, finding.id)
    expect(detail).toMatchObject({
      processing: 'ready',
      summary: [],
      actions: [],
      plainSummary: '1 event for late deliveries, longest delay 42 minutes.',
    })
    expect(detail!.analysis!.rejected[0]!.reason).toContain('do not identify customers')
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

  it('saves an answer about slightly old evidence, but keeps the finding updating', async () => {
    let held: Promise<void>
    const holdNextCall = () => {
      let release!: () => void
      held = new Promise((resolve) => (release = resolve))
      return release
    }
    behavior = async (_call, input, signal) => {
      await held
      return fakeProvider.writeAnalysis(input, signal)
    }
    const release = holdNextCall()
    const restaurantId = await newRestaurant()
    const [delay, complaint] = sampleFor(restaurantId)
    await send(boss, restaurantId, delay)
    await waitFor('the first AI call', async () => calls === 1)

    await send(boss, restaurantId, complaint)
    await waitForGrouped(restaurantId, 'evt_1002')
    const second = holdNextCall()
    release()

    // Only the event that the first summary covers is done. The other one waits for the second.
    const [outdated] = await waitFor('the first summary', async () => {
      const found = await openFindings(restaurantId)
      return found[0]?.analyzed_version === 1 && found
    })
    expect(outdated).toMatchObject({ evidence_version: 2, analysis_status: 'analyzing', ready_analyses: 1 })
    expect(await getFinding(restaurantId, outdated.id)).toMatchObject({ processing: 'updating' })
    expect(await eventStatuses(restaurantId)).toEqual(['ready', 'processing'])
    second()

    const [finding] = await waitForSettled(restaurantId)
    expect(finding).toMatchObject({ event_ids: ['evt_1001', 'evt_1002'], evidence_version: 2, ready_analyses: 2 })
    expect(await eventStatuses(restaurantId)).toEqual(['ready', 'ready'])
  })
})
