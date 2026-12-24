import { setTimeout as sleep } from 'node:timers/promises'
import { AiError, type AiProvider } from '@/ai/provider'
import { config } from '@/config'
import { pool, type Client } from './db'

export type AiFailure = 'timeout' | 'malformed'

export async function getAiFailure(client: Pick<Client, 'query'> = pool): Promise<AiFailure | null> {
  const { rows } = await client.query<{ ai_failure: AiFailure | null }>('select ai_failure from simulator')
  return rows[0]?.ai_failure ?? null
}

export async function setAiFailure(failure: AiFailure | null) {
  await pool.query('update simulator set ai_failure = $1', [failure])
}

export async function crashNextAnalysis() {
  await pool.query('update simulator set crash_worker = true')
}

/** SIGKILL can't be caught, so the worker gets no chance to clean up. Docker then starts it again. */
async function crashIfAsked() {
  // Clearing the switch in the same statement means only one worker dies, and only once.
  const { rowCount } = await pool.query('update simulator set crash_worker = false where crash_worker')
  if (!rowCount) return
  console.warn('[simulator] killing this worker in the middle of an analysis')
  process.kill(process.pid, 'SIGKILL')
}

/**
 * Lets the demo break the AI or the worker on purpose. The switches are in the database because the buttons are in
 * the web app and the AI runs in the worker. Only the summary call breaks, so events still get grouped.
 */
export const withSimulatedFailures = (provider: AiProvider): AiProvider => ({
  ...provider,
  async writeAnalysis(input, signal, correction) {
    await crashIfAsked()
    const failure = await getAiFailure()
    if (!failure) return provider.writeAnalysis(input, signal, correction)
    await sleep(config.fakeAiDelayMs, undefined, { signal })
    if (failure === 'timeout') throw new AiError('AI call timed out (simulated)')
    return { simulated: 'This is not the shape we asked for' }
  },
})
