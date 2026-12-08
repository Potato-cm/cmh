/** MoMA-only LlmAdapter implementation. */
import type { Context } from '@deepseek-ai/cordis'
import { LlmAdapter, LlmError } from '@deepseek-ai/dsh-llm'
import type {
  GenerateOptions, LlmModelInfo, LlmProviderInfo, LlmResolvedModelInfo, StreamChunk,
} from '@deepseek-ai/dsh-llm'
import type { MomaProviderProfile } from './config.ts'
import type { MomaModelCatalog, ResolveToken } from './catalog.ts'
import type { MomaPolicyClient, DecryptConfig } from './policy.ts'
import { buildMomaHeaders, rewriteAutoBody, serializeBody } from './rewrite.ts'
import { isMoma507, MomaSseDecoder, MomaTranslator } from './stream.ts'
import { streamMoma } from './transport.ts'
import { createTraceContext, emitStreamEnd } from './trace.ts'

/** Dependencies owned by the adapter plugin. */
export interface MomaAdapterOptions {
  ctx: Context
  profile: MomaProviderProfile
  resolveToken: ResolveToken
  catalog: MomaModelCatalog
  policy: MomaPolicyClient
  decrypt?: DecryptConfig
}

/** One MoMA provider route; all auto logic stays inside this class. */
export class MomaAdapter extends LlmAdapter {
  private readonly ctx: Context
  private readonly profile: MomaProviderProfile
  private readonly resolveToken: ResolveToken
  private readonly catalog: MomaModelCatalog
  private readonly policy: MomaPolicyClient

  /** @param options - Host dependencies for this route. */
  constructor(options: MomaAdapterOptions) {
    super()
    this.ctx = options.ctx
    this.profile = options.profile
    this.resolveToken = options.resolveToken
    this.catalog = options.catalog
    this.policy = options.policy
  }

  /**
   * Display metadata for the single MoMA route.
   * @param provider - registered route.
   * @returns provider display metadata.
   */
  override providerInfo(provider: string): LlmProviderInfo {
    return { id: provider, name: this.profile.displayName ?? 'MoMA' }
  }

  /**
   * List models merged from configuration and `listEnabled`.
   * @returns advertised model catalog.
   */
  override listModels(): Promise<readonly LlmModelInfo[]> {
    return Promise.resolve(this.catalog.list())
  }

  /**
   * Resolve exact model metadata.
   * @param _provider - registered route.
   * @param model - requested model id.
   * @returns model metadata from catalog or configuration.
   */
  override resolveModel(_provider: string, model: string): Promise<LlmResolvedModelInfo> {
    return Promise.resolve(this.catalog.resolve(model))
  }

  /**
   * Stream one MoMA model call.
   * @param options - fully assembled caller request.
   * @returns harness stream chunks.
   */
  override async *stream(options: GenerateOptions<string>): AsyncGenerator<StreamChunk> {
    const started = Date.now()
    const trace = createTraceContext(options, options.model)
    const host = this.profile.host ?? 'moma.hq.cmcc'
    let reason: 'completed' | 'empty-stream' | 'upstream-error' | 'idle-timeout' | 'client-abort' = 'upstream-error'
    let bytes = 0
    try {
      const candidates = options.model === 'auto'
        ? await this.policy.autoCandidates(options.signal)
        : []
      const token = await this.resolveToken(options.signal)
      if (!token) throw new LlmError('MoMA account is not signed in', 'ACCOUNT_SIGN_IN_REQUIRED')
      const base = serializeBody(options, options.model)
      const rewritten = options.model === 'auto'
        ? rewriteAutoBody(base, this.profile, candidates)
        : { body: base, effectiveModelId: options.model, routeMode: 'direct' as const }
      trace.modelName = `moma/${options.model}`
      this.preflight(rewritten.body)
      const payload = JSON.stringify(rewritten.body)
      if (Buffer.byteLength(payload, 'utf8') > (this.profile.maxSerializedBodyBytes ?? 32_000_000)) {
        throw new LlmError('MoMA request body exceeds the configured limit', 'INVALID_REQUEST')
      }
      const headers = buildMomaHeaders(token, trace)
      bytes = yield* this.streamWithRetry(rewritten.body, rewritten.effectiveModelId, headers, token, trace, options.signal)
      reason = 'completed'
    } catch (error) {
      reason = options.signal?.aborted === true ? 'client-abort' : 'upstream-error'
      throw error
    } finally {
      emitStreamEnd(this.ctx, {
        providerId: 'moma',
        host,
        modelCallId: trace.modelCallId,
        reason,
        bytes,
        durationMs: Date.now() - started,
        finishedAt: Date.now(),
      })
    }
  }

