/** Screenshot data returned by the sandbox. */
export interface CaptureResult {
  readonly dataUrl: string
  readonly width: number
  readonly height: number
}

/** Screenshot request and reply handle for one iframe. */
export interface CaptureHandle {
  request(): Promise<CaptureResult>
  handleMessage(data: Record<string, unknown>): boolean
  dispose(): void
}

interface PendingCapture {
  readonly resolve: (result: CaptureResult) => void
  readonly reject: (error: Error) => void
  readonly timer: ReturnType<typeof setTimeout>
  phase: 'prepare' | 'capture'
}

/** UUID source, optional because a non-secure context may not expose `randomUUID`. */
const cryptoApi: { randomUUID?: () => string } = globalThis.crypto

function requestId(): string {
  return cryptoApi.randomUUID?.() ?? `capture-${Date.now()}-${Math.random().toString(16).slice(2)}`
}

/**
 * Create the capture request handle for one sandboxed frame.
 * @param post - sends a message to the sandbox.
 * @param timeoutMs - timeout for each capture round trip.
 * @param disposed - reports whether the frame was disposed.
 * @returns the capture handle.
 */
export function createCaptureHandle(
  post: (type: string, data?: Record<string, unknown>) => void,
  timeoutMs: number,
  disposed: () => boolean,
): CaptureHandle {
  let pending: { id: string; value: PendingCapture } | null = null

  const settle = (error?: Error, result?: CaptureResult) => {
    if (pending === null) return
    const current = pending
    pending = null
    clearTimeout(current.value.timer)
    if (error !== undefined) current.value.reject(error)
    else if (result !== undefined) current.value.resolve(result)
  }

  return {
    request() {
      if (disposed()) return Promise.reject(new Error('widget disposed'))
      if (pending !== null) return Promise.reject(new Error('capture already in progress'))
      const id = requestId()
      return new Promise<CaptureResult>((resolve, reject) => {
        const timer = setTimeout(() => { settle(new Error('capture timed out')) }, timeoutMs)
        pending = { id, value: { resolve, reject, timer, phase: 'prepare' } }
        post('widget:capture-prepare', { requestId: id })
      })
    },
    handleMessage(data) {
      if (pending === null) return false
      if (data.requestId !== pending.id) return false
      if (data.type === 'widget:capture-ready') {
        if (pending.value.phase !== 'prepare') return true
        const height = typeof data.height === 'number' ? data.height : 0
        if (!Number.isFinite(height) || height <= 0) {
          settle(new Error('capture height invalid'))
          return true
        }
        pending.value.phase = 'capture'
        post('widget:capture', { requestId: pending.id, height })
        return true
      }
      if (data.type === 'widget:capture-result') {
        if (pending.value.phase !== 'capture') return true
        const dataUrl = typeof data.dataUrl === 'string' ? data.dataUrl : ''
        const width = typeof data.width === 'number' ? data.width : 0
        const height = typeof data.height === 'number' ? data.height : 0
        if (!dataUrl.startsWith('data:image/') || !Number.isFinite(width) || !Number.isFinite(height) || width <= 0 || height <= 0) {
          settle(new Error('capture result invalid'))
          return true
        }
        settle(undefined, { dataUrl, width, height })
        return true
      }
      if (data.type === 'widget:capture-progress') return true
      return false
    },
    dispose() {
      settle(new Error('widget disposed'))
    },
  }
}
