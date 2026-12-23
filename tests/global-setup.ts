import { setTimeout as sleep } from 'node:timers/promises'
import pg from 'pg'
import type { TestProject } from 'vitest/node'

/** Creates an empty test database, so tests never touch the one the app uses. */
export default async function setup(project: TestProject) {
  const url = new URL(project.config.env.DATABASE_URL!)
  const name = url.pathname.slice(1)
  if (!name.endsWith('_test')) throw new Error(`Refusing to reset "${name}": test databases must end in _test`)
  url.pathname = '/postgres'
  const client = await connect(url.toString())
  await client.query(`drop database if exists "${name}" with (force)`)
  await client.query(`create database "${name}"`)
  await client.end()
}

/** A container that was only just started refuses connections for a few seconds, so keep trying. */
async function connect(connectionString: string) {
  const deadline = Date.now() + 15_000
  for (;;) {
    const client = new pg.Client({ connectionString })
    // The failure is handled below. Without a listener, a dropped connection would end the process.
    client.on('error', () => {})
    try {
      await client.connect()
      return client
    } catch (error) {
      if (Date.now() > deadline) throw error
      await sleep(500)
    }
  }
}
