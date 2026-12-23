export type AnalysisStatus = 'analyzing' | 'retrying' | 'ready' | 'failed'
export type Processing = 'analyzing' | 'updating' | 'retrying' | 'failed' | 'update_failed' | 'ready'

/** What to tell the manager. An older summary stays visible while a new one is being written. */
export function processingState(status: AnalysisStatus, analyzedVersion: number | null): Processing {
  const hasSummary = analyzedVersion !== null
  if (status === 'analyzing') return hasSummary ? 'updating' : 'analyzing'
  if (status === 'failed') return hasSummary ? 'update_failed' : 'failed'
  return status
}
