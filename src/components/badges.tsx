import { CircleCheckIcon, LoaderCircleIcon, RotateCwIcon, TriangleAlertIcon } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import type { Priority } from '@/core/priority'
import type { FindingSummary } from '@/server/views'

/** Solid badges are about the problem. Outlined badges are about our own processing. */
const PRIORITY: Record<Priority, { label: string; color: string }> = {
  high: { label: 'High', color: 'bg-red-600 text-white' },
  medium: { label: 'Medium', color: 'bg-amber-400 text-amber-950' },
  low: { label: 'Low', color: 'bg-gray-500 text-white' },
}

export const PriorityBadge = ({ priority }: { priority: Priority }) => (
  <Badge className={PRIORITY[priority].color}>{PRIORITY[priority].label}</Badge>
)

const BLUE = 'border-blue-500 text-blue-700'
const AMBER = 'border-amber-500 text-amber-800'
const RED = 'border-red-500 text-red-700'

export function ProcessingBadge({ finding }: { finding: FindingSummary }) {
  switch (finding.processing) {
    case 'analyzing':
    case 'updating':
      return (
        <Badge variant="outline" className={BLUE}>
          <LoaderCircleIcon className="animate-spin" />
          {finding.processing === 'analyzing' ? 'Analyzing' : 'Updating'}
        </Badge>
      )
    case 'retrying':
      return (
        <Badge variant="outline" className={AMBER}>
          <RotateCwIcon />
          Retrying, attempt {finding.attempt} of {finding.maxAttempts}
        </Badge>
      )
    case 'failed':
    case 'update_failed':
      return (
        <Badge variant="outline" className={RED}>
          <TriangleAlertIcon />
          {finding.processing === 'failed' ? 'Analysis failed' : 'Update failed'}
        </Badge>
      )
    case 'ready':
      return null
  }
}

export function FindingBadges({ finding }: { finding: FindingSummary }) {
  return (
    <div className="flex flex-wrap items-center gap-1.5">
      <PriorityBadge priority={finding.priority} />
      {finding.state === 'resolved' ? (
        <Badge className="bg-green-700 text-white">
          <CircleCheckIcon />
          Resolved
        </Badge>
      ) : (
        <>
          <ProcessingBadge finding={finding} />
          <Badge variant="secondary">{finding.reviewed ? 'Reviewed' : 'New'}</Badge>
        </>
      )}
      {finding.simulated && (
        <Badge variant="outline" className="border-dashed text-muted-foreground">
          Simulated
        </Badge>
      )}
    </div>
  )
}

const EVENT_STATUS = {
  accepted: { label: 'Received', color: BLUE },
  processing: { label: 'Reading', color: BLUE },
  ready: { label: 'Ready', color: BLUE },
  failed: { label: 'Failed', color: RED },
}

export const EventBadge = ({ status }: { status: keyof typeof EVENT_STATUS }) => (
  <Badge variant="outline" className={EVENT_STATUS[status].color}>
    {status === 'failed' ? <TriangleAlertIcon /> : <LoaderCircleIcon className="animate-spin" />}
    {EVENT_STATUS[status].label}
  </Badge>
)
