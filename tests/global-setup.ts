import pg from 'pg'
import type { TestProject } from 'vitest/node'

/** Creates an empty test database, so tests never touch the one the app uses. */
export default async function setup(project: TestProject) {
  const url = new URL(project.config.env.DATABASE_URL!)
  const name = url.pathname.slice(1)
  if (!name.endsWith('_test')) throw new Error(`Refusing to reset "${name}": test databases must end in _test`)
  url.pathname = '/postgres'
  const client = new pg.Client({ connectionString: url.toString() })
  await client.connect()
  await client.query(`drop database if exists "${name}" with (force)`)
  await client.query(`create database "${name}"`)
  await client.end()
}
