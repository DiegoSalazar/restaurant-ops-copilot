import { readdir, readFile } from 'node:fs/promises'
import path from 'node:path'
import { transaction } from './db'
import { createBoss, createQueues } from './queue'

const directory = path.join(process.cwd(), 'db/migrations')

/** Applies new SQL files in order, then sets up the job queue. Safe to run on every start. */
export async function migrate() {
  await transaction(async (client) => {
    await client.query(`select pg_advisory_xact_lock(hashtextextended('migrate', 0))`)
    await client.query(
      'create table if not exists migrations (name text primary key, applied_at timestamptz not null default now())',
    )
    const applied = new Set((await client.query('select name from migrations')).rows.map((row) => row.name))
    for (const name of (await readdir(directory)).filter((f) => f.endsWith('.sql')).sort()) {
      if (applied.has(name)) continue
      await client.query(await readFile(path.join(directory, name), 'utf8'))
      await client.query('insert into migrations (name) values ($1)', [name])
      console.log(`[migrate] applied ${name}`)
    }
  })
  const boss = createBoss('migrate')
  await boss.start()
  await createQueues(boss)
  await boss.stop({ graceful: false })
}
