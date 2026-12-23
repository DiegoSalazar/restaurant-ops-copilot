const number = (name: string, fallback: number) => {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a positive number`)
  return value
}

export const config = {
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/copilot',

  /** Events with the same problem join a finding when they are closer together than this. */
  groupingWindowHours: 4,

  /** Wait after new evidence before calling the AI, so a burst costs one call. */
  analysisDelaySeconds: number('ANALYSIS_DELAY_SECONDS', 3),
  /** Waits before the second and third attempt. Their count sets the number of attempts. */
  retryWaitsSeconds: [number('RETRY_WAIT_1_SECONDS', 3), number('RETRY_WAIT_2_SECONDS', 7)],
  /** Without a key, the scripted fake AI is used. */
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
  aiModel: process.env.AI_MODEL || 'claude-opus-5-6',
  aiTimeoutMs: number('AI_TIMEOUT_MS', 20_000),

  /** AI calls one worker process runs at once, and the share one restaurant can take. */
  analysisConcurrency: number('ANALYSIS_CONCURRENCY', 4),
  analysisPerRestaurant: number('ANALYSIS_PER_RESTAURANT', 2),
  groupingConcurrency: number('GROUPING_CONCURRENCY', 8),
  groupingPerRestaurant: number('GROUPING_PER_RESTAURANT', 4),

  /** Makes processing states visible when the fake AI is used. */
  fakeAiDelayMs: number('FAKE_AI_DELAY_MS', 1200),
}

export const maxAttempts = config.retryWaitsSeconds.length + 1
