import { useState } from 'react'
import { Button } from '@/components/ui/button'
import { Sheet, SheetContent, SheetDescription, SheetHeader, SheetTitle } from '@/components/ui/sheet'
import { Textarea } from '@/components/ui/textarea'
import { EVENT_LABELS, type EventType } from '@/core/events'
import type { AiFailure } from '@/server/simulator'
import type { FindingDetail } from '@/server/views'
import {
  complaint,
  eventFor,
  lateDelivery,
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

  const note = (line: string) => setLog((lines) => [line, ...lines].slice(0, 6))

  const send = async (event: unknown) => {
    setLast(event)
    const name = String((event as { type?: unknown } | null)?.type ?? 'event').replaceAll('_', ' ')
    try {
      const response = await fetch(`/restaurants/${restaurantId}/events`, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify(event),
      })
      note(`${response.status} ${name}: ${describe((await response.json()) as Reply)}`)
    } catch {
      note(`${name}: could not reach the server`)
    }
  }

  const sendAll = async (events: DemoEvent[]) => {
    for (const event of events) await send(event)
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
    <Button size="sm" variant="outline" onClick={onClick} disabled={disabled}>
      {label}
    </Button>
  )

  return (
    // Not modal, so the dashboard stays visible and usable while events come in.
    <Sheet open={open} onOpenChange={onOpenChange} modal={false}>
      <SheetContent
        side="bottom"
        className="left-auto max-h-[50vh] w-full max-w-4xl gap-0 overflow-y-auto rounded-tl-xl border-l pb-4"
        onInteractOutside={(event) => event.preventDefault()}
      >
        <SheetHeader>
          <SheetTitle>Simulator</SheetTitle>
          <SheetDescription>Sends events to the same endpoint a real integration would use.</SheetDescription>
        </SheetHeader>
        <div className="grid gap-6 px-4 md:grid-cols-2">
          <div className="space-y-2">
            {/* Always shows its first option, so the same sample can be picked twice for a new ID. */}
            <select
              aria-label="Sample event"
              className="w-full rounded-md border px-2 py-1 text-sm"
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
              className="h-44 font-mono text-xs md:text-xs"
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
            <div className="flex flex-wrap gap-2">
              {button('Late delivery', () => void send(lateDelivery()))}
              {button('Customer complaint', () => void send(complaint()))}
              {button('Prompt injection', () => void send(promptInjection()))}
              {button('Resend last event', () => void send(last), !last)}
              {button(
                'Add to selected finding',
                () => finding && void send(eventFor(finding)),
                finding?.state !== 'open',
              )}
              {button('Assignment sample', () => void sendAll(sampleEvents(false)))}
              {button('Sample, shuffled', () => void sendAll(sampleEvents(true)))}
            </div>
            <label className="flex items-center gap-2 text-sm">
              Make the AI fail
              <select
                className="rounded-md border px-2 py-1"
                value={aiFailure ?? ''}
                onChange={(event) => void changeAiFailure((event.target.value || null) as AiFailure | null)}
              >
                <option value="">Off</option>
                <option value="timeout">Timeout</option>
                <option value="malformed">Malformed output</option>
              </select>
            </label>
            <ul aria-live="polite" className="space-y-1 text-sm text-muted-foreground">
              {log.length ? log.map((line, index) => <li key={index}>{line}</li>) : <li>Responses appear here.</li>}
            </ul>
          </div>
        </div>
      </SheetContent>
    </Sheet>
  )
}
