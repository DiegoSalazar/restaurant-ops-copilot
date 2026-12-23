import type { Evidence } from './evidence'
import { isCustomerReport } from './events'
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

/** Rules, not AI: the same events always get the same priority, with a reason we can show. */
export function prioritize(evidence: Evidence[]): { priority: Priority; reason: string } {
  const delay = longestDelay(evidence)
  const reports = [...reportsByProblem(evidence)].sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
  const has = (type: OpsEventType) => evidence.some(({ event }) => event.type === type)

  const high: string[] = []
  if (evidence.some(({ event }) => event.type === 'store_availability' && !event.available)) {
    high.push('store unavailable')
  }
  for (const [problem, count] of reports) {
    if (count >= REPEATED_REPORTS) high.push(`${count} reports of ${PROBLEM_LABELS[problem]}`)
  }
  if (delay >= HIGH_DELAY_MINUTES) high.push(`delivery ${delay} minutes late`)
  if (high.length) return { priority: 'high', reason: high.join(', ') }

  const medium: string[] = []
  if (delay >= MEDIUM_DELAY_MINUTES) medium.push(`delivery ${delay} minutes late`)
  if (evidence.some(({ event }) => isCustomerReport(event))) medium.push('1 customer report')
  if (has('cancellation')) medium.push('order cancelled')
  if (has('refund')) medium.push('refund issued')
  if (medium.length) return { priority: 'medium', reason: medium.join(', ') }

  return { priority: 'low', reason: 'no high or medium rule matched' }
}

type OpsEventType = Evidence['event']['type']
