import { createAi } from '@/ai'
import { pool } from '@/server/db'
import { createBoss } from '@/server/queue'
import { registerWorkers } from './worker'

const boss = createBoss('worker')
await boss.start()
const ai = createAi()
await registerWorkers(boss, ai)
console.log(`[worker] ready, using ${ai.provider.name}/${ai.provider.model}`)

let stopping = false
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.on(signal, async () => {
    if (stopping) return
    stopping = true
    console.log(`[worker] ${signal}, finishing current jobs`)
    await boss.stop({ graceful: true, timeout: 25_000 })
    await pool.end()
    process.exit(0)
  })
}
