const number = (name: string, fallback: number) => {
  const raw = process.env[name]
  if (raw === undefined || raw === '') return fallback
  const value = Number(raw)
  if (!Number.isFinite(value) || value < 0) throw new Error(`${name} must be a positive number`)
  return value
}

/** A JSON object, for AI settings that differ between servers. */
const jsonObject = (name: string): Record<string, unknown> | undefined => {
  const raw = process.env[name]
  if (!raw) return undefined
  try {
    const value: unknown = JSON.parse(raw)
    if (value && typeof value === 'object' && !Array.isArray(value)) return value as Record<string, unknown>
  } catch {
    // Falls through to the error below.
  }
  throw new Error(`${name} must be a JSON object`)
}

export const config = {
  databaseUrl:
    process.env.DATABASE_URL ?? 'postgres://postgres:postgres@localhost:5432/copilot',

  /** Events with the same problem join a finding when they are closer together than this. */
  groupingWindowHours: 4,

  /** Wait after new evidence before calling the AI, so a burst costs one call. */
  analysisDelaySeconds: number('ANALYSIS_DELAY_SECONDS', 3),
  /** The AI reads this many of a finding's newest events, so a huge finding can't become a huge request. */
  analysisEventLimit: number('ANALYSIS_EVENT_LIMIT', 40),
  /** Waits before the second and third attempt. Their count sets the number of attempts. */
  retryWaitsSeconds: [number('RETRY_WAIT_1_SECONDS', 3), number('RETRY_WAIT_2_SECONDS', 7)],
  /** See src/ai/select.ts for how these choose a provider. */
  anthropicApiKey: process.env.ANTHROPIC_API_KEY || undefined,
  aiBaseUrl: process.env.AI_BASE_URL || undefined,
  aiApiKey: process.env.AI_API_KEY || undefined,
  aiModel: process.env.AI_MODEL || undefined,
  /** A second model for checking claims. A stronger one than the writer works best. Defaults to the same one. */
  aiJudgeModel: process.env.AI_JUDGE_MODEL || undefined,
  aiRequestOptions: jsonObject('AI_REQUEST_OPTIONS'),
  aiTimeoutMs: number('AI_TIMEOUT_MS', 20_000),

  /** Shared by all workers. They don't apply to the scripted AI, which costs nothing. */
  aiCallsPerMinute: number('AI_CALLS_PER_MINUTE', 60),
  /** For each restaurant. A summary takes two calls, or up to five if claims are rejected. */
  aiCallsPerDay: number('AI_CALLS_PER_DAY', 1000),

  /** AI calls one worker process runs at once, and the share one restaurant can take. */
  analysisConcurrency: number('ANALYSIS_CONCURRENCY', 4),
  analysisPerRestaurant: number('ANALYSIS_PER_RESTAURANT', 2),
  groupingConcurrency: number('GROUPING_CONCURRENCY', 8),
  groupingPerRestaurant: number('GROUPING_PER_RESTAURANT', 4),

  /** Refuse new events beyond this many waiting. High enough to hold the whole 100,000-event spike. */
  maxWaitingEvents: number('MAX_WAITING_EVENTS', 100_000),

  /** The dashboard says so when a job has been ready to run for longer than this. */
  behindAfterSeconds: 10,

  /** Makes processing states visible when the fake AI is used. */
  fakeAiDelayMs: number('FAKE_AI_DELAY_MS', 1200),
}

export const maxAttempts = config.retryWaitsSeconds.length + 1
