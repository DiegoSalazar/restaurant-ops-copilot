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

/**
 * Lets the demo break the AI on purpose. The switch is in the database because the button is in the
 * web app and the AI runs in the worker. Only the summary call breaks, so events still get grouped.
 */
export const withSimulatedFailures = (provider: AiProvider): AiProvider => ({
  ...provider,
  async writeAnalysis(input, signal, correction) {
    const failure = await getAiFailure()
    if (!failure) return provider.writeAnalysis(input, signal, correction)
    await sleep(config.fakeAiDelayMs, undefined, { signal })
    if (failure === 'timeout') throw new AiError('AI call timed out (simulated)')
    return { simulated: 'This is not the shape we asked for' }
  },
})
