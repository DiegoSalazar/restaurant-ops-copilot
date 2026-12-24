import type { Evidence } from './evidence'
import { isCustomerReport, type EventType } from './events'
import { PROBLEM_LABELS, type Problem } from './problems'

export type Priority = 'high' | 'medium' | 'low'

/** Assumptions to check with real operators, not measured thresholds. */
export const HIGH_DELAY_MINUTES = 40
export const MEDIUM_DELAY_MINUTES = 20
export const REPEATED_REPORTS = 2

export function reportsByProblem(evidence: Evidence[]): Map<Problem, number> {
  const counts = new Map<Problem, number>()
  for (const { event, problems } of evidence) {
    if (!isCustomerReport(event)) continue
    for (const problem of new Set(problems)) counts.set(problem, (counts.get(problem) ?? 0) + 1)
  }
  return counts
}

export function longestDelay(evidence: Evidence[]): number {
  return Math.max(0, ...evidence.map(({ event }) => (event.type === 'delivery_delay' ? event.delay_minutes : 0)))
}

/** Everything the priority depends on. Two totals add up, so a new event never means rereading the old ones. */
export type Totals = {
  reports: Partial<Record<Problem, number>>
  customerReports: number
  longestDelay: number
  storeClosed: boolean
  cancelled: boolean
  refunded: boolean
}

export function totalsOf(evidence: Evidence[]): Totals {
  const has = (type: EventType) => evidence.some(({ event }) => event.type === type)
  return {
    reports: Object.fromEntries(reportsByProblem(evidence)),
    customerReports: evidence.filter(({ event }) => isCustomerReport(event)).length,
    longestDelay: longestDelay(evidence),
    storeClosed: evidence.some(({ event }) => event.type === 'store_availability' && !event.available),
    cancelled: has('cancellation'),
    refunded: has('refund'),
  }
}

export function addTotals(a: Totals, b: Totals): Totals {
  const reports = { ...a.reports }
  for (const [problem, count] of Object.entries(b.reports) as [Problem, number][]) {
    reports[problem] = (reports[problem] ?? 0) + count
  }
  return {
    reports,
    customerReports: a.customerReports + b.customerReports,
    longestDelay: Math.max(a.longestDelay, b.longestDelay),
    storeClosed: a.storeClosed || b.storeClosed,
    cancelled: a.cancelled || b.cancelled,
    refunded: a.refunded || b.refunded,
  }
}

/** Rules, not AI: the same events always get the same priority, with a reason we can show. */
export function prioritize(totals: Totals): { priority: Priority; reason: string } {
  const delay = totals.longestDelay
  const reports = (Object.entries(totals.reports) as [Problem, number][]).sort(
    (a, b) => b[1] - a[1] || a[0].localeCompare(b[0]),
  )

  const high: string[] = []
  if (totals.storeClosed) high.push('store unavailable')
  for (const [problem, count] of reports) {
    if (count >= REPEATED_REPORTS) high.push(`${count} reports of ${PROBLEM_LABELS[problem]}`)
  }
  if (delay >= HIGH_DELAY_MINUTES) high.push(`delivery ${delay} minutes late`)
  if (high.length) return { priority: 'high', reason: high.join(', ') }

  const medium: string[] = []
  if (delay >= MEDIUM_DELAY_MINUTES) medium.push(`delivery ${delay} minutes late`)
  if (totals.customerReports) {
    medium.push(`${totals.customerReports} customer ${totals.customerReports === 1 ? 'report' : 'reports'}`)
  }
  if (totals.cancelled) medium.push('order cancelled')
  if (totals.refunded) medium.push('refund issued')
  if (medium.length) return { priority: 'medium', reason: medium.join(', ') }

  return { priority: 'low', reason: 'no high or medium rule matched' }
}
