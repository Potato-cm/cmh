/** MoMA SSE framing and translation into the harness stream vocabulary. */
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { FinishReason, StreamChunk, TokenUsage, ToolCallId } from '@deepseek-ai/dsh-llm'

/** One decoded MoMA wire event. */
export interface MomaEvent {
  data: Record<string, unknown>
}

/**
 * Parse an OpenAI-compatible SSE body or a single JSON response.
 * @param text - complete response body.
 * @returns decoded events in wire order.
 */
export function parseMomaEvents(text: string): MomaEvent[] {
  const trimmed = text.trim()
  if (trimmed === '') return []
  if (trimmed.startsWith('{') || trimmed.startsWith('[')) {
    const value: unknown = JSON.parse(trimmed) as unknown
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new LlmError('MoMA response is not an object', 'MALFORMED_RESPONSE')
    }
    return [{ data: value as Record<string, unknown> }]
  }
  const events: MomaEvent[] = []
  for (const frame of trimmed.split(/\r?\n\r?\n/)) {
    const data = frame.split(/\r?\n/).filter(line => line.startsWith('data:')).map(line => line.slice(5).trim()).join('\n')
    if (data === '' || data === '[DONE]') continue
    const value: unknown = JSON.parse(data) as unknown
    if (value === null || typeof value !== 'object' || Array.isArray(value)) {
      throw new LlmError('MoMA SSE frame is not an object', 'MALFORMED_RESPONSE')
    }
    events.push({ data: value as Record<string, unknown> })
  }
  return events
}

/** Incrementally decodes SSE frames from transport chunks. */
export class MomaSseDecoder {
  private buffer = ''

  /**
   * Decode every complete frame currently buffered.
   * @param text - newly arrived response text.
   * @returns decoded wire events in arrival order.
   */
  push(text: string): MomaEvent[] {
    const events: MomaEvent[] = []
    this.buffer += text
    for (;;) {
      const match = /\r?\n\r?\n/.exec(this.buffer)
      if (match === null) return events
      const raw = this.buffer.slice(0, match.index + match[0].length)
      this.buffer = this.buffer.slice(match.index + match[0].length)
      events.push(...parseMomaEvents(raw))
    }
  }

  /**
   * Decode a trailing frame that lacked a final blank line.
   * @returns decoded wire events still buffered at the end of the stream.
   */
  flush(): MomaEvent[] {
    if (this.buffer.trim() === '') return []
    const raw = this.buffer
    this.buffer = ''
    return parseMomaEvents(raw)
  }
}

/**
 * Detect the in-band GLM5.2 507 event before any business output.
 * @param events - decoded wire events.
 * @param requested - the model id sent in the request.
 * @param effective - the resolved effective model id.
 * @returns whether this response should be retried.
 */
export function isMoma507(events: readonly MomaEvent[], requested: string, effective: string): boolean {
  const models = [requested, effective]
  return events.some(({ data }) => {
    const error = data.error
    if (error === null || typeof error !== 'object' || Array.isArray(error)) return false
    const code = (error as Record<string, unknown>).code
    const model = typeof data.model === 'string' ? data.model : undefined
    return code === 507 && model !== undefined && models.includes(model)
  })
}

/** Stateful translator shared by replay and live MoMA streams. */
export class MomaTranslator {
  private readonly rewriter = new ThinkRewriter()
  private readonly usage: TokenUsage = { inputTokens: 0, outputTokens: 0 }
  private readonly blocks = new Map<number, { kind: 'text' | 'reasoning'; text: string }>()
  private readonly tools = new Map<number, { id: ToolCallId; name: string; arguments: string }>()
  private toolCounter = 0
  private produced = false
  private finishReason: FinishReason | undefined
  private finished = false

  /** Whether any business chunk was translated so far. */
  get hasOutput(): boolean { return this.produced }

