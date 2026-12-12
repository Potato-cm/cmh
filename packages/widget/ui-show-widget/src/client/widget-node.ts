/** Chat Node presenting one `show_widget` result outside the Turn's process disclosure. */
import type { ChatNode } from '@deepseek-ai/dsh-client-ui-chat/client'
import type { ConversationNodeDefinition } from '@deepseek-ai/dsh-client-ui-conversation/client'
import { isAppendSurfaceEvent } from '@deepseek-ai/dsh-session/surface'
import type { SessionEvent } from '@deepseek-ai/dsh-session/types'
import { PartialArguments } from '@deepseek-ai/dsh-util-values'

/** Wire name of the Tool this Node presents. */
const WIDGET_TOOL = 'show_widget'

/** One widget as it renders in the Turn: a growing fragment while the call streams, then the result. */
export interface WidgetChatData {
  /** Call identity, used for the fallback title and DOM markers. */
  readonly callId: string
  /** Title the Tool recorded, or the call id while the call streams or recorded none. */
  readonly title: string
  /** Accepted HTML/SVG fragment, or as much of it as the call has written so far. */
  readonly code: string
  /** Loading messages the call recorded for its rendering placeholder. */
  readonly loadingMessages: readonly string[]
  /** Whether the call is still writing its arguments, so the frame shows the drawing take shape. */
  readonly streaming: boolean
}

declare module '@deepseek-ai/dsh-client-ui-chat/client' {
  interface ChatNodeDataMap {
    /** One inline widget: visual content, not a process row. */
    'show-widget': WidgetChatData
  }
}

interface WidgetState {
  readonly callId: string
  /** Seq of the call's first Match; the row keeps this anchor as the call settles. */
  readonly seq: number
  /** Tool name once any Match named the call; empty while an unnamed delta arrives first. */
  readonly name: string
  /** Streamed arguments, read through a partial view so a half-written fragment still renders. */
  readonly args: PartialArguments
  /** Arguments text the durable `tool/call` recorded. */
  readonly code: string
  readonly settled: WidgetChatData | undefined
  /** Whether the call already produced a result, so a failed call stops showing its fragment. */
  readonly finished: boolean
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
    streaming: false,
  }
}

/** Whether two payloads render identically, so the same Node object can be reused. */
function sameWidgetData(previous: WidgetChatData, data: WidgetChatData): boolean {
  return previous === data
    || (previous.callId === data.callId && previous.title === data.title
      && previous.code === data.code && previous.streaming === data.streaming)
}

/** Arguments view of a call that just started, holding the first streamed fragment. */
function startedArgs(delta: string): PartialArguments {
  const args = new PartialArguments()
  args.append(delta)
  return args
}

/** Append a streamed fragment and refresh the answers `buildViewNode` reads from it. */
function appendDelta(state: WidgetState, delta: string, name: string | undefined): WidgetState {
  if (state.args.isSealed) return state
  state.args.append(delta)
  // Answers are cached per read; refresh before the node reads the fragment again.
  state.args.refresh()
  const nextName = name ?? state.name
  return nextName === state.name ? state : { ...state, name: nextName }
}

/**
 * Project one `show_widget` call as Turn-level content. The Node stands at the `turn`
 * position, so a folded process disclosure never hides a rendered widget, while the call's
 * own row stays in the process it belongs to.
 */
export const widgetConversationDefinition: ConversationNodeDefinition<WidgetState> = {
  kind: 'show-widget',
  target: 'chat',
  match: (event) => {
    if (event.type === 'assistant/live-chunk') {
      // Only the first delta names the call, so every delta is a start candidate: the earliest
      // opens the Context and later ones fold as updates. A call that never names itself shows
      // no Node, because the name decides whether this fragment is a widget at all.
      const chunk = event.data.chunk
      return chunk.type === 'tool-call-delta' ? { id: String(chunk.id), role: 'start' } : null
    }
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
    if (match.event.type === 'assistant/live-chunk') {
      if (match.event.data.chunk.type !== 'tool-call-delta') throw new Error('show-widget requires tool-call-delta')
      const chunk = match.event.data.chunk
      return {
        callId: String(chunk.id),
        seq: match.event.seq,
        name: chunk.name ?? '',
        args: startedArgs(chunk.argumentsDelta),
        code: '',
        settled: undefined,
        finished: false,
      }
    }
    if (match.event.type !== 'tool/call') throw new Error('show-widget requires tool/call')
    return {
      callId: String(match.event.data.callId),
      seq: match.event.seq,
      name: match.event.data.name,
      args: PartialArguments.fromText(match.event.data.arguments),
      code: argumentsCode(match.event.data.arguments),
      settled: undefined,
      finished: false,
    }
  },
  update: (context, match) => {
    const state = context.state
    if (match.event.type === 'assistant/live-chunk') {
      if (match.event.data.chunk.type !== 'tool-call-delta') return state
      const chunk = match.event.data.chunk
      return appendDelta(state, chunk.argumentsDelta, chunk.name)
    }
    if (match.event.type === 'tool/call') {
      const code = argumentsCode(match.event.data.arguments)
      return {
        ...state,
        seq: state.seq,
        name: match.event.data.name,
        args: state.args.settle(match.event.data.arguments),
        code,
      }
    }
    if (match.event.type !== 'tool/result') return state
    return { ...state, settled: resultData(state, match.event), finished: true }
  },
  // A streamed fragment republishes on the frame cadence instead of once per token.
  publication: match => (match.event.type === 'assistant/live-chunk' ? 'animation-frame' : 'immediate'),
  buildViewNode: (context) => {
    const state = context.state
    if (state === undefined || state.name !== WIDGET_TOOL) return null
    const settled = state.settled
    // A failed call keeps its own process row and renders no widget.
    if (settled === undefined && state.finished) return null
    const code = settled?.code ?? (state.code !== '' ? state.code : state.args.text('code') ?? '')
    if (code === '') return null
    const data: WidgetChatData = settled ?? {
      callId: state.callId,
      title: state.callId,
      code,
      loadingMessages: [],
      streaming: true,
    }
    const location = context.start?.location ?? { kind: 'unresolved' }
    const current = context.current.get('chat') as ChatNode<'show-widget'> | null | undefined
    // A delta that did not reach the fragment keeps the published Node, so the frame is untouched.
    if (current !== null && current !== undefined && current.visibility === 'visible'
      && current.anchorSeq === state.seq && current.location === location
      && sameWidgetData(current.data, data)) {
      return current
    }
    return {
      key: context.key,
      id: context.id,
      kind: 'show-widget',
      target: 'chat',
      anchorSeq: state.seq,
      location,
      groupTree: 'turn',
      visibility: 'visible',
      data,
    }
  },
}
