import { expect, it } from 'vitest'
import { SAMPLES } from '@/components/simulator-events'
import { eventSchema, type EventType } from '@/core/events'

it.each(Object.keys(SAMPLES) as EventType[])('has a valid %s sample with a new ID each time', (type) => {
  const [first, second] = [SAMPLES[type](), SAMPLES[type]()]
  expect(eventSchema.parse(first).type).toBe(type)
  expect(first.event_id).not.toBe(second.event_id)
})