  /**
   * Translate one decoded wire event.
   * @param event - decoded MoMA event.
   * @returns harness chunks produced by this event.
   */
  push(event: MomaEvent): StreamChunk[] {
    const { data } = event
    if (this.finished) throw new LlmError('MoMA translator is already finished', 'MALFORMED_RESPONSE')
    if (data.error !== undefined) throw providerError(data.error)
    const chunks: StreamChunk[] = []
    const wireUsage = data.usage
    if (wireUsage !== null && wireUsage !== undefined && typeof wireUsage === 'object' && !Array.isArray(wireUsage)) {
      applyUsage(this.usage, wireUsage as Record<string, unknown>)
    }
    const choices = Array.isArray(data.choices) ? data.choices : []
    for (const choice of choices) {
      if (choice === null || typeof choice !== 'object' || Array.isArray(choice)) continue
      const item = choice as Record<string, unknown>
      const delta = item.delta !== undefined && typeof item.delta === 'object' && !Array.isArray(item.delta)
        ? item.delta as Record<string, unknown>
        : undefined
      if (delta !== undefined) {
        const reasoning = typeof delta.reasoning_content === 'string'
          ? delta.reasoning_content
          : typeof delta.reasoning === 'string' ? delta.reasoning : undefined
        if (reasoning !== undefined) {
          this.produced = true
          chunks.push(...emitText('reasoning', reasoning, this.blocks))
        }
        const content = typeof delta.content === 'string' ? delta.content : undefined
        if (content !== undefined) {
          for (const part of this.rewriter.push(content, 'text')) {
            this.produced = true
            chunks.push(...emitText(part.kind, part.text, this.blocks))
          }
        }
        if (Array.isArray(delta.tool_calls)) {
          for (const call of delta.tool_calls) {
            if (call === null || typeof call !== 'object' || Array.isArray(call)) continue
            const tool = call as Record<string, unknown>
            const wireIndex = typeof tool.index === 'number' ? tool.index : this.toolCounter++
            const index = 100 + wireIndex
            const args = readFunction(tool, 'arguments') ?? ''
            let state = this.tools.get(index)
            if (state === undefined) {
              const id = typeof tool.id === 'string' ? tool.id : ''
              state = { id: id as ToolCallId, name: readFunction(tool, 'name') ?? '', arguments: args }
              this.tools.set(index, state)
              chunks.push({ type: 'block-start', index, blockType: 'tool-call' })
            } else {
              if (typeof tool.id === 'string' && tool.id !== '') state.id = tool.id as ToolCallId
              const name = readFunction(tool, 'name')
              if (name !== undefined && name !== '') state.name = name
              if (args !== '') state.arguments += args
            }
            this.produced = true
            chunks.push({ type: 'tool-call-delta', index, id: state.id, name: state.name, argumentsDelta: args })
          }
        }
      }
      const reason = item.finish_reason
      if (typeof reason === 'string') this.finishReason = finishOf(reason)
    }
    return chunks
  }

  /**
   * Emit terminal blocks, usage, and finish after the last wire event.
   * @returns the remaining harness chunks in stream order.
   */
  finish(): StreamChunk[] {
    if (this.finished) return []
    this.finished = true
    const chunks: StreamChunk[] = []
    for (const part of this.rewriter.flush()) {
      this.produced = true
      chunks.push(...emitText(part.kind, part.text, this.blocks))
    }
    if (!this.produced) throw new LlmError('MoMA returned an empty stream', 'EMPTY_RESPONSE')
    for (const [index, state] of [...this.blocks.entries()].sort(([left], [right]) => left - right)) {
      chunks.push({ type: 'block-end', index, block: { type: state.kind, text: state.text } })
    }
    for (const [index, state] of [...this.tools.entries()].sort(([left], [right]) => left - right)) {
      chunks.push({ type: 'block-end', index, block: { type: 'tool-call', id: state.id, name: state.name, arguments: state.arguments } })
    }
    chunks.push({ type: 'usage', usage: this.usage })
    chunks.push({ type: 'finish', reason: this.finishReason ?? { kind: 'stop' } })
    return chunks
  }
}

/**
 * Translate decoded MoMA events into harness chunks.
 * @param events - decoded wire events after any bounded retry.
 * @returns harness chunks in request order, including the terminal chunk.
 */
export function* translateMoma(events: readonly MomaEvent[]): Generator<StreamChunk> {
  const translator = new MomaTranslator()
  for (const event of events) yield* translator.push(event)
  yield* translator.finish()
}

function* emitText(
  kind: 'text' | 'reasoning',
  text: string,
  blocks: Map<number, { kind: 'text' | 'reasoning'; text: string }>,
): Generator<StreamChunk> {
  if (text === '') return
  const index = kind === 'text' ? 0 : 1
  let state = blocks.get(index)
  if (state === undefined) {
    state = { kind, text: '' }
    blocks.set(index, state)
    yield { type: 'block-start', index, blockType: kind }
  }
  state.text += text
  yield kind === 'text'
    ? { type: 'text-delta', index, text }
    : { type: 'reasoning-delta', index, text }
}

class ThinkRewriter {
  private state: 'pre' | 'think' | 'post' = 'pre'
  private buffer = ''

