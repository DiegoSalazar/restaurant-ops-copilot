import path from 'node:path'
import { defineConfig } from 'vitest/config'

const databaseUrl =
  process.env.TEST_DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/copilot_test'

export default defineConfig({
  resolve: { alias: { '@': path.resolve(import.meta.dirname, 'src') } },
  test: {
    globalSetup: './tests/global-setup.ts',
    // The tests share one database and one job queue.
    fileParallelism: false,
    testTimeout: 30_000,
    hookTimeout: 30_000,
    env: {
      DATABASE_URL: databaseUrl,
      ANALYSIS_DELAY_SECONDS: '1',
      RETRY_WAIT_1_SECONDS: '1',
      RETRY_WAIT_2_SECONDS: '1',
      FAKE_AI_DELAY_MS: '20',
    },
  },
})
