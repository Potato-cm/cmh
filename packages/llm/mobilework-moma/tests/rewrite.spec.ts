import { describe, expect, it } from 'vitest'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { MomaProviderProfile } from '../src/config.ts'
import { buildMomaHeaders, rewriteAutoBody, serializeBody } from '../src/rewrite.ts'
import { createTraceContext } from '../src/trace.ts'

function profile(overrides: Partial<MomaProviderProfile> = {}): MomaProviderProfile {
  return {
    baseURL: 'http://127.0.0.1:9070/llm/v1',
    catalog: { url: 'http://127.0.0.1:9070/catalog' },
    models: [],
    ...overrides,
  }
}

const options = {
  provider: 'moma',
  model: 'auto',
  messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
} as GenerateOptions<string>

describe('MoMA body rewrite', () => {
  it('serializes OpenAI-compatible messages and the moderation flag', () => {
    const body = serializeBody(options, 'auto')
    expect(body.model).toBe('auto')
    expect(body.stream).toBe(true)
    expect(body.enable_moderation).toBe(false)
    expect(body.messages).toEqual([{ role: 'user', content: 'hello' }])
  })

  it('serializes assistant tool calls and tool results from history', () => {
    const withTools = {
      ...options,
      messages: [
        ...options.messages,
        {
          role: 'assistant',
          content: [
            { type: 'tool-call', id: 'call-1', name: 'read', arguments: '{"path":"a"}' },
          ],
        },
        {
          role: 'tool',
          content: [{ type: 'text', text: 'done' }],
          source: { kind: 'tool', callId: 'call-1' },
          toolCallId: 'call-1',
        },
      ],
    } as GenerateOptions<string>
    const body = serializeBody(withTools, 'dsv4.1-flash-vip')
    expect(body.messages[1]).toEqual({
      role: 'assistant',
      content: '',
      tool_calls: [{ id: 'call-1', type: 'function', function: { name: 'read', arguments: '{"path":"a"}' } }],
    })
    expect(body.messages[2]).toEqual({ role: 'tool', content: 'done', tool_call_id: 'call-1' })
  })

  it('pins one auto candidate', () => {
    const result = rewriteAutoBody(serializeBody(options, 'auto'), profile({
      auto: {
        targetModelId: 'glm-5.2',
        moduleName: 'm',
        configKey: 'k',
        fallbackCandidates: [],
      },
    }), ['glm-5.2'])
    expect(result.routeMode).toBe('pinned')
    expect(result.body.model).toBe('glm-5.2')
    expect(result.body.plugins).toBeUndefined()
  })

  it('injects one auto-router plugin for multiple candidates', () => {
    const result = rewriteAutoBody(serializeBody(options, 'auto'), profile({
      auto: {
        targetModelId: 'glm-5.2',
        moduleName: 'm',
        configKey: 'k',
        fallbackCandidates: [],
      },
    }), ['glm-5.2', 'deepseek-v4-flash'])
    expect(result.routeMode).toBe('plugin')
    expect(result.body.model).toBe('glm-5.2')
    expect(result.body.plugins).toEqual([{ id: 'auto-router', allowed_models: ['glm-5.2', 'deepseek-v4-flash'] }])
  })

  it('builds MoMA business and trace headers', () => {
    const trace = createTraceContext(options, 'auto')
    const headers = buildMomaHeaders('token', trace)
    expect(headers.authorization).toBe('Bearer token')
    expect(headers['x-ai-domain']).toBe(encodeURIComponent('研发设计领域'))
    expect(headers['x-model-name']).toBe('moma/auto')
    expect(headers['x-model-call-id']).toBe(trace.modelCallId)
  })
})
