import { beforeAll, expect, it } from 'vitest'
import { fakeProvider } from '@/ai/fake'
import type { AnalysisInput, Correction } from '@/ai/provider'
import { migrate } from '@/server/migrate'
import { withSimulatedFailures } from '@/server/simulator'

beforeAll(() => migrate())

it('passes the reasons for a rewrite on to the AI', async () => {
  const received: (Correction | undefined)[] = []
  const ai = withSimulatedFailures({
    ...fakeProvider,
    writeAnalysis: async (_input, _signal, correction) => received.push(correction),
  })
  const correction = { previous: {}, problems: ['"Multiple customers" was rejected'] }
  await ai.writeAnalysis({} as AnalysisInput, new AbortController().signal, correction)
  expect(received).toEqual([correction])
})
