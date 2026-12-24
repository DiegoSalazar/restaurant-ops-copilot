import { setTimeout as sleep } from 'node:timers/promises'
import { config } from '@/config'
import { plainIssue } from '@/core/facts'
import { keywordProblems, PROBLEM_LABELS, type Problem } from '@/core/problems'
import type { AiProvider, Analysis } from './provider'

const ADVICE: Record<Problem, string> = {
  late_delivery: 'Check with the delivery provider why the order ran late',
  missing_items: 'Check the packing station against the order tickets before bags are sealed',
  wrong_items: 'Compare the order label with the bag contents at handoff',
  food_quality: 'Check holding times and packaging for the affected dishes',
  cancellation: 'Find out why the order was cancelled and whether others are at risk',
  refund: 'Review the refunded order to see what went wrong',
  store_unavailable: 'Confirm whether the store should be open and turn ordering back on',
}

/** Scripted stand-in for the AI. Needs no key and gives the same output every time. */
export const fakeProvider: AiProvider = {
  name: 'fake',
  model: 'scripted',
  simulated: true,

  async readText(text, signal) {
    await sleep(config.fakeAiDelayMs / 4, undefined, { signal })
    return { problems: keywordProblems(text) }
  },

  async writeAnalysis({ facts, evidence, handledActions }, signal) {
    await sleep(config.fakeAiDelayMs, undefined, { signal })
    const everyEvent = evidence.map((e) => e.event.event_id)
    const cited = facts.problems.map(({ problem, eventIds }) => ({ problem, event_ids: eventIds }))
    const analysis: Analysis = {
      issue: plainIssue(facts.problems.map((p) => p.problem)),
      summary: cited.length
        ? cited.slice(0, 5).map(({ problem, event_ids }) => ({
            text: `${event_ids.length} ${event_ids.length === 1 ? 'event mentions' : 'events mention'} ${PROBLEM_LABELS[problem]}.`,
            event_ids,
          }))
        : [{ text: 'An event came in that needs a closer look.', event_ids: everyEvent }],
      actions: cited.length
        ? cited.slice(0, 4).map(({ problem, event_ids }) => ({ text: ADVICE[problem], event_ids }))
        : [{ text: 'Read the event and decide whether to follow up', event_ids: everyEvent }],
    }
    const open = analysis.actions.filter((a) => !handledActions.includes(a.text))
    return { ...analysis, actions: open.length ? open : analysis.actions }
  },

  /** Has no opinion, so only the code checks count. */
  async judgeClaims() {
    return { verdicts: [] }
  },
}
