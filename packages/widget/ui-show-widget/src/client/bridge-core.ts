import { createCaptureHandle, type CaptureResult } from './capture.ts'
import { forwardWheel, safeWidgetLink } from './interaction.ts'
import type { SandboxPayload } from './sandbox.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Callbacks and timeout used by one widget iframe bridge. */
export interface WidgetBridgeOptions {
  onResize(height: number): void
  onError(message: string): void
  onReady?(): void
  captureTimeoutMs: number
}

/** Message bridge owned by one widget iframe. */
export interface WidgetBridge {
  handleLoad(): void
  /** Replace the fragment; a streamed prefix arrives without running its scripts. */
  push(code: string, streaming: boolean): void
  capture(): Promise<CaptureResult>
  dispose(): void
}

/**
 * Attach the message bridge to one sandboxed frame.
 * @param iframe - target sandboxed frame.
 * @param payload - replayable widget data.
 * @param options - callbacks and timeout for resize, errors, and capture.
 * @returns the attached bridge, disposable with the frame.
 */
export function attachWidgetBridge(
  iframe: HTMLIFrameElement,
  payload: SandboxPayload,
  options: WidgetBridgeOptions,
): WidgetBridge {
  let disposed = false
  let ready = false
  let content: { code: string; streaming: boolean } = { code: payload.code, streaming: payload.streaming }
  let sent: string | undefined

  const post = (type: string, data: Record<string, unknown> = {}) => {
    iframe.contentWindow?.postMessage({ type, ...data }, '*')
  }
  const capture = createCaptureHandle(post, options.captureTimeoutMs, () => disposed)
  // Each delta republishes the fragment; identical content must not reach the sandbox again, or it
  // would re-render the document for nothing.
  const settle = (next: { code: string; streaming: boolean }) => {
    content = next
    const stamp = `${next.streaming ? 'stream' : 'final'}:${next.code}`
    if (stamp === sent) return
    sent = stamp
    post(next.streaming ? 'widget:update' : 'widget:finalize', { code: next.code })
  }
  const sendContent = () => {
    post('widget:host-ready', { maxHeight: payload.maxHeight })
    post('widget:theme', { theme: payload.theme })
    // A document that just loaded never received the previous posts, whatever they carried.
    sent = undefined
    settle(content)
  }

  const onMessage = (event: MessageEvent) => {
    if (disposed || !isRecord(event.data)) return
    // A sandboxed document without `allow-same-origin` may expose no stable contentWindow
    // to compare against, so a known source is enforced only when the frame reports one.
    const source = iframe.contentWindow
    if (source !== null && event.source !== source) return
    const data = event.data
    if (capture.handleMessage(data)) return
    const type = data.type
    if (type === 'widget:ready') {
      if (!ready) {
        ready = true
        options.onReady?.()
        sendContent()
      }
      return
    }
    if (type === 'widget:link') {
      const href = typeof data.href === 'string' ? safeWidgetLink(data.href) : null
      if (href !== null) window.open(href, '_blank', 'noopener,noreferrer')
      return
    }
    if (type === 'widget:wheel') {
      const deltaY = typeof data.deltaY === 'number' ? data.deltaY : 0
      forwardWheel(iframe, deltaY)
      return
    }
    if (type === 'widget:resize') {
      const height = typeof data.height === 'number' ? data.height : 0
      if (Number.isFinite(height) && height > 0) options.onResize(Math.min(Math.ceil(height), payload.maxHeight))
      return
    }
    if (type === 'widget:error') {
      options.onError(typeof data.message === 'string' ? data.message : 'widget runtime error')
    }
  }

  window.addEventListener('message', onMessage)
  return {
    handleLoad() {
      if (disposed) return
      post('widget:host-ready', { maxHeight: payload.maxHeight })
    },
    push(code, streaming) {
      if (disposed) return
      content = { code, streaming }
      // Before the handshake the document has no listener yet; `sendContent` delivers this state.
      if (ready) settle(content)
    },

    capture() {
      return capture.request()
    },
    dispose() {
      disposed = true
      capture.dispose()
      window.removeEventListener('message', onMessage)
    },
  }
}
