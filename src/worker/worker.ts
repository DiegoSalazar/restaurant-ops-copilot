import type { PgBoss } from 'pg-boss'
import type { Ai } from '@/ai'
import { config } from '@/config'
import { analyzeFinding, failFinding } from '@/server/analysis'
import { failEvent, groupEvent } from '@/server/grouping'
import { QUEUES, type AnalyzeJob, type GroupJob } from '@/server/queue'

// New jobs wake a worker at once. Jobs put back after a crash don't, so polling has to find them,
// and the default of 30 seconds would make recovery slow.
// burstWhenBatchFull skips the wait after a job while more are waiting. Without it, a backlog clears
// only as fast as we poll.
const polling = { pollingIntervalSeconds: 0.5, notifyPollingIntervalSeconds: 1, burstWhenBatchFull: true }

export async function registerWorkers(boss: PgBoss, ai: Ai) {
  await boss.work<GroupJob>(
    QUEUES.group,
    {
      localConcurrency: config.groupingConcurrency,
      groupConcurrency: config.groupingPerRestaurant,
      ...polling,
    },
    async ([job]) => {
      if (job) await groupEvent(boss, ai, job.data)
    },
  )

  await boss.work<AnalyzeJob>(
    QUEUES.analyze,
    {
      localConcurrency: config.analysisConcurrency,
      groupConcurrency: config.analysisPerRestaurant,
      ...polling,
      perJobResults: true,
    },
    async ([job]) => {
      if (!job) return []
      const outcome = await analyzeFinding(boss, ai, job.data)
      return [
        outcome.done
          ? { id: job.id, status: 'completed' as const }
          : { id: job.id, status: 'deadletter' as const, output: { error: outcome.error } },
      ]
    },
  )

  // Jobs land here after an AI failure we gave up on, or after repeated crashes. The first kind has
  // already updated its finding, so these calls change nothing for it.
  await boss.work<GroupJob | AnalyzeJob>(QUEUES.deadLetter, { pollingIntervalSeconds: 1 }, async ([job]) => {
    if (!job) return
    const message = 'Processing stopped after repeated failures'
    if ('findingId' in job.data) await failFinding(job.data, message)
    else await failEvent(job.data, message)
  })
}
