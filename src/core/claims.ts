import type { Evidence } from './evidence'
import { customerText } from './events'
import { buildFacts, plainIssue } from './facts'

/**
 * Checks what the AI wrote against the events it cites. This is code, so the same sentence always
 * gets the same answer.
 *
 * Known limits: it checks that a number is in the evidence, not that it's used for the right thing,
 * and it finds unknowns with word lists, so an unusual wording can get through. That's why a second
 * AI call reads whatever passes. See judge() in src/ai/index.ts.
 */
export type Claim = { text: string; event_ids: string[] }
export type Rejection = { text: string; reason: string }
export type Draft = { issue: string; summary: Claim[]; actions: Claim[] }

const UNKNOWNS = [
  {
    // No event says who a customer is, so a plural, "the same customer" and "a second customer" are all guesses.
    pattern:
      /\b(customers|guests|diners|patrons|(same|repeat|returning|regular|loyal|first|second|third|another|other|different|separate|new) (customer|guest|diner|person|visit))\b/i,
    reason: 'the events do not identify customers',
    quotable: false,
  },
  {
    pattern: /\b(doordash|uber ?eats|uber|grubhub|postmates|deliveroo|just ?eat|skip ?the ?dishes|instacart|caviar)\b/i,
    reason: 'the events do not name the delivery provider',
    quotable: true,
  },
  {
    pattern:
      /\b((morning|lunch|dinner|evening|night|closing|opening) (shift|rush|crew|team|service)|shifts?(?! (manager|lead))|morning|evening|tonight|overnight|(peak|busy|rush) (hours?|times?|periods?))\b/i,
    reason: 'the events do not say which shift or part of the day this was',
    quotable: true,
  },
]

export const checkDraft = (draft: Draft, evidence: Evidence[], timeZone: string) =>
  removeRejected(draft, evidence, (claim) => checkClaim(claim, evidence, timeZone))

/** A title has no citations of its own, so it's checked against everything. */
export const titleClaim = (draft: Draft, evidence: Evidence[]): Claim => ({
  text: draft.issue,
  event_ids: evidence.map((e) => e.event.event_id),
})

/** The title to use when the AI's own can't be. */
export const safeTitle = (evidence: Evidence[]) => plainIssue(buildFacts(evidence).problems.map((p) => p.problem))

/** Drops every claim there's a reason against, and keeps a record of it. */
export function removeRejected(draft: Draft, evidence: Evidence[], reasonsAgainst: (claim: Claim) => string[]) {
  const rejected: Rejection[] = []
  const passes = (claim: Claim) => {
    const reasons = reasonsAgainst(claim)
    if (reasons.length) rejected.push({ text: claim.text, reason: reasons.join('; ') })
    return !reasons.length
  }
  const checked: Draft = {
    issue: passes(titleClaim(draft, evidence)) ? draft.issue : safeTitle(evidence),
    summary: draft.summary.filter(passes),
    actions: draft.actions.filter(passes),
  }
  return { checked, rejected }
}

/** Returns the reasons to reject a claim. None means it passed. */
export function checkClaim(claim: Claim, evidence: Evidence[], timeZone: string): string[] {
  const cited = evidence.filter((e) => claim.event_ids.includes(e.event.event_id))
  if (new Set(claim.event_ids).size !== cited.length) return ['it cites an event that is not part of this finding']

  const reasons: string[] = []
  const source = JSON.stringify(cited.map((e) => e.event)).toLowerCase()
  for (const { pattern, reason, quotable } of UNKNOWNS) {
    const phrase = pattern.exec(claim.text)?.[0]
    if (phrase && !(quotable && source.includes(phrase.toLowerCase()))) reasons.push(`"${phrase}": ${reason}`)
  }

  const supported = supportedNumbers(cited)
  for (const number of numbersIn(withoutNames(claim.text, cited, timeZone))) {
    if (!supported.has(number)) reasons.push(`"${number}" is not in the events it cites`)
  }
  return reasons
}

/** Every number the cited events contain, and every count we can make from them. */
function supportedNumbers(cited: Evidence[]): Set<string> {
  const facts = buildFacts(cited)
  const numbers = [facts.eventCount, facts.orders.length, facts.customerReports]
  for (const problem of facts.problems) numbers.push(problem.eventIds.length, problem.customerReports)
  const texts: string[] = []
  for (const { event } of cited) {
    numbers.push(cited.filter((other) => other.event.type === event.type).length)
    if (event.type === 'delivery_delay') numbers.push(event.delay_minutes)
    if (event.type === 'refund' && event.amount !== undefined) numbers.push(event.amount)
    if (event.type === 'negative_review') numbers.push(event.rating, 5)
    if (event.type === 'missing_item' && event.items) {
      numbers.push(event.items.length)
      texts.push(...event.items)
    }
    texts.push(customerText(event) ?? '')
  }
  return new Set([...numbers.map(String), ...texts.flatMap(numbersIn)])
}

const NUMBER_WORDS = ['two', 'three', 'four', 'five', 'six', 'seven', 'eight', 'nine', 'ten', 'eleven', 'twelve']

/** Numbers in digits or words, in one format. "One" is left out because it's rarely a count. */
function numbersIn(text: string): string[] {
  const digits = text.match(/\d+(:\d+)?(,\d{3})*(\.\d+)?/g) ?? []
  const words = (text.toLowerCase().match(/[a-z]+/g) ?? []).map((word) => NUMBER_WORDS.indexOf(word))
  return [
    ...digits.map((n) => (n.includes(':') ? n : String(Number(n.replaceAll(',', ''))))),
    ...words.filter((index) => index >= 0).map((index) => String(index + 2)),
  ]
}

/** Removes IDs, times and dates of the cited events, whose digits aren't quantities. */
function withoutNames(text: string, cited: Evidence[], timeZone: string): string {
  const names = cited.flatMap(({ event }) => {
    const order = 'order_id' in event && event.order_id ? String(event.order_id) : undefined
    const at = new Date(event.timestamp)
    const format = (options: Intl.DateTimeFormatOptions) =>
      at.toLocaleString('en-US', { timeZone, ...options }).replace(/\s/g, ' ')
    return [
      event.event_id,
      ...(order ? [order, ...(order.match(/\d{3,}/g) ?? [])] : []),
      format({ hour: 'numeric', minute: '2-digit' }).replace(/ [AP]M$/, ''),
      format({ month: 'long', day: 'numeric', year: 'numeric' }),
      format({ month: 'long', day: 'numeric' }),
      format({ month: 'short', day: 'numeric' }),
    ]
  })
  // Longest first, so "July 20, 2026" goes before "July 20".
  return names
    .sort((a, b) => b.length - a.length)
    .reduce((rest, name) => rest.replace(new RegExp(`(?<!\\w)${escape(name)}(?!\\w)`, 'gi'), ' '), text)
}

const escape = (text: string) => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
