/** Chat Node presenting one settled `show_widget` result outside the Turn's process disclosure. */
import type {} from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/surface'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'

/** Wire name of the Tool this Node presents. */
const WIDGET_TOOL = 'show_widget'

/** One settled widget as it renders in the Turn. */
export interface WidgetChatData {
  /** Call identity, used for the fallback title and DOM markers. */
  readonly callId: string
  /** Title the Tool recorded, or the call id when it recorded none. */
  readonly title: string
  /** Accepted HTML/SVG fragment. */
  readonly code: string
  /** Loading messages the call recorded for its rendering placeholder. */
  readonly loadingMessages: readonly string[]
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** One settled inline widget: visual content, not a process row. */
    'show-widget': WidgetChatData
  }
}

interface WidgetState {
  readonly callId: string
  readonly seq: number
  readonly code: string
  readonly settled: WidgetChatData | undefined
}

function isRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value)
}

/** Fragment text of one recorded call's arguments; empty when the call is unreadable. */
function argumentsCode(raw: string): string {
  if (raw === '') return ''
  try {
    const value: unknown = JSON.parse(raw)
    return isRecord(value) && typeof value.code === 'string' ? value.code : ''
  } catch {
    return ''
  }
}

/** Loading messages of one result, ignoring entries that are not text. */
function loadingMessages(meta: Record<string, unknown>): readonly string[] {
  return Array.isArray(meta.loadingMessages)
    ? meta.loadingMessages.filter((item): item is string => typeof item === 'string')
    : []
}

/**
 * Presentation facts of one successful result, read from the meta the Tool recorded.
 * @param state - call state holding the fragment the result belongs to.
 * @param event - the call's `tool/result` event.
 * @returns the widget data, or undefined when the call failed or recorded no fragment.
 */
function resultData(state: WidgetState, event: SessionEvent<'tool/result'>): WidgetChatData | undefined {
  if (event.data.message.isError === true) return undefined
  if (state.code === '') return undefined
  const meta = isRecord(event.data.meta) ? event.data.meta : {}
  return {
    callId: state.callId,
    title: typeof meta.title === 'string' && meta.title !== '' ? meta.title : state.callId,
    code: state.code,
    loadingMessages: loadingMessages(meta),
  }
}

/**
 * Project one `show_widget` call and its result as Turn-level content. The Node
 * stands at the `turn` position, so a folded process disclosure never hides a
 * rendered widget, while the call's own row stays in the process it belongs to.
 */
export const widgetConversationDefinition: ConversationNodeDefinition<WidgetState> = {
  kind: 'show-widget',
  target: 'chat',
  match: (event) => {
    if (event.type === 'tool/call' && event.data.name === WIDGET_TOOL) {
      return { id: String(event.data.callId), role: 'start' }
    }
    // Native results omit the Tool name; retain update-only matches for history prepends.
    if (event.type === 'tool/result' && isAppendSurfaceEvent(event)) {
      return { id: String(event.data.message.source.callId), role: 'update' }
    }
    return null
  },
  start: (_context, match) => {
    if (match.event.type !== 'tool/call') throw new Error('show-widget requires tool/call')
    return {
      callId: String(match.event.data.callId),
      seq: match.event.seq,
      code: argumentsCode(match.event.data.arguments),
      settled: undefined,
    }
  },
  update: (context, match) => {
    if (match.event.type !== 'tool/result') return context.state
    const settled = resultData(context.state, match.event)
    return { ...context.state, seq: match.event.seq, settled }
  },
  buildViewNode: (context) => {
    const state = context.state
    const settled = state?.settled
    if (state === undefined || settled === undefined) {
      const current = context.current.get('chat')
      return current == null ? null : { ...current, visibility: 'hidden' }
    }
    return {
      key: context.key,
      id: context.id,
      kind: 'show-widget',
      target: 'chat',
      anchorSeq: state.seq,
      location: context.start?.location ?? { kind: 'unresolved' },
      groupTree: 'turn',
      visibility: 'visible',
      data: settled,
    }
  },
}
