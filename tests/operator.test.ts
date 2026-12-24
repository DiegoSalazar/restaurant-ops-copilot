import type { PgBoss } from 'pg-boss'
import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { fakeProvider } from '@/ai/fake'
import { AiError, type AiProvider } from '@/ai/provider'
import { failFinding } from '@/server/analysis'
import { pool } from '@/server/db'
import { markReviewed, resolveFinding, retryAnalysis, updateAction } from '@/server/operator'
import { getDashboard, getFinding } from '@/server/views'
import { newRestaurant, openFindings, sampleFor, send, startWorker, waitFor, waitForGrouped, waitForSettled } from './harness'

let boss: PgBoss
let aiIsBroken = false
/** Set this to hold AI calls open, and call the function it returns to let them finish. */
let held: Promise<void> | undefined

const holdAi = () => {
  let release!: () => void
  held = new Promise((resolve) => (release = resolve))
  return release
}

const provider: AiProvider = {
  ...fakeProvider,
  async writeAnalysis(input, signal) {
    await held
    if (aiIsBroken) throw new AiError('broken on purpose', true)
    return fakeProvider.writeAnalysis(input, signal)
  },
}

beforeAll(async () => {
  boss = await startWorker(provider)
})
afterAll(async () => {
  await boss.stop({ graceful: false })
})
beforeEach(() => {
  aiIsBroken = false
  held = undefined
})

/** Sends one event and waits until its finding is ready. */
async function readyFinding() {
  const restaurantId = await newRestaurant()
  await send(boss, restaurantId, sampleFor(restaurantId)[0])
  const [finding] = await waitForSettled(restaurantId)
  return { restaurantId, findingId: finding.id as string }
}

async function failedFinding() {
  aiIsBroken = true
  const restaurantId = await newRestaurant()
  await send(boss, restaurantId, sampleFor(restaurantId)[0])
  const finding = await waitFor('the finding to fail', async () => {
    const [found] = await openFindings(restaurantId)
    return found?.analysis_status === 'failed' && found
  })
  return { restaurantId, findingId: finding.id as string }
}

const eventStatuses = async (restaurantId: string) =>
  (await pool.query('select status from events where restaurant_id = $1 order by event_id', [restaurantId])).rows.map(
    (row) => row.status,
  )

describe('what the manager can do', () => {
  it('retries a failed analysis and finishes it', async () => {
    const target = await failedFinding()
    expect(await getFinding(target.restaurantId, target.findingId)).toMatchObject({
      processing: 'failed',
      summary: null,
      plainSummary: '1 event for late deliveries, longest delay 42 minutes.',
      failure: { error: 'broken on purpose' },
    })

    aiIsBroken = false
    expect(await retryAnalysis(boss, target)).toBe(true)
    await waitForSettled(target.restaurantId)
    expect(await getFinding(target.restaurantId, target.findingId)).toMatchObject({
      processing: 'ready',
      simulated: true,
      lastError: null,
      failure: null,
    })
    expect((await getDashboard(target.restaurantId)).open).toMatchObject([
      { summary: [{ text: '1 event mentions late deliveries.', event_ids: ['evt_1001'] }] },
    ])
    expect(await eventStatuses(target.restaurantId)).toEqual(['ready'])
  })

  it('does not let a late dead letter fail a finding that is being retried', async () => {
    const target = await failedFinding()
    aiIsBroken = false
    const release = holdAi()
    await retryAnalysis(boss, target)

    await failFinding(target, 'too late')
    expect(await getFinding(target.restaurantId, target.findingId)).toMatchObject({ processing: 'analyzing' })
    release()
    await waitForSettled(target.restaurantId)
  })

  it('refuses to retry a finding that has not failed', async () => {
    expect(await retryAnalysis(boss, await readyFinding())).toBe(false)
  })

  it('resolves only finished findings, and links a returning problem to the resolved one', async () => {
    const release = holdAi()
    const restaurantId = await newRestaurant()
    const [delay, complaint] = sampleFor(restaurantId)
    await send(boss, restaurantId, delay)
    await waitForGrouped(restaurantId, 'evt_1001')
    const [running] = await openFindings(restaurantId)
    expect(await resolveFinding({ restaurantId, findingId: running.id })).toBe(false)

    release()
    await waitForSettled(restaurantId)
    expect(await resolveFinding({ restaurantId, findingId: running.id })).toBe(true)
    expect(await getDashboard(restaurantId)).toMatchObject({ open: [], resolved: [{ id: running.id }], incoming: [] })

    await send(boss, restaurantId, complaint)
    const [returned] = await waitForSettled(restaurantId)
    expect(await getFinding(restaurantId, returned.id)).toMatchObject({ previousFindingId: running.id, evidenceCount: 1 })
    expect(await eventStatuses(restaurantId)).toEqual(['ready', 'ready'])
  })

  it('keeps a dismissed action, with its reason, when new evidence rewrites the rest', async () => {
    const target = await readyFinding()
    const before = await getFinding(target.restaurantId, target.findingId)
    const action = before!.actions[0]!
    expect(await updateAction(target, action.id, 'dismissed', 'not_useful')).toBe(true)

    await send(boss, target.restaurantId, sampleFor(target.restaurantId)[1])
    await waitForGrouped(target.restaurantId, 'evt_1002')
    await waitForSettled(target.restaurantId)
    const after = await getFinding(target.restaurantId, target.findingId)
    expect(after!.actions).toContainEqual({ ...action, status: 'dismissed', dismissReason: 'not_useful' })
    expect(after!.actions.filter((a) => a.text === action.text)).toHaveLength(1)
    expect(after!.actions.some((a) => a.status === 'todo')).toBe(true)
  })

  it('shows a reviewed finding as new again when evidence arrives', async () => {
    const target = await readyFinding()
    expect(await markReviewed(target, 1)).toBe(true)
    expect(await getFinding(target.restaurantId, target.findingId)).toMatchObject({ reviewed: true })

    await send(boss, target.restaurantId, sampleFor(target.restaurantId)[1])
    await waitForGrouped(target.restaurantId, 'evt_1002')
    expect(await getFinding(target.restaurantId, target.findingId)).toMatchObject({ reviewed: false })
    // A click based on the old evidence doesn't count for the new.
    expect(await markReviewed(target, 1)).toBe(false)
    await waitForSettled(target.restaurantId)
  })

  it("cannot touch another restaurant's finding", async () => {
    const { findingId, restaurantId } = await readyFinding()
    const other = { restaurantId: await newRestaurant(), findingId }
    const action = (await getFinding(restaurantId, findingId))!.actions[0]!
    expect(await getFinding(other.restaurantId, findingId)).toBeUndefined()
    expect(await resolveFinding(other)).toBe(false)
    expect(await markReviewed(other, 1)).toBe(false)
    expect(await updateAction(other, action.id, 'done', null)).toBe(false)
  })
})
