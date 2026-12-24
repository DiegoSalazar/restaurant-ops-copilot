import { useState, type ReactNode } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { burstEvent, DEMO_RESTAURANTS, sendAtRate, SPIKE_PER_SECOND } from '@/core/burst'
import { EVENT_LABELS, type EventType } from '@/core/events'
import type { AiFailure } from '@/server/simulator'
import type { FindingDetail } from '@/server/views'
import {
  complaint,
  conflictingEvents,
  eventFor,
  invalidEvent,
  lateDelivery,
  newId,
  promptInjection,
  sampleEvents,
  SAMPLES,
  type DemoEvent,
} from './simulator-events'

type Props = {
  restaurantId: string
  finding: FindingDetail | null
  aiFailure: AiFailure | null
  open: boolean
  onOpenChange: (open: boolean) => void
  onAiFailureChange: () => void
}

type Reply = { status?: string; message?: string; errors?: { field: string; message: string }[] }

const BURST_SIZE = 1000

/** Docker restarts a crashed worker, but the hot reload mode waits for a file to change. */
const WORKER_RESTARTS = process.env.NODE_ENV !== 'development'

const post = (restaurantId: string, event: unknown) =>
  fetch(`/restaurants/${restaurantId}/events`, {
    method: 'POST',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(event),
  })

const ButtonGroup = ({ title, children }: { title: string; children: ReactNode }) => (
  <div className="space-y-1.5">
    <h3 className="text-xs font-bold uppercase">{title}</h3>
    <div className="flex flex-wrap gap-1.5">{children}</div>
  </div>
)

const toJson = (event: unknown) => JSON.stringify(event, null, 2)

const describe = (reply: Reply) => {
  if (reply.status === 'accepted') return 'Accepted'
  if (reply.status === 'duplicate') return 'Already received, no change'
  if (reply.errors) return `Rejected: ${reply.errors.map((e) => `${e.field} ${e.message}`).join('; ')}`
  return reply.message ?? 'Something went wrong'
}

