import type { Evidence } from './evidence'
import { isCustomerReport } from './events'
import { longestDelay, reportsByProblem } from './priority'
import { PROBLEM_LABELS, PROBLEMS, type Problem } from './problems'

export type Facts = {
  eventCount: number
  customerReports: number
  orders: string[]
  longestDelayMinutes: number
  problems: { problem: Problem; label: string; eventIds: string[]; customerReports: number }[]
}

/** What the evidence supports, worked out in code before any AI is involved. */
export function buildFacts(evidence: Evidence[]): Facts {
  const reports = reportsByProblem(evidence)
  return {
    eventCount: evidence.length,
    customerReports: evidence.filter(({ event }) => isCustomerReport(event)).length,
    orders: [...new Set(evidence.flatMap(({ event }) => ('order_id' in event && event.order_id ? [String(event.order_id)] : [])))],
    longestDelayMinutes: longestDelay(evidence),
    problems: PROBLEMS.map((problem) => ({
      problem,
      label: PROBLEM_LABELS[problem],
      eventIds: evidence.filter((e) => e.problems.includes(problem)).map((e) => e.event.event_id),
      customerReports: reports.get(problem) ?? 0,
    })).filter((p) => p.eventIds.length > 0),
  }
}

/** What a manager might assume but the events don't say. Shown on the page and given to the AI. */
export function buildUnknowns(evidence: Evidence[]): string[] {
  const { customerReports, problems } = buildFacts(evidence)
  const unknowns = ['Which shift was working. Events only carry a time.']
  if (problems.some((p) => p.problem === 'late_delivery')) {
    unknowns.unshift('Which delivery provider was involved, unless an event below names one.')
  }
  if (customerReports > 1) {
    unknowns.unshift(`Whether the ${customerReports} customer reports came from different people.`)
  } else if (customerReports === 1) {
    unknowns.unshift('Who the customer is, or whether they have reported problems before.')
  }
  return unknowns
}

const capitalize = (s: string) => s.charAt(0).toUpperCase() + s.slice(1)
const list = (items: string[]) => new Intl.ListFormat('en', { type: 'conjunction' }).format(items)

export function plainIssue(problems: Problem[]): string {
  return problems.length ? capitalize(list(problems.map((p) => PROBLEM_LABELS[p]))) : 'Unclassified report'
}

/** The summary a manager sees when there is no usable AI output. */
export function plainSummary(facts: Facts): string {
  const parts = facts.problems.map(({ label, customerReports, eventIds }) =>
    customerReports > 0
      ? `${customerReports} customer ${customerReports === 1 ? 'report' : 'reports'} of ${label}`
      : `${eventIds.length} ${eventIds.length === 1 ? 'event' : 'events'} for ${label}`,
  )
  if (facts.longestDelayMinutes > 0) parts.push(`longest delay ${facts.longestDelayMinutes} minutes`)
  if (!parts.length) parts.push(`${facts.eventCount} ${facts.eventCount === 1 ? 'event' : 'events'} to review`)
  return `${capitalize(parts.join(', '))}.`
}
