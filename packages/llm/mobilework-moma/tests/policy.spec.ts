import { describe, expect, it } from 'vitest'
import { MomaModelCatalog } from '../src/catalog.ts'
import type { MomaProviderProfile } from '../src/config.ts'
import { MomaPolicyClient } from '../src/policy.ts'

function profile(): MomaProviderProfile {
  return {
    baseURL: 'http://127.0.0.1:9070/llm/v1',
    catalog: { url: 'http://127.0.0.1:9070/catalog' },
    models: [{ id: 'auto', contextWindow: 1000, maxTokens: 100 }],
    auto: {
      targetModelId: 'glm-5.2',
      moduleName: 'm',
      configKey: 'k',
      fallbackCandidates: ['glm-5.2', 'deepseek-v4-flash', ''],
    },
  }
}

describe('MoMA policy and catalog', () => {
  it('uses normalized fallback candidates when no decryptor is installed', async () => {
    const client = new MomaPolicyClient(profile(), async () => 'token')
    await expect(client.autoCandidates()).resolves.toEqual(['glm-5.2', 'deepseek-v4-flash'])
  })

  it('resolves configured model metadata before a catalog refresh', () => {
    const catalog = new MomaModelCatalog(profile(), async () => 'token')
    expect(catalog.list()).toEqual([{ provider: 'moma', id: 'auto', name: 'auto', inputModalities: ['text'] }])
    expect(catalog.resolve('auto').context).toEqual({ contextWindow: 1000 })
  })
})
