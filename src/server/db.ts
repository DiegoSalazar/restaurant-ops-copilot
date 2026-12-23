import pg from 'pg'
import { config } from '@/config'

// Next.js reloads modules in development. Keep one pool across reloads.
const store = globalThis as { __pool?: pg.Pool }
export const pool = (store.__pool ??= createPool())

function createPool() {
  const created = new pg.Pool({ connectionString: config.databaseUrl, max: 20 })
  created.on('error', (error) => console.error('[db] idle connection failed:', error.message))
  return created
}

export type Client = pg.PoolClient

export async function transaction<T>(run: (client: Client) => Promise<T>): Promise<T> {
  const client = await pool.connect()
  let broken: Error | undefined
  try {
    await client.query('begin')
    const result = await run(client)
    await client.query('commit')
    return result
  } catch (error) {
    await client.query('rollback').catch((e: Error) => (broken = e))
    throw error
  } finally {
    client.release(broken)
  }
}
