import { expect, it } from 'vitest'
import { conflictingEvents, invalidEvent, SAMPLES } from '@/components/simulator-events'
import { burstEvent } from '@/core/burst'
import { eventSchema, type EventType } from '@/core/events'

it.each(Object.keys(SAMPLES) as EventType[])('has a valid %s sample with a new ID each time', (type) => {
  const [first, second] = [SAMPLES[type](), SAMPLES[type]()]
  expect(eventSchema.parse(first).type).toBe(type)
  expect(first.event_id).not.toBe(second.event_id)
})

it('sends only valid, distinct events in a burst', () => {
  const events = Array.from({ length: 20 }, (_, index) => eventSchema.parse(burstEvent('run', index)))
  expect(new Set(events.map((event) => event.event_id)).size).toBe(20)
})

it('has edge cases that are what their buttons say', () => {
  const [first, second] = conflictingEvents().map((event) => eventSchema.parse(event))
  expect(second!.event_id).toBe(first!.event_id)
  expect(second).not.toEqual(first)
  expect(eventSchema.safeParse(invalidEvent()).success).toBe(false)
})
