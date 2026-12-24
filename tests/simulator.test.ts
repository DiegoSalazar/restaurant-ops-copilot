import { beforeAll, expect, it, vi } from 'vitest'
import { fakeProvider } from '@/ai/fake'
import type { AnalysisInput, Correction } from '@/ai/provider'
import { migrate } from '@/server/migrate'
import { crashNextAnalysis, withSimulatedFailures } from '@/server/simulator'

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

it('crashes one worker once, however many are analyzing', async () => {
  const kill = vi.spyOn(process, 'kill').mockReturnValue(true)
  const ai = withSimulatedFailures({ ...fakeProvider, writeAnalysis: async () => 'answer' })
  const analyze = () => ai.writeAnalysis({} as AnalysisInput, new AbortController().signal)
  await crashNextAnalysis()
  await Promise.all([analyze(), analyze(), analyze()])
  await analyze()
  expect(kill.mock.calls).toEqual([[process.pid, 'SIGKILL']])
  kill.mockRestore()
})
