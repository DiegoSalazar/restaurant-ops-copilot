import { expect, it } from 'vitest'
import { complaint, conflictingEvents, eventFor, invalidEvent, SAMPLES } from '@/components/simulator-events'
import { burstEvent } from '@/core/burst'
import { eventSchema, type EventType } from '@/core/events'
import { keywordProblems } from '@/core/problems'
import type { FindingDetail } from '@/server/views'

it.each(Object.keys(SAMPLES) as EventType[])('has varied, valid %s samples with a new ID each time', (type) => {
  const samples = Array.from({ length: 16 }, () => eventSchema.parse(SAMPLES[type]()))
  expect(new Set(samples.map((sample) => sample.type))).toEqual(new Set([type]))
  expect(new Set(samples.map((sample) => sample.event_id)).size).toBe(16)
  const contents = samples.map((sample) => JSON.stringify({ ...sample, event_id: '', order_id: '', timestamp: '' }))
  expect(new Set(contents).size).toBeGreaterThanOrEqual(4)
})

it('has complaints that each name one problem the scripted AI knows, four different ones in a row', () => {
  const messages = Array.from({ length: 16 }, () => complaint().message as string)
  expect(new Set(messages).size).toBe(16)
  const problems = messages.map(keywordProblems)
  expect(problems.filter((found) => found.length !== 1)).toEqual([])
  for (let i = 0; i < 16; i += 4) expect(new Set(problems.slice(i, i + 4).flat()).size).toBe(4)
})

it('adds to a finding without bringing in a new problem', () => {
  const evidence = [{ id: 'e', type: 'delivery_delay', orderId: 'order_1', occurredAt: '2026-07-20T17:55:00Z' }]
  for (let i = 0; i < 4; i++) {
    const event = eventFor({ evidence } as FindingDetail)
    expect(eventSchema.parse(event)).toMatchObject({ order_id: 'order_1' })
    expect(keywordProblems(event.message as string)).toEqual([])
  }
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
