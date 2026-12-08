import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http'
import type { AddressInfo } from 'node:net'
import { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions, StreamChunk } from '@deepseek-ai/dsh-llm'
import { afterEach, describe, expect, it } from 'vitest'
import { MomaAdapter } from '../src/adapter.ts'
import { MomaModelCatalog } from '../src/catalog.ts'
import type { MomaProviderProfile } from '../src/config.ts'
import { MomaPolicyClient } from '../src/policy.ts'
import type { MomaStreamEnd } from '../src/trace.ts'

interface CapturedRequest {
  url: string | undefined
  host: string | undefined
  authorization: string | undefined
  xAiDomain: string | undefined
  modelName: string | undefined
  body: Record<string, unknown>
}

const servers: Server[] = []
const contexts: Context[] = []
const token = async (): Promise<string> => 'test-token'

function profile(port: number, overrides: Partial<MomaProviderProfile> = {}): MomaProviderProfile {
  return {
    baseURL: `http://127.0.0.1:${port}/llm/v1`,
    host: 'moma.test',
    catalog: { url: `http://127.0.0.1:${port}/catalog` },
    models: [{ id: 'auto' }, { id: 'glm-5.2', contextWindow: 1000 }],
    auto: {
      targetModelId: 'glm-5.2',
      moduleName: 'm',
      configKey: 'k',
      fallbackCandidates: ['glm-5.2', 'deepseek-v4-flash'],
    },
    moma507: { maxRetries: 1, intervalMs: 1, budgetMs: 1000 },
    ...overrides,
  }
}

function options(): GenerateOptions<string> {
  return {
    provider: 'moma',
    model: 'auto',
    messages: [{ role: 'user', content: [{ type: 'text', text: 'hello' }] }],
  }
}

async function listen(
  handler: (req: IncomingMessage, res: ServerResponse, body: string) => void,
): Promise<{ port: number; requests: CapturedRequest[] }> {
  const requests: CapturedRequest[] = []
  const server = createServer((req, res) => {
    let raw = ''
    req.setEncoding('utf8')
    req.on('data', (chunk: string) => { raw += chunk })
    req.on('end', () => {
      requests.push({
        url: req.url,
        host: req.headers.host,
        authorization: req.headers.authorization,
        xAiDomain: req.headers['x-ai-domain'] as string | undefined,
        modelName: req.headers['x-model-name'] as string | undefined,
        body: JSON.parse(raw) as Record<string, unknown>,
      })
      handler(req, res, raw)
    })
  })
  servers.push(server)
  await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
  return { port: (server.address() as AddressInfo).port, requests }
}

function respond(res: ServerResponse, body: string, contentType = 'application/json'): void {
  res.writeHead(200, { 'content-type': contentType })
  res.end(body)
}

function sse(lines: string[]): string {
  return `${lines.map(line => `data: ${line}`).join('\n\n')}\n\n`
}

function fixture(_port: number, config: MomaProviderProfile): { adapter: MomaAdapter; catalog: MomaModelCatalog; ends: MomaStreamEnd[] } {
  const ends: MomaStreamEnd[] = []
  const ctx = new Context()
  contexts.push(ctx)
  ctx.on('mobilework-moma/stream-end', (end: MomaStreamEnd) => { ends.push(end) })
  const catalog = new MomaModelCatalog(config, token)
  const policy = new MomaPolicyClient(config, token)
  return { adapter: new MomaAdapter({ ctx, profile: config, resolveToken: token, catalog, policy }), catalog, ends }
}

afterEach(async () => {
  await Promise.all([
    ...servers.splice(0).map(server => new Promise<void>((resolve) => {
      server.close(() => { resolve() })
    })),
    ...contexts.splice(0).map(ctx => ctx.fiber.dispose()),
  ])
})

