import type { OpsEvent } from './events'

export const PROBLEMS = [
  'late_delivery',
  'missing_items',
  'wrong_items',
  'food_quality',
  'cancellation',
  'refund',
  'store_unavailable',
] as const
export type Problem = (typeof PROBLEMS)[number]

export const PROBLEM_LABELS: Record<Problem, string> = {
  late_delivery: 'late deliveries',
  missing_items: 'missing items',
  wrong_items: 'wrong items',
  food_quality: 'food quality',
  cancellation: 'cancellations',
  refund: 'refunds',
  store_unavailable: 'store unavailable',
}

/** Problems the event states outright. No text needs to be read for these. */
export function structuredProblems(event: OpsEvent): Problem[] {
  switch (event.type) {
    case 'delivery_delay':
      return ['late_delivery']
    case 'cancellation':
      return ['cancellation']
    case 'missing_item':
      return ['missing_items']
    case 'refund':
      return ['refund']
    case 'store_availability':
      return event.available ? [] : ['store_unavailable']
    default:
      return []
  }
}

const KEYWORDS: [Problem, RegExp][] = [
  ['late_delivery', /\b(late|delay(ed|s)?|took (forever|too long|hours)|still waiting|hours? to arrive)\b/i],
  ['missing_items', /\b(missing|forgot|forgotten|left out|not in the bag|incomplete)\b/i],
  ['wrong_items', /\b(wrong (order|item|items|food|dish)|not what (i|we) ordered|someone else'?s order)\b/i],
  ['food_quality', /\b(cold|soggy|stale|raw|undercooked|overcooked|burn(t|ed)|spilled|inedible)\b/i],
]

/** Fallback for when the AI can't read the text. Cruder, but it keeps grouping alive. */
export const keywordProblems = (text: string): Problem[] =>
  KEYWORDS.filter(([, pattern]) => pattern.test(text)).map(([problem]) => problem)