export function Simulator({ restaurantId, finding, aiFailure, open, onOpenChange, onAiFailureChange }: Props) {
  const [last, setLast] = useState<unknown>(null)
  const [log, setLog] = useState<string[]>([])
  const [json, setJson] = useState('')
  const [bursting, setBursting] = useState(false)

  const note = (line: string) => setLog((lines) => [line, ...lines].slice(0, 6))

  const send = async (event: unknown) => {
    setLast(event)
    const name = String((event as { type?: unknown } | null)?.type ?? 'event').replaceAll('_', ' ')
    try {
      const response = await post(restaurantId, event)
      note(`${response.status} ${name}: ${describe((await response.json()) as Reply)}`)
    } catch {
      note(`${name}: could not reach the server`)
    }
  }

  const sendInTurn = async (events: DemoEvent[]) => {
    for (const event of events) await send(event)
  }
  const sendTogether = (events: DemoEvent[]) => Promise.all(events.map(send))

  const burst = async () => {
    setBursting(true)
    const run = newId('burst')
    let accepted = 0
    const seconds = await sendAtRate(BURST_SIZE, SPIKE_PER_SECOND, async (index) => {
      const restaurant = DEMO_RESTAURANTS[index % DEMO_RESTAURANTS.length]!
      const response = await post(restaurant, burstEvent(run, index)).catch(() => null)
      if (response?.status === 202) accepted++
    })
    note(`${accepted} of ${BURST_SIZE} events accepted in ${seconds.toFixed(1)} s`)
    setBursting(false)
  }

  const crashWorker = async () => {
    const response = await fetch('/simulator/crash', { method: 'POST' }).catch(() => null)
    if (!response?.ok) return note('Could not reach the server, so nothing was sent')
    const event = lateDelivery()
    await sendInTurn([event, event])
    note('The worker dies during this analysis. Within about 30 s it should finish, with the event counted once')
  }

  const sendJson = () => {
    try {
      void send(JSON.parse(json))
    } catch {
      note('That is not valid JSON, so nothing was sent')
    }
  }

  const changeAiFailure = async (failure: AiFailure | null) => {
    const response = await fetch('/simulator', {
      method: 'PUT',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ aiFailure: failure }),
    }).catch(() => null)
    if (!response?.ok) note('Could not change the AI setting')
    onAiFailureChange()
  }

  const button = (label: string, onClick: () => void, disabled = false) => (
    <Button size="xs" variant="outline" className="border-foreground bg-white" onClick={onClick} disabled={disabled}>
      {label}
    </Button>
  )

  return (
    // Not modal, so the dashboard stays visible and usable while events come in.
    <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
      <SheetContent
        side="bottom"
        className="simulator inset-x-auto right-4 bottom-4 max-h-[60vh] w-[calc(100vw-2rem)] max-w-4xl gap-0 border-2 border-foreground shadow-2xl shadow-black"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <SheetHeader className="mb-4 gap-0.5 border-b-2 border-foreground bg-secondary px-4 py-2 pr-12">
          <SheetTitle className="text-sm uppercase">Simulator (test tool)</SheetTitle>
          <SheetDescription className="text-xs">Sends events to the same endpoint a real integration would use.</SheetDescription>
        </SheetHeader>
        {/* Only this part scrolls, so the title and the close button stay in place. */}
        <div className="grid min-h-0 gap-6 overflow-y-auto px-4 pb-4 md:grid-cols-2">
          <div className="space-y-2">
            {/* Always shows its first option, so the same sample can be picked twice for a new ID. */}
            <select
              aria-label="Sample event"
              className="w-full border bg-white px-2 py-1 text-xs"
              value=""
              onChange={(event) => setJson(toJson(SAMPLES[event.target.value as EventType]()))}
            >
              <option value="" disabled>
                Load a sample event…
              </option>
              {Object.keys(SAMPLES).map((type) => (
                <option key={type} value={type}>
                  {EVENT_LABELS[type as EventType]}
                </option>
              ))}
            </select>
            <Textarea
              aria-label="Event JSON"
              className="h-44 bg-white text-xs md:text-xs"
              placeholder='{"event_id": "evt_1", "type": "refund", ...}'
              value={json}
              onChange={(event) => setJson(event.target.value)}
            />
            <div className="flex gap-2">
              {button('Send JSON', sendJson, !json.trim())}
              {button('Copy last event here', () => setJson(toJson(last)), !last)}
            </div>
          </div>
          <div className="space-y-3">
            <ButtonGroup title="Everyday events">
              {button('Late delivery', () => void send(lateDelivery()))}
              {button('Customer complaint', () => void send(complaint()))}
              {button(
                'Add to selected finding',
                () => finding && void send(eventFor(finding)),
                finding?.state !== 'open',
              )}
              {button('Assignment sample', () => void sendInTurn(sampleEvents(false)))}
            </ButtonGroup>
            <ButtonGroup title="Edge cases">
              {button('Sample, shuffled', () => void sendInTurn(sampleEvents(true)))}
              {button('Sample, all at once', () => void sendTogether(sampleEvents(false)))}
              {button('Same event 5 times', () => void sendTogether(Array(5).fill(lateDelivery())))}
              {button('Resend last event', () => void send(last), !last)}
              {button('Same ID, new content', () => void sendInTurn(conflictingEvents()))}
              {button('Invalid event', () => void send(invalidEvent()))}
              {button('Prompt injection', () => void send(promptInjection()))}
            </ButtonGroup>
            <ButtonGroup title="Nothing lost, nothing doubled">
              {button('Send an event twice, then crash the worker', () => void crashWorker(), !WORKER_RESTARTS)}
            </ButtonGroup>
            <ButtonGroup title="Traffic spike, for all three demo restaurants">
              {button(bursting ? 'Sending…' : '1,000 events', () => void burst(), bursting)}
            </ButtonGroup>
            <label className="flex items-center gap-2 text-xs font-bold uppercase">
              Simulate the AI
              <select
                className="border bg-white px-2 py-1"
                value={aiFailure ?? ''}
                onChange={(event) => void changeAiFailure((event.target.value || null) as AiFailure | null)}
              >
                <option value="">Off</option>
                <option value="timeout">Timeout</option>
                <option value="malformed">Malformed output</option>
                <option value="unsupported_claims">Unsupported claims</option>
              </select>
            </label>
            <ul aria-live="polite" className="space-y-1 border-t pt-2 text-xs text-muted-foreground">
              {log.length ? log.map((line, index) => <li key={index}>{line}</li>) : <li>Responses appear here.</li>}
            </ul>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
