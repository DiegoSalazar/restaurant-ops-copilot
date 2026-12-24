import { cn } from 'cn'
import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import {
  DropdownMenu,
  DropdownMenuContent,
  DropdownMenuItem,
  DropdownMenuTrigger,
} from '@/components/ui/dropdown-menu'
import { EVENT_LABELS } from '@/core/events'
import type { ActionView, AnalysisView, DismissReason, EvidenceView, FindingDetail } from '@/server/views'
import { FindingBadges } from './badges'
import { formatTime, plural } from './format'

/** Sends an operator action to a path under this finding. */
export type Act = (path: string, method: 'POST' | 'PATCH', body?: unknown) => Promise<void>

type Props = { finding: FindingDetail; timezone: string; act: Act }

export function FindingPanel({ finding, timezone, act }: Props) {
  const [highlighted, setHighlighted] = useState<string | null>(null)
  const open = finding.state === 'open'
  const failed = finding.processing === 'failed' || finding.processing === 'update_failed'

  const cite = (eventIds: string[]) => (
    <Citations eventIds={eventIds} evidence={finding.evidence} highlighted={highlighted} onCite={setHighlighted} />
  )

  return (
    <article className="space-y-6">
      <header className="space-y-2">
        <FindingBadges finding={finding} />
        <h2 className="text-xl font-semibold">{finding.issue}</h2>
        <p className="text-sm text-muted-foreground">
          Priority is {finding.priority}: {finding.priorityReason}. Supported by{' '}
          {plural(finding.evidenceCount, 'event')}.
          {finding.previousFindingId && ' This problem was resolved before and came back.'}
        </p>
        {open && (
          <div className="flex flex-wrap gap-2 pt-1">
            {failed && (
              <Button size="sm" onClick={() => act('retry', 'POST')}>
                Retry analysis
              </Button>
            )}
            {!finding.reviewed && (
              <Button
                size="sm"
                variant="outline"
                onClick={() => act('review', 'POST', { evidenceVersion: finding.evidenceVersion })}
              >
                Mark as reviewed
              </Button>
            )}
            <Button
              size="sm"
              variant="outline"
              // Resolving mid-analysis would strand the events still being processed.
              disabled={finding.processing !== 'ready' && !failed}
              onClick={() => act('resolve', 'POST')}
            >
              Resolve
            </Button>
          </div>
        )}
      </header>

      <Section title="Summary">
        <Summary finding={finding} cite={cite} />
      </Section>

      <NextSteps finding={finding} editable={open} cite={cite} act={act} />

      <Section title="What we can't confirm">
        <ul className="list-disc space-y-1 pl-5 text-sm">
          {finding.unknowns.map((unknown) => (
            <li key={unknown}>{unknown}</li>
          ))}
        </ul>
      </Section>

      <Section title="Evidence">
        <Timeline evidence={finding.evidence} timezone={timezone} highlighted={highlighted} />
      </Section>

      <HowThisWasMade finding={finding} timezone={timezone} />
    </article>
  )
}

const Section = ({ title, children }: { title: string; children: ReactNode }) => (
  <section className="space-y-2">
    <h3 className="font-medium">{title}</h3>
    {children}
  </section>
)

const Muted = ({ children }: { children: ReactNode }) => <p className="text-sm text-muted-foreground">{children}</p>

type NextStepsProps = { finding: FindingDetail; editable: boolean; cite: (eventIds: string[]) => ReactNode; act: Act }

/** The part the manager acts on, so it's the only colored block in the panel. */
function NextSteps({ finding, editable, cite, act }: NextStepsProps) {
  const todo = finding.actions.filter((action) => action.status === 'todo')
  const handled = finding.actions.filter((action) => action.status !== 'todo')
  const callToAct = editable && todo.length > 0

  return (
    <section className={cn('space-y-3 rounded-xl border p-4', callToAct && 'border-mint bg-mint/10')}>
      <div className="flex flex-wrap items-baseline justify-between gap-2">
        <h3 className="text-lg font-semibold">What to do next</h3>
        {callToAct && <span className="text-sm text-mint">{plural(todo.length, 'step')} to do</span>}
      </div>
      {!finding.actions.length && <Muted>{noActions(finding)}</Muted>}
      {editable && !todo.length && handled.length > 0 && (
        <p className="text-sm">Every step is handled. Resolve this finding when the problem is over.</p>
      )}
      {todo.length > 0 && (
        <ol className="space-y-2">
          {todo.map((action, index) => (
            <OpenAction
              key={action.id}
              action={action}
              first={index === 0}
              editable={editable}
              citations={cite(action.eventIds)}
              act={act}
            />
          ))}
        </ol>
      )}
      {handled.length > 0 && (
        <ul className="space-y-1.5">
          {handled.map((action) => (
            <HandledAction key={action.id} action={action} editable={editable} act={act} />
          ))}
        </ul>
      )}
    </section>
  )
}