  private async *streamWithRetry(
    body: ReturnType<typeof serializeBody>,
    effectiveModel: string,
    headers: Record<string, string>,
    token: string,
    trace: ReturnType<typeof createTraceContext>,
    signal?: AbortSignal,
  ): AsyncGenerator<StreamChunk, number> {
    const retry = this.profile.moma507 ?? {}
    const maxRetries = retry.maxRetries ?? 10
    const intervalMs = retry.intervalMs ?? 2_000
    const budgetMs = retry.budgetMs ?? 60_000
    const started = Date.now()
    let currentToken = token
    for (let attempt = 0; ; attempt++) {
      signal?.throwIfAborted()
      const url = chatUrl(this.catalog.chatUrl(effectiveModel))
      const decoder = new MomaSseDecoder()
      const translator = new MomaTranslator()
      let retryable = false
      let bytes = 0
      for await (const text of streamMoma({
        url,
        host: this.profile.host ?? 'moma.hq.cmcc',
        headers,
        body: JSON.stringify(body),
        signal,
        timeoutMs: this.profile.timeoutMs,
      })) {
        bytes += Buffer.byteLength(text, 'utf8')
        for (const event of decoder.push(text)) {
          if (!translator.hasOutput && isMoma507([event], body.model, effectiveModel)) {
            retryable = true
            break
          }
          yield* translator.push(event)
        }
        if (retryable) break
      }
      if (!retryable) {
        for (const event of decoder.flush()) {
          if (!translator.hasOutput && isMoma507([event], body.model, effectiveModel)) {
            retryable = true
            break
          }
          yield* translator.push(event)
        }
      }
      if (!retryable) {
        yield* translator.finish()
        return bytes
      }
      if (attempt >= maxRetries || Date.now() - started + intervalMs > budgetMs) {
        throw new LlmError('MoMA 507 retry budget exhausted', 'SERVER')
      }
      await sleep(intervalMs, signal)
      currentToken = await this.resolveToken(signal)
      if (!currentToken) throw new LlmError('MoMA account is not signed in', 'ACCOUNT_SIGN_IN_REQUIRED')
      headers.authorization = `Bearer ${currentToken}`
      headers['x-model-call-id'] = `mcall_${Math.random().toString(36).slice(2)}`
      trace.modelCallId = headers['x-model-call-id']
    }
  }

  private preflight(body: ReturnType<typeof serializeBody>): void {
    if (this.profile.preflight?.enabled === false) return
    const context = this.catalog.resolve(body.model).context?.contextWindow ?? this.profile.defaultContextWindow ?? 262_144
    const estimated = Math.ceil(JSON.stringify(body.messages).length / 4)
    if (estimated > context) throw new LlmError('MoMA request exceeds the model context window', 'CONTEXT_WINDOW_EXCEEDED')
  }
}

function chatUrl(base: URL): URL {
  if (base.pathname.endsWith('/chat/completions')) return base
  return new URL('chat/completions', base.href.endsWith('/') ? base.href : `${base.href}/`)
}

function sleep(ms: number, signal?: AbortSignal): Promise<void> {
  return new Promise((resolve, reject) => {
    const timer = setTimeout(() => { signal?.removeEventListener('abort', onAbort); resolve() }, ms)
    const onAbort = (): void => { clearTimeout(timer); reject(new LlmError('MoMA request aborted', 'ABORTED')) }
    if (signal?.aborted === true) onAbort()
    else signal?.addEventListener('abort', onAbort, { once: true })
  })
}
