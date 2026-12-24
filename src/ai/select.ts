import { config } from '@/config'
import { createClaudeProvider } from './claude'
import { fakeProvider } from './fake'
import { createOpenAiCompatibleProvider } from './openai-compatible'
import type { AiProvider } from './provider'

/** AI_BASE_URL wins, because it's only ever set on purpose. With no settings at all, use the fake. */
export function selectProvider(): AiProvider {
  if (config.aiBaseUrl) {
    if (!config.aiModel) throw new Error('AI_BASE_URL also needs AI_MODEL')
    return createOpenAiCompatibleProvider({
      baseUrl: config.aiBaseUrl,
      model: config.aiModel,
      judgeModel: config.aiJudgeModel,
      apiKey: config.aiApiKey,
      requestOptions: config.aiRequestOptions,
    })
  }
  if (!config.anthropicApiKey) return fakeProvider
  return createClaudeProvider(config.anthropicApiKey, config.aiModel, undefined, config.aiJudgeModel)
}