function noActions(finding: FindingDetail) {
  if (finding.processing === 'failed') return 'No recommendations, because the analysis failed.'
  return finding.summary ? 'None of the AI’s recommendations passed our checks.' : 'No recommendations yet.'
}

type SummaryProps = { finding: FindingDetail; cite: (eventIds: string[]) => ReactNode }

function Summary({ finding, cite }: SummaryProps) {
  if (!finding.summary) {
    if (finding.processing !== 'failed') return <Muted>Writing a summary. The evidence is below.</Muted>
    return (
      <>
        <p>{finding.plainSummary}</p>
        <Muted>Counted from the events, because the AI analysis failed.</Muted>
      </>
    )
  }
  return (
    <>
      {finding.processing === 'update_failed' && (
        <p className="text-sm text-red-300">May be out of date. New evidence arrived, but the update failed.</p>
      )}
      {(finding.processing === 'updating' || finding.processing === 'retrying') && (
        <p className="text-sm text-blue-300">New evidence arrived. This is the previous summary.</p>
      )}
      {finding.evidenceCount > finding.summaryEventLimit && (
        <Muted>
          Written from the newest {finding.summaryEventLimit} of {finding.evidenceCount} events.
        </Muted>
      )}
      {finding.summary.length === 0 && (
        <>
          <p>{finding.plainSummary}</p>
          <Muted>Counted from the events, because none of the AI’s sentences passed our checks.</Muted>
        </>
      )}
      <p>
        {finding.summary.map((sentence, index) => (
          <span key={index}>
            {sentence.text} {cite(sentence.event_ids)}{' '}
          </span>
        ))}
      </p>
    </>
  )
}

type CitationsProps = {
  eventIds: string[]
  evidence: EvidenceView[]
  highlighted: string | null
  onCite: (eventId: string) => void
}

/** Numbered markers that match the numbers in the evidence timeline. */
function Citations({ eventIds, evidence, highlighted, onCite }: CitationsProps) {
  return evidence.map((event, index) =>
    eventIds.includes(event.id) ? (
      <button
        key={event.id}
        type="button"
        aria-label={`Show event ${index + 1}`}
        onClick={() => {
          onCite(event.id)
          document.getElementById(`evidence-${event.id}`)?.scrollIntoView({ behavior: 'smooth', block: 'nearest' })
        }}
        className={cn(
          'mr-0.5 rounded border px-1 text-xs text-blue-300 hover:bg-blue-950',
          event.id === highlighted && 'border-blue-500 bg-blue-900',
        )}
      >
        {index + 1}
      </button>
    ) : null,
  )
}

const DISMISS_REASONS: Record<DismissReason, string> = {
  not_accurate: 'Not accurate',
  not_useful: 'Not useful',
  already_handled: 'Already handled',
}

type ActionProps = { action: ActionView; editable: boolean; act: Act }
type ActionUpdate = { status: ActionView['status']; reason?: DismissReason }

const saveAction = (act: Act, action: ActionView, update: ActionUpdate) => act(`actions/${action.id}`, 'PATCH', update)

/** The AI lists the most urgent step first, so that one stands out. */
function OpenAction({
  action,
  first,
  editable,
  citations,
  act,
}: ActionProps & { first: boolean; citations: ReactNode }) {
  const emphasized = first && editable
  return (
    <li
      className={cn(
        'flex flex-wrap items-center justify-between gap-3 rounded-lg border bg-background p-3',
        emphasized && 'border-mint',
      )}
    >
      <div className="min-w-48 flex-1">
        {emphasized && <p className="text-xs font-semibold text-mint">Start here</p>}
        <p className={emphasized ? 'text-base font-medium' : 'text-sm'}>
          {action.text} {citations}
        </p>
      </div>
      {editable && (
        <div className="flex gap-1.5">
          <Button
            size="sm"
            variant={first ? 'default' : 'outline'}
            className={cn(first && 'bg-mint text-ink hover:bg-mint/85')}
            onClick={() => saveAction(act, action, { status: 'done' })}
          >
            Done
          </Button>
          <DropdownMenu>
            <DropdownMenuTrigger asChild>
              <Button size="sm" variant="ghost">
                Dismiss
              </Button>
            </DropdownMenuTrigger>
            <DropdownMenuContent align="end">
              {(Object.keys(DISMISS_REASONS) as DismissReason[]).map((reason) => (
                <DropdownMenuItem
                  key={reason}
                  onSelect={() => saveAction(act, action, { status: 'dismissed', reason })}
                >
                  {DISMISS_REASONS[reason]}
                </DropdownMenuItem>
              ))}
            </DropdownMenuContent>
          </DropdownMenu>
        </div>
      )}
    </li>
  )
}

