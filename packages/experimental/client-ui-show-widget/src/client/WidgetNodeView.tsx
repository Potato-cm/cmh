/** Turn-level rendering of one widget, in a sandboxed iframe the process disclosure never hides. */
import { memo, useEffect, useMemo, useRef, useState, useSyncExternalStore } from 'react'
import type { SyncedConfigRef } from '@deepseek-ai/dsh-client-config/types'
import type { ObservableSnapshot } from '@deepseek-ai/dsh-client-store'
import type { InjectFace, PropsLocale, PropsRuntime } from '@deepseek-ai/dsh-client-ui-slots/client'
import type { WidgetThemeState } from './apply.tsx'
import { attachWidgetBridge, type WidgetBridge } from './bridge-core.ts'
import { chartLibrary } from './chart.ts'
import { NS } from './locales.ts'
import { resolvePalette } from './palette.ts'
import { buildSandboxHtml, type SandboxPayload } from './sandbox.ts'

/** Frame height and capture deadline while the Host sends none; equal the Host schema defaults. */
const ABSENT_MAX_FRAME_HEIGHT = 1600
const ABSENT_CAPTURE_TIMEOUT_MS = 5000

/** Render limits and palette injected once per registration. */
export interface WidgetRenderLimits {
  readonly theme: ObservableSnapshot<WidgetThemeState>
  readonly maxFrameHeight: SyncedConfigRef<number | undefined>
  readonly captureTimeoutMs: SyncedConfigRef<number | undefined>
}

export type WidgetNodeViewProps =
  PropsRuntime<'conversation.chat.node', 'show-widget'>
  & PropsLocale<typeof NS>
  & InjectFace<WidgetRenderLimits>

/** Render one widget as inline content rather than a collapsible process row. */
export const WidgetNodeView = memo(function WidgetNodeView({
  node, t, theme, maxFrameHeight, captureTimeoutMs,
}: WidgetNodeViewProps) {
  const data = node.data
  const { scheme } = useSyncExternalStore(theme.subscribe, theme.getSnapshot)
  // Read the host tokens when the document is built instead of trusting a snapshot taken at boot:
  // the app settles its theme after plugins load, so an early read paints every sandbox in the
  // wrong scheme — dark rectangles with dark text on a light page.
  const palette = useMemo(() => resolvePalette(), [scheme])
  const iframeRef = useRef<HTMLIFrameElement>(null)
  const bridgeRef = useRef<WidgetBridge | null>(null)
  const [height, setHeight] = useState(120)
  const [error, setError] = useState<string | null>(null)
  const title = data.title === data.callId ? t('widget.fallbackTitle', { id: data.callId }) : data.title
  const maxHeight = maxFrameHeight.get() ?? ABSENT_MAX_FRAME_HEIGHT
  const captureDeadlineMs = captureTimeoutMs.get() ?? ABSENT_CAPTURE_TIMEOUT_MS
  // The document is mounted once: a streamed widget hands its growing fragment to the sandbox over
  // the bridge, because rebuilding the document per delta would reload the frame and restart it.
  const [mounted] = useState(() => ({
    code: data.code,
    title: data.title,
    streaming: data.streaming,
    chart: chartLibrary(),
  }))
  // Nothing the call settles into may change the document identity: the title the Tool records and
  // the streaming flag both flip at that moment, and a rebuild would drop the frame mid-turn — right
  // when the final fragment arrives.
  const payload = useMemo<SandboxPayload>(() => ({
    code: mounted.code,
    title: mounted.title,
    maxHeight,
    theme: scheme,
    palette,
    streaming: mounted.streaming,
    origin: mounted.chart.origin,
    chartUrl: mounted.chart.url,
    chartSource: mounted.chart.source,
  }), [mounted, maxHeight, scheme, palette])
  const srcDoc = useMemo(() => buildSandboxHtml(payload), [payload])

  // A rebuilt document measures from scratch, so the frame shrinks back before the first report.
  useEffect(() => { setHeight(120) }, [srcDoc])

  useEffect(() => {
    if (iframeRef.current === null) return
    const bridge = attachWidgetBridge(iframeRef.current, payload, {
      // The frame follows the reported height in both directions: narrowing the column shrinks the
      // drawing, and the frame must shrink with it instead of leaving the old height behind.
      onResize: (next) => { setHeight(next) },
      onError: setError,
      captureTimeoutMs: captureDeadlineMs,
    })
    bridgeRef.current = bridge
    bridge.handleLoad()
    return () => {
      bridgeRef.current = null
      bridge.dispose()
    }
  }, [payload, captureDeadlineMs])

  // Swap the fragment on every delta; the last one arrives with `streaming: false` and runs scripts,
  // which is also when the sandbox decides whether the fragment draws with a chart library.
  useEffect(() => {
    bridgeRef.current?.push(data.code, data.streaming)
  }, [data.code, data.streaming, srcDoc])

  // One bordered card holds the visual, and nothing else: no header, no title row. The title stays
  // the frame's accessible name, and only an error adds a row above the card.
  return (
    <div data-show-widget={data.callId}>
      {error === null ? null : <div style={{ fontSize: 12, padding: '4px 0', color: 'var(--dsw-alias-state-error-primary)' }}>{error}</div>}
      <div
        style={{
          border: '0.5px solid var(--dsw-alias-border-l2)',
          borderRadius: 'var(--dsw-radius-lg)',
          overflow: 'hidden',
        }}
      >
        <iframe
          ref={iframeRef}
          title={title}
          srcDoc={srcDoc}
          sandbox="allow-scripts"
          data-widget-height={height}
          onLoad={() => { bridgeRef.current?.handleLoad() }}
          style={{ display: 'block', width: '100%', height, border: 0, background: 'transparent' }}
        />
      </div>
    </div>
  )
})
