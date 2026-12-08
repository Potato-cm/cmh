/** MoMA request trace identity and stream-end telemetry. */
import { randomUUID } from 'node:crypto'
import type { Context } from '@deepseek-ai/cordis'
import type { GenerateOptions } from '@deepseek-ai/dsh-llm'

/** Per-attempt transport identity attached to MoMA requests. */
export interface MomaTraceContext {
  sessionId?: string
  modelCallId: string
  modelName: string
  traceparent?: string
  tracestate?: string
}

/** Terminal state of one MoMA adapter attempt. */
export interface MomaStreamEnd {
  providerId: string
  host: string
  modelCallId: string
  reason: 'completed' | 'empty-stream' | 'upstream-error' | 'idle-timeout' | 'client-abort'
  bytes: number
  durationMs: number
  finishedAt: number
}

declare module '@deepseek-ai/cordis' {
  interface Events {
    /**
     * One MoMA adapter attempt reached a terminal state.
     * @mode emit
     * @param end - terminal state for one transport attempt.
     */
    'mobilework-moma/stream-end'(end: MomaStreamEnd): void
  }
}

/**
 * Build trace context for one adapter attempt.
 * @param options - caller options carrying session identity.
 * @param model - requested model id.
 * @returns fresh per-attempt trace values.
 */
export function createTraceContext(options: GenerateOptions<string>, model: string): MomaTraceContext {
  return {
    ...options.sessionId === undefined ? {} : { sessionId: String(options.sessionId) },
    modelCallId: `mcall_${randomUUID()}`,
    modelName: `moma/${model}`,
  }
}

/**
 * Emit one stream-end event and contain listener failures.
 * @param ctx - Host context owning the event.
 * @param end - terminal state to report.
 */
export function emitStreamEnd(ctx: Context, end: MomaStreamEnd): void {
  try {
    ctx.emit('mobilework-moma/stream-end', end)
  } catch (error) {
    ctx.logger.warn('mobilework-moma: stream-end listener failed')
    ctx.logger.warn(error)
  }
}