describe('MoMA adapter end-to-end', () => {
  it('sends MoMA headers, applies auto-router, and emits ordered chunks', async () => {
    const payload = sse([
      JSON.stringify({ choices: [{ delta: { content: '<think>reason</think>ok' } }] }),
      JSON.stringify({ choices: [{ delta: {} }], finish_reason: 'stop', usage: {
        prompt_tokens: 4, completion_tokens: 2, prompt_tokens_details: { cached_tokens: 1 },
      } }),
    ])
    const { port, requests } = await listen((_req, res, _raw) => {
      respond(res, payload, 'application/json')
    })
    const config = profile(port)
    const { adapter, ends } = fixture(port, config)

    const chunks: StreamChunk[] = []
    for await (const chunk of adapter.stream(options())) chunks.push(chunk)

    expect(requests).toHaveLength(1)
    expect(requests[0]?.host).toBe('moma.test')
    expect(requests[0]?.authorization).toBe('Bearer test-token')
    expect(requests[0]?.xAiDomain).toBe(encodeURIComponent('研发设计领域'))
    expect(requests[0]?.modelName).toBe('moma/auto')
    expect(requests[0]?.body.model).toBe('glm-5.2')
    expect(requests[0]?.body.plugins).toEqual([{ id: 'auto-router', allowed_models: ['glm-5.2', 'deepseek-v4-flash'] }])
    expect(chunks.some(chunk => chunk.type === 'reasoning-delta' && chunk.text === 'reason')).toBe(true)
    expect(chunks.some(chunk => chunk.type === 'text-delta' && chunk.text === 'ok')).toBe(true)
    expect(chunks.at(-2)).toMatchObject({ type: 'usage', usage: { inputTokens: 3, cacheReadTokens: 1, outputTokens: 2 } })
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
    expect(ends).toEqual([expect.objectContaining({ reason: 'completed', providerId: 'moma' })])
  })

  it('sends a direct model without applying the auto-router', async () => {
    const payload = sse([
      JSON.stringify({ choices: [{ delta: { content: 'ok' } }] }),
      JSON.stringify({ choices: [{ delta: {} }], finish_reason: 'stop' }),
    ])
    const { port, requests } = await listen((_req, res, _raw) => {
      respond(res, payload, 'application/json')
    })
    const config = profile(port, {
      auto: { targetModelId: 'glm-5.2', moduleName: 'm', configKey: 'k', fallbackCandidates: [] },
    })
    const { adapter } = fixture(port, config)

    const chunks: StreamChunk[] = []
    for await (const chunk of adapter.stream({ ...options(), model: 'glm-5.2' })) chunks.push(chunk)

    expect(requests).toHaveLength(1)
    expect(requests[0]?.url).toBe('/llm/v1/chat/completions')
    expect(requests[0]?.body.model).toBe('glm-5.2')
    expect(requests[0]?.body.plugins).toBeUndefined()
    expect(requests[0]?.modelName).toBe('moma/glm-5.2')
    expect(chunks.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('keeps the configured /llm/v1 path when the catalog endpoint is a bare origin', async () => {
    const { port } = await listen((req, res) => {
      if (req.url === '/catalog') {
        respond(res, JSON.stringify({
          code: 0,
          data: [{ modelName: 'glm-5.2', status: 1, upstreamUrl: `http://127.0.0.1:${port}/` }],
        }))
        return
      }
      respond(res, '')
    })
    const config = profile(port)
    const { catalog } = fixture(port, config)
    await catalog.refresh()
    expect(catalog.chatUrl('glm-5.2').toString()).toBe(`http://127.0.0.1:${port}/llm/v1`)
  })

  it('delivers text deltas before the upstream response completes', async () => {
    let release!: () => void
    const gate = new Promise<void>((resolve) => { release = resolve })
    const server = createServer((req, res) => {
      req.setEncoding('utf8')
      req.on('data', () => {})
      req.on('end', () => {
        res.writeHead(200, { 'content-type': 'text/event-stream' })
        res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: 'first' } }] })}\n\n`)
        void gate.then(() => {
          res.write(`data: ${JSON.stringify({ choices: [{ delta: { content: ' second' } }], finish_reason: 'stop' })}\n\n`)
          res.end()
        })
      })
    })
    servers.push(server)
    await new Promise<void>((resolve) => { server.listen(0, '127.0.0.1', resolve) })
    const port = (server.address() as AddressInfo).port
    const config = profile(port, { models: [{ id: 'glm-5.2' }], auto: undefined })
    const { adapter } = fixture(port, config)
    const stream = adapter.stream({ ...options(), model: 'glm-5.2' })

    let first: string | undefined
    while (first === undefined) {
      const next = await stream.next()
      if (next.done === true) throw new Error('stream ended before the first text delta')
      if (next.value.type === 'text-delta') first = next.value.text
    }
    expect(first).toBe('first')
    release()

    const rest: StreamChunk[] = []
    for await (const chunk of stream) rest.push(chunk)
    expect(rest.some(chunk => chunk.type === 'text-delta' && chunk.text === ' second')).toBe(true)
    expect(rest.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('retries an in-band 507 before any business output', async () => {
    let count = 0
    const { port, requests } = await listen((_req, res, _raw) => {
      count++
      const payload = count === 1
        ? sse([JSON.stringify({ model: 'glm-5.2', error: { code: 507, message: 'retry' } })])
        : sse([
          JSON.stringify({ choices: [{ delta: { content: 'ok' } }] }),
          JSON.stringify({ choices: [{ delta: {} }], finish_reason: 'stop' }),
        ])
      respond(res, payload)
    })
    const config = profile(port, {
      auto: {
        targetModelId: 'glm-5.2',
        moduleName: 'm',
        configKey: 'k',
        fallbackCandidates: ['glm-5.2'],
      },
    })
    const { adapter, ends } = fixture(port, config)

    const chunks: StreamChunk[] = []
    for await (const chunk of adapter.stream(options())) chunks.push(chunk)

    expect(requests).toHaveLength(2)
    expect(requests[0]?.body.model).toBe('glm-5.2')
    expect(requests[1]?.body.model).toBe('glm-5.2')
    expect(chunks.some(chunk => chunk.type === 'text-delta' && chunk.text === 'ok')).toBe(true)
    expect(ends).toEqual([expect.objectContaining({ reason: 'completed' })])
  })
})
