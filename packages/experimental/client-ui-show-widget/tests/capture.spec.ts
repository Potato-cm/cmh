import { afterEach, describe, expect, it, vi } from 'vitest'
import { createCaptureHandle } from '../src/client/capture.ts'

afterEach(() => vi.useRealTimers())

describe('capture handle', () => {
  it('runs prepare, capture, and result with the same request id', async () => {
    vi.useFakeTimers()
    const post = vi.fn<(type: string, data?: Record<string, unknown>) => void>()
    const handle = createCaptureHandle(post, 1000, () => false)
    const pending = handle.request()
    const prepare = post.mock.calls[0]
    expect(prepare?.[0]).toBe('widget:capture-prepare')
    const id = prepare?.[1]?.requestId
    expect(typeof id).toBe('string')
    expect(handle.handleMessage({ type: 'widget:capture-ready', requestId: id, height: 200 })).toBe(true)
    expect(post.mock.calls[1]?.[0]).toBe('widget:capture')
    expect(handle.handleMessage({
      type: 'widget:capture-result', requestId: id, dataUrl: 'data:image/png;base64,AAAA', width: 200, height: 100,
    })).toBe(true)
    await expect(pending).resolves.toMatchObject({ width: 200, height: 100 })
  })

  it('rejects wrong request ids and invalid results', async () => {
    vi.useFakeTimers()
    const post = vi.fn<(type: string, data?: Record<string, unknown>) => void>()
    const handle = createCaptureHandle(post, 1000, () => false)
    const pending = handle.request()
    const id = post.mock.calls[0]?.[1]?.requestId
    expect(handle.handleMessage({ type: 'widget:capture-ready', requestId: 'other', height: 200 })).toBe(false)
    expect(handle.handleMessage({ type: 'widget:capture-ready', requestId: id, height: Number.NaN })).toBe(true)
    await expect(pending).rejects.toThrow('capture height invalid')
  })

  it('times out when the iframe never responds', async () => {
    vi.useFakeTimers()
    const handle = createCaptureHandle(vi.fn(), 1000, () => false)
    const pending = handle.request()
    vi.advanceTimersByTime(1000)
    await expect(pending).rejects.toThrow('capture timed out')
  })
})