function HandledAction({ action, editable, act }: ActionProps) {
  const reason = action.dismissReason ? DISMISS_REASONS[action.dismissReason].toLowerCase() : ''
  return (
    <li className="flex flex-wrap items-center justify-between gap-2 px-3 text-sm">
      <span className="text-muted-foreground line-through">{action.text}</span>
      <span className="flex items-center gap-2">
        <span>{action.status === 'done' ? 'Done' : `Dismissed: ${reason}`}</span>
        {editable && (
          <Button size="xs" variant="ghost" onClick={() => saveAction(act, action, { status: 'todo' })}>
            Undo
          </Button>
        )}
      </span>
    </li>
  )
}

type TimelineProps = { evidence: EvidenceView[]; timezone: string; highlighted: string | null }

function Timeline({ evidence, timezone, highlighted }: TimelineProps) {
  return (
    <>
      <Muted>Times are local to the restaurant ({timezone}).</Muted>
      <ol className="space-y-2">
        {evidence.map((event, index) => (
          <li
            key={event.id}
            id={`evidence-${event.id}`}
            className={cn('rounded-lg border p-3 text-sm', event.id === highlighted && 'border-blue-500 bg-blue-950')}
          >
            <p>
              <span className="mr-2 text-xs text-muted-foreground">{index + 1}</span>
              <span className="font-medium">{EVENT_LABELS[event.type]}</span>
              {event.detail && `, ${event.detail}`}
            </p>
            {event.customerText && <blockquote className="mt-1 border-l-2 pl-2">“{event.customerText}”</blockquote>}
            <p className="mt-1 text-xs text-muted-foreground">
              {formatTime(event.occurredAt, timezone)} · {event.orderId ?? 'No order given'}
            </p>
          </li>
        ))}
      </ol>
    </>
  )
}

function HowThisWasMade({ finding, timezone }: { finding: FindingDetail; timezone: string }) {
  const { analysis, failure, lastError } = finding
  return (
    <details className="rounded-lg border p-3 text-sm">
      <summary className="cursor-pointer font-medium">How this was made</summary>
      <div className="mt-3 space-y-4">
        <Muted>
          Code grouped the events, set the priority and checked every sentence against the events it cites.
        </Muted>
        {analysis && <AnalysisRecord title="Current summary" analysis={analysis} timezone={timezone} />}
        {failure && <AnalysisRecord title="Last failed analysis" analysis={failure} timezone={timezone} />}
        {!analysis && !failure && <Muted>No analysis has finished yet.</Muted>}
        {lastError && <p>Last error: {lastError}</p>}
      </div>
    </details>
  )
}

/** Says what really checked the summary. The scripted AI has no opinion on claims, so it doesn't count as a check. */
function SecondCheck({ analysis }: { analysis: AnalysisView }) {
  if (analysis.provider === 'fake') return <p>Only code checked this summary. The second AI check needs a real AI.</p>
  if (!analysis.judged) {
    return <p className="text-amber-300">The second AI check didn’t run for this summary, so only code checked it.</p>
  }
  return <p>A second AI call also checked what code can’t, such as what a number stands for.</p>
}

type RecordProps = { title: string; analysis: AnalysisView; timezone: string }

function AnalysisRecord({ title, analysis, timezone }: RecordProps) {
  return (
    <div className="space-y-1">
      <p className="font-medium">{title}</p>
      <p>
        {analysis.provider === 'fake' ? 'Simulated AI' : analysis.provider} ({analysis.model}),{' '}
        {plural(analysis.attempts, 'attempt')}, {formatTime(analysis.createdAt, timezone)}
      </p>
      {analysis.error && <p className="text-red-300">{analysis.error}</p>}
      {!analysis.error && <SecondCheck analysis={analysis} />}
      {analysis.rejected.map((claim, index) => (
        <p key={index}>
          Rejected: “{claim.text}” Reason: {claim.reason}.
        </p>
      ))}
      {analysis.rawOutput !== null && (
        <pre className="max-h-64 overflow-auto rounded bg-muted p-2 text-xs whitespace-pre-wrap">
          {JSON.stringify(analysis.rawOutput, null, 2)}
        </pre>
      )}
    </div>
  )
}
