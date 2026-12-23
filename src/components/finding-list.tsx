import { cn } from 'cn'
import { Tabs, TabsContent, TabsList, TabsTrigger } from '@/components/ui/tabs'
import { EVENT_LABELS } from '@/core/events'
import type { DashboardView, FindingSummary, IncomingEvent } from '@/server/views'
import { EventBadge, FindingBadges } from './badges'
import { formatTime, plural } from './format'

type Props = {
  dashboard: DashboardView
  timezone: string
  selectedId: string | null
  onSelect: (id: string) => void
}

export function FindingList({ dashboard, timezone, selectedId, onSelect }: Props) {
  const cards = (findings: FindingSummary[], empty: string) =>
    findings.length ? (
      <ul className="space-y-2">
        {findings.map((finding) => (
          <li key={finding.id}>
            <FindingCard
              finding={finding}
              timezone={timezone}
              selected={finding.id === selectedId}
              onSelect={() => onSelect(finding.id)}
            />
          </li>
        ))}
      </ul>
    ) : (
      <p className="py-8 text-center text-sm text-muted-foreground">{empty}</p>
    )

  return (
    <div className="space-y-4">
      {dashboard.incoming.length > 0 && <Incoming events={dashboard.incoming} />}
      <Tabs defaultValue="open">
        <TabsList>
          <TabsTrigger value="open">Open ({dashboard.open.length})</TabsTrigger>
          <TabsTrigger value="resolved">Resolved ({dashboard.resolved.length})</TabsTrigger>
        </TabsList>
        <TabsContent value="open">{cards(dashboard.open, 'Nothing needs attention right now.')}</TabsContent>
        <TabsContent value="resolved">{cards(dashboard.resolved, 'Nothing resolved yet.')}</TabsContent>
      </Tabs>
    </div>
  )
}

/** Events we have saved but not yet added to a finding. */
function Incoming({ events }: { events: IncomingEvent[] }) {
  return (
    <section aria-label="Just received" className="rounded-lg border border-dashed p-3">
      <h2 className="mb-2 text-xs font-medium text-muted-foreground">Just received</h2>
      <ul className="space-y-1.5">
        {events.map((event) => (
          <li key={event.id} className="flex items-center justify-between gap-2 text-sm">
            <span>
              {EVENT_LABELS[event.type]}
              {event.orderId && <span className="text-muted-foreground"> · {event.orderId}</span>}
            </span>
            <EventBadge status={event.status} />
          </li>
        ))}
      </ul>
    </section>
  )
}

type CardProps = { finding: FindingSummary; timezone: string; selected: boolean; onSelect: () => void }

function FindingCard({ finding, timezone, selected, onSelect }: CardProps) {
  return (
    <button
      type="button"
      onClick={onSelect}
      aria-pressed={selected}
      className={cn(
        'w-full space-y-2 rounded-lg border p-3 text-left hover:bg-accent',
        selected && 'border-foreground bg-accent',
      )}
    >
      <FindingBadges finding={finding} />
      <p className="font-medium">{finding.issue}</p>
      {finding.topAction && <p className="text-sm">Next: {finding.topAction}</p>}
      <p className="text-xs text-muted-foreground">
        Supported by {plural(finding.evidenceCount, 'event')} · Updated {formatTime(finding.updatedAt, timezone)}
      </p>
    </button>
  )
}
