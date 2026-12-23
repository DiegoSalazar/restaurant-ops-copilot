import { pool } from '@/server/db'
import { migrate } from '@/server/migrate'

await migrate()
await pool.end()
console.log('[migrate] database ready')
