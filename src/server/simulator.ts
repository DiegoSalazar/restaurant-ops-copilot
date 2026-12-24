import { setTimeout as sleep } from 'node:timers/promises'
import { createAi, type Ai } from '@/ai'
import { fakeProvider } from '@/ai/fake'
import { AiError, type AiProvider } from '@/ai/provider'
import { config } from '@/config'
import { pool, type Client } from './db'

/** What the simulator makes the AI do wrong. Unsupported claims are caught, so that analysis still succeeds. */
export type AiFailure = 'timeout' | 'malformed' | 'unsupported_claims'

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

/** What the scripted AI does under each setting. */
const SCRIPTS: Record<AiFailure, AiProvider['writeAnalysis']> = {
  timeout: async () => {
    throw new AiError('AI call timed out (simulated)')
  },
  malformed: async () => ({ simulated: 'This is not the shape we asked for' }),

  /** The assignment's own sample finding, word for word. Two of its claims go beyond the events. */
  unsupported_claims: async ({ evidence }, _signal, correction) => {
    const event_ids = evidence.map(({ event }) => event.event_id)
    const cite = (text: string) => ({ text, event_ids })
    return {
      issue: 'Repeated missing items and delivery delays',
      summary: [
        cite(
          correction
            ? 'Two reports mention missing items, and one order was delayed by 42 minutes.'
            : 'Multiple customers reported missing items, including one order delayed by 42 minutes.',
        ),
      ],
      actions: [
        cite(
          correction
            ? 'Review the packaging workflow'
            : 'Review the packaging workflow during the evening shift',
        ),
        cite('Contact the affected customer'),
        cite('Check whether delays are concentrated with a specific delivery provider'),
      ],
    }
  },
}

/**
 * Lets the demo crash the worker, or script the AI's summaries. The switches are in the database
 * because the buttons are in the web app and the AI runs in the worker. Reading text is left alone,
 * so events still get grouped. A scripted answer goes through the same checks as a real one, and is
 * saved as the fake AI's, whatever model is configured.
 */
export const withSimulator = (ai: Ai): Ai => ({
  ...ai,
  async writeAnalysis(input) {
    await crashIfAsked()
    const setting = await getAiFailure()
    if (!setting) return ai.writeAnalysis(input)
    const scripted: AiProvider = {
      ...fakeProvider,
      async writeAnalysis(...args) {
        await sleep(config.fakeAiDelayMs, undefined, { signal: args[1] })
        return SCRIPTS[setting](...args)
      },
    }
    return createAi(scripted).writeAnalysis(input)
  },
})
