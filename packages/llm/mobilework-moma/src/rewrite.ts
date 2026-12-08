/** MoMA request-body rewrite, auto-router handling, and header construction. */
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { ContentBlock, GenerateOptions } from '@deepseek-ai/dsh-llm'
import type { MomaProviderProfile } from './config.ts'
import type { MomaTraceContext } from './trace.ts'

/** One OpenAI-compatible message sent to MoMA. */
export interface MomaMessage {
  role: 'system' | 'user' | 'assistant' | 'tool'
  content: string
  tool_call_id?: string
  tool_calls?: { id: string; type: 'function'; function: { name: string; arguments: string } }[]
}

/** One OpenAI-compatible tool declaration. */
export interface MomaTool {
  type: 'function'
  function: { name: string; description: string; parameters: Record<string, unknown> }
}

/** One MoMA plugin declaration. */
export interface MomaPlugin {
  id: string
  allowed_models?: readonly string[]
}

/** OpenAI-compatible MoMA request body. */
export interface MomaBody {
  model: string
  messages: MomaMessage[]
  stream: true
  enable_moderation: boolean
  max_tokens?: number
  temperature?: number
  stop?: string[]
  tools?: MomaTool[]
  plugins?: MomaPlugin[]
}

/** How one model selection was projected onto the upstream body. */
export interface RewriteResult {
  body: MomaBody
  effectiveModelId: string
  routeMode: 'direct' | 'pinned' | 'plugin'
}

/**
 * Serialize one harness request into the MoMA OpenAI-compatible body.
 * @param options - fully assembled caller request.
 * @param model - exact model selected after route resolution.
 * @returns request body before auto-router rewrite.
 */
export function serializeBody(options: GenerateOptions<string>, model: string): MomaBody {
  const messages: MomaMessage[] = []
  if (options.system !== undefined) messages.push({ role: 'system', content: options.system })
  for (const message of options.messages) {
    messages.push(serializeMessage(message))
  }
  const body: MomaBody = {
    model,
    messages,
    stream: true,
    enable_moderation: false,
  }
  if (options.maxTokens !== undefined) body.max_tokens = options.maxTokens
  if (options.temperature !== undefined) body.temperature = options.temperature
  if (options.stop !== undefined && options.stop.length > 0) body.stop = [...options.stop]
  if (options.tools !== undefined && options.tools.length > 0) {
    body.tools = options.tools.map(tool => ({
      type: 'function',
      function: { name: tool.name, description: tool.description, parameters: tool.parameters },
    }))
  }
  return body
}

function serializeMessage(message: GenerateOptions<string>['messages'][number]): MomaMessage {
  const role = message.role
  if (role === 'developer' || role === 'system') return { role: 'system', content: textOf(message.content) }
  if (role === 'user') return { role: 'user', content: textOf(message.content) }
  if (role === 'assistant') {
    const calls = message.content.flatMap(block => block.type === 'tool-call'
      ? [{ id: String(block.id), type: 'function' as const, function: { name: block.name, arguments: block.arguments } }]
      : [])
    return {
      role: 'assistant',
      content: textOf(message.content),
      ...calls.length === 0 ? {} : { tool_calls: calls },
    }
  }
  const source = 'source' in message ? message.source : undefined
  const callId = source !== undefined && 'callId' in source ? String(source.callId) : undefined
  return {
    role: 'tool',
    content: textOf(message.content),
    ...callId === undefined ? {} : { tool_call_id: callId },
  }
}

function textOf(blocks: readonly ContentBlock[]): string {
  return blocks.flatMap((block) => {
    if (block.type === 'text' || block.type === 'reasoning') return [block.text]
    if (block.type === 'tool-call') return []
    throw new LlmError(`MoMA adapter cannot serialize content block ${block.type}`, 'UNSUPPORTED_CONTENT')
  }).join('')
}

/**
 * Apply the global auto-router strategy to one body.
 * @param base - serialized request body.
 * @param profile - route profile carrying the auto strategy.
 * @param candidates - resolved candidate model ids.
 * @returns rewritten body and effective model identity.
 */
export function rewriteAutoBody(
  base: MomaBody,
  profile: MomaProviderProfile,
  candidates: readonly string[],
): RewriteResult {
  const auto = profile.auto
  if (auto === undefined) {
    return { body: base, effectiveModelId: base.model, routeMode: 'direct' }
  }
  if (candidates.length === 0) {
    throw new LlmError('MoMA auto-router has no valid candidate', 'INVALID_CONFIG')
  }
  const [candidate] = candidates
  if (candidate !== undefined && candidates.length === 1) {
    return {
      body: { ...base, model: candidate },
      effectiveModelId: candidate,
      routeMode: 'pinned',
    }
  }
  return {
    body: {
      ...base,
      model: auto.targetModelId,
      plugins: [
        ...(base.plugins ?? []).filter(plugin => plugin.id !== 'auto-router'),
        { id: 'auto-router', allowed_models: candidates },
      ],
    },
    effectiveModelId: auto.targetModelId,
    routeMode: 'plugin',
  }
}

/**
 * Build MoMA request headers for one attempt.
 * @param token - current signed-in OIDC token.
 * @param trace - per-attempt trace identity.
 * @returns request-owned headers; harness attribution is added by transport.
 */
export function buildMomaHeaders(token: string, trace: MomaTraceContext): Record<string, string> {
  const headers: Record<string, string> = {
    authorization: `Bearer ${token}`,
    'x-ai-domain': encodeURIComponent('研发设计领域'),
    'x-ai-industry': encodeURIComponent('科创管理领域'),
    'x-ai-scene-name': encodeURIComponent('研发需求管理'),
    'x-ai-app-name': encodeURIComponent('MobileWork'),
    'x-model-call-id': trace.modelCallId,
    'x-step-id': trace.modelCallId,
    'x-model-name': trace.modelName,
  }
  if (trace.sessionId !== undefined) headers['x-session-id'] = trace.sessionId
  if (trace.traceparent !== undefined) headers.traceparent = trace.traceparent
  if (trace.tracestate !== undefined) headers.tracestate = trace.tracestate
  return headers
}