  push(text: string, source: 'text' | 'reasoning'): Array<{ kind: 'text' | 'reasoning'; text: string }> {
    const parts: Array<{ kind: 'text' | 'reasoning'; text: string }> = []
    this.buffer += source === 'reasoning' ? `\u0001${text}` : text
    for (;;) {
      if (this.state === 'pre') {
        const at = this.buffer.indexOf('<think>')
        if (at < 0) {
          const hold = tail(this.buffer, '<think>'.length)
          parts.push(...this.emit('text', this.buffer.slice(0, this.buffer.length - hold)))
          this.buffer = this.buffer.slice(this.buffer.length - hold)
          return parts
        }
        parts.push(...this.emit('text', this.buffer.slice(0, at)))
        this.buffer = this.buffer.slice(at + '<think>'.length)
        this.state = 'think'
        continue
      }
      if (this.state === 'think') {
        const at = this.buffer.indexOf('</think>')
        if (at < 0) {
          const hold = tail(this.buffer, '</think>'.length)
          parts.push(...this.emit('reasoning', this.buffer.slice(0, this.buffer.length - hold)))
          this.buffer = this.buffer.slice(this.buffer.length - hold)
          return parts
        }
        parts.push(...this.emit('reasoning', this.buffer.slice(0, at)))
        this.buffer = this.buffer.slice(at + '</think>'.length)
        this.state = 'post'
        continue
      }
      parts.push(...this.emit('text', this.buffer))
      this.buffer = ''
      return parts
    }
  }

  flush(): Array<{ kind: 'text' | 'reasoning'; text: string }> {
    const parts = this.emit(this.state === 'think' ? 'reasoning' : 'text', this.buffer)
    this.buffer = ''
    this.state = 'post'
    return parts
  }

  private emit(kind: 'text' | 'reasoning', text: string): Array<{ kind: 'text' | 'reasoning'; text: string }> {
    const clean = text.replace(/\u0001/g, '')
    return clean === '' ? [] : [{ kind, text: clean }]
  }
}

function tail(value: string, length: number): number {
  for (let size = Math.min(length, value.length); size > 0; size--) {
    if ('<think>'.startsWith(value.slice(value.length - size)) || '</think>'.startsWith(value.slice(value.length - size))) return size
  }
  return 0
}

function readFunction(tool: Record<string, unknown>, field: string): string | undefined {
  const fn = tool.function
  if (fn === null || typeof fn !== 'object' || Array.isArray(fn)) return undefined
  const value = (fn as Record<string, unknown>)[field]
  return typeof value === 'string' ? value : undefined
}

function applyUsage(usage: TokenUsage, raw: Record<string, unknown>): void {
  const prompt = number(raw.prompt_tokens)
  const completion = number(raw.completion_tokens)
  const cached = number(raw.prompt_tokens_details, 'cached_tokens')
  if (prompt !== undefined) usage.inputTokens = Math.max(0, prompt - (cached ?? 0))
  if (completion !== undefined) usage.outputTokens = completion
  if (cached !== undefined) usage.cacheReadTokens = cached
  const total = number(raw.total_tokens)
  if (total !== undefined) usage.totalTokens = total
}

function number(value: unknown, field?: string): number | undefined {
  const source = field === undefined ? value : value !== null && typeof value === 'object' && !Array.isArray(value)
    ? (value as Record<string, unknown>)[field]
    : undefined
  return typeof source === 'number' && Number.isFinite(source) ? source : undefined
}

function finishOf(raw: string): FinishReason {
  switch (raw) {
    case 'stop': case 'end_turn': return { kind: 'stop' }
    case 'tool_calls': case 'tool_use': return { kind: 'tool-calls' }
    case 'length': case 'max_tokens': return { kind: 'max-tokens' }
    default: throw new LlmError(`MoMA returned unsupported finish reason ${raw}`, 'MALFORMED_RESPONSE')
  }
}

function providerError(raw: unknown): LlmError {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return new LlmError('MoMA returned an error frame', 'SERVER')
  }
  const error = raw as Record<string, unknown>
  const message = typeof error.message === 'string' ? error.message : 'MoMA returned an error frame'
  const code = typeof error.code === 'number' || typeof error.code === 'string' ? String(error.code) : 'SERVER'
  if (code === 'context_length_exceeded') return new LlmError(message, 'CONTEXT_WINDOW_EXCEEDED')
  if (code === '401' || code === '403') return new LlmError(message, 'AUTH')
  if (code === '429') return new LlmError(message, 'RATE_LIMIT')
  return new LlmError(message, 'SERVER')
}
