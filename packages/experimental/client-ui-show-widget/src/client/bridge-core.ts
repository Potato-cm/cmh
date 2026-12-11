import { createCaptureHandle, type CaptureResult } from './capture.ts'
import { forwardWheel, safeWidgetLink } from './interaction.ts'
import type { SandboxPayload } from './sandbox.ts'

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

export interface WidgetBridgeOptions {
  onResize(height: number): void
  onError(message: string): void
  onReady?(): void
  captureTimeoutMs: number
}

export interface WidgetBridge {
  handleLoad(): void
  capture(): Promise<CaptureResult>
  dispose(): void
}

export function attachWidgetBridge(
  iframe: HTMLIFrameElement,
  payload: SandboxPayload,
  options: WidgetBridgeOptions,
): WidgetBridge {
  let disposed = false
  let ready = false

  const post = (type: string, data: Record<string, unknown> = {}) => {
    iframe.contentWindow?.postMessage({ type, ...data }, '*')
  }
  const capture = createCaptureHandle(post, options.captureTimeoutMs, () => disposed)
  const sendContent = () => {
    post('widget:host-ready', { maxHeight: payload.maxHeight })
    post('widget:update', { code: payload.code, phase: 'update' })
    post('widget:finalize', { code: payload.code, phase: 'finalize' })
    post('widget:theme', { theme: payload.theme })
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
      if (!disposed) post('widget:host-ready', { maxHeight: payload.maxHeight })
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
