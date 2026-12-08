import { describe, expect, it } from 'vitest'
import type { StreamChunk } from '@deepseek-ai/dsh-llm'
import { isMoma507, parseMomaEvents, translateMoma } from '../src/stream.ts'

function sse(lines: string[]): string {
  return `${lines.map(line => `data: ${line}`).join('\n\n')}\n\n`
}

function chunks(text: string): StreamChunk[] {
  return [...translateMoma(parseMomaEvents(text))]
}

describe('MoMA SSE translation', () => {
  it('rewrites inline think blocks into reasoning and text', () => {
    const text = sse([
      JSON.stringify({ choices: [{ delta: { content: '<think>hidden</think>answer' } }] }),
      JSON.stringify({ choices: [{ delta: {} }], finish_reason: 'stop', usage: { prompt_tokens: 3, completion_tokens: 2 } }),
    ])
    const result = chunks(text)
    expect(result.some(chunk => chunk.type === 'reasoning-delta' && chunk.text === 'hidden')).toBe(true)
    expect(result.some(chunk => chunk.type === 'text-delta' && chunk.text === 'answer')).toBe(true)
    expect(result.some(chunk => chunk.type === 'block-end' && chunk.block.type === 'text' && chunk.block.text === 'answer')).toBe(true)
    expect(result.some(chunk => chunk.type === 'block-end' && chunk.block.type === 'reasoning' && chunk.block.text === 'hidden')).toBe(true)
    expect(result.at(-2)).toMatchObject({ type: 'usage', usage: { inputTokens: 3, outputTokens: 2 } })
    expect(result.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('maps MoMA reasoning deltas to reasoning chunks', () => {
    const text = sse([
      JSON.stringify({ choices: [{ delta: { reasoning: 'hidden' } }] }),
      JSON.stringify({ choices: [{ delta: { content: 'answer' } }], finish_reason: 'stop' }),
    ])
    const result = chunks(text)
    expect(result.some(chunk => chunk.type === 'reasoning-delta' && chunk.text === 'hidden')).toBe(true)
    expect(result.some(chunk => chunk.type === 'text-delta' && chunk.text === 'answer')).toBe(true)
  })

  it('accumulates tool-call fragments with missing ids and names', () => {
    const text = sse([
      JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: 'c1', function: { name: 'read', arguments: null } }] } }] }),
      JSON.stringify({ choices: [{ delta: { tool_calls: [{ index: 0, id: null, function: { name: null, arguments: '{"a":1}' } }] } }] }),
      JSON.stringify({ choices: [{ delta: {}, finish_reason: 'tool_calls' }] }),
    ])
    const result = chunks(text)
    expect(result.filter(chunk => chunk.type === 'block-start' && chunk.blockType === 'tool-call')).toHaveLength(1)
    expect(result.filter(chunk => chunk.type === 'tool-call-delta')).toEqual([
      { type: 'tool-call-delta', index: 100, id: 'c1', name: 'read', argumentsDelta: '' },
      { type: 'tool-call-delta', index: 100, id: 'c1', name: 'read', argumentsDelta: '{"a":1}' },
    ])
    expect(result.at(-3)).toMatchObject({
      type: 'block-end',
      block: { type: 'tool-call', id: 'c1', name: 'read', arguments: '{"a":1}' },
    })
    expect(result.at(-1)).toEqual({ type: 'finish', reason: { kind: 'tool-calls' } })
  })

  it('ignores null usage frames', () => {
    const text = sse([
      JSON.stringify({ choices: [{ delta: { content: 'ok' } }], usage: null }),
      JSON.stringify({ choices: [{ delta: {} }], finish_reason: 'stop', usage: null }),
      JSON.stringify({ choices: [], usage: { prompt_tokens: 3, completion_tokens: 2 } }),
    ])
    const result = chunks(text)
    expect(result.at(-2)).toMatchObject({ type: 'usage', usage: { inputTokens: 3, outputTokens: 2 } })
    expect(result.at(-1)).toEqual({ type: 'finish', reason: { kind: 'stop' } })
  })

  it('keeps think tags split across frames', () => {
    const text = sse([
      JSON.stringify({ choices: [{ delta: { content: '<thi' } }] }),
      JSON.stringify({ choices: [{ delta: { content: 'nk>reason</thi' } }] }),
      JSON.stringify({ choices: [{ delta: { content: 'nk>done' } }] }),
      JSON.stringify({ choices: [{ delta: {} }], finish_reason: 'stop' }),
    ])
    const result = chunks(text)
    expect(result.some(chunk => chunk.type === 'reasoning-delta' && chunk.text === 'reason')).toBe(true)
    expect(result.some(chunk => chunk.type === 'text-delta' && chunk.text === 'done')).toBe(true)
  })

  it('detects the GLM5.2 507 frame before output', () => {
    const events = parseMomaEvents(sse([
      JSON.stringify({ model: 'glm-5.2', error: { code: 507, message: 'retry' } }),
    ]))
    expect(isMoma507(events, 'glm-5.2', 'glm-5.2')).toBe(true)
  })

  it('rejects an empty stream', () => {
    expect(() => chunks(sse([JSON.stringify({ choices: [{ delta: {} }], finish_reason: 'stop' })]))).toThrow(/empty stream/)
  })
})
