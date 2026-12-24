import { createAi } from '@/ai'
import { selectProvider } from '@/ai/select'
import { reserveAiCall } from '@/server/ai-limits'
import { pool } from '@/server/db'
import { createBoss } from '@/server/queue'
import { withSimulator } from '@/server/simulator'
import { registerWorkers } from './worker'

const boss = createBoss('worker')
await boss.start()
const ai = withSimulator(createAi(selectProvider(), reserveAiCall))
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
