/** Host-local MoMA model catalog backed by `listEnabled`. */
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { LlmModelInfo, LlmResolvedModelInfo } from '@deepseek-ai/dsh-llm'
import type { MomaProviderProfile } from './config.ts'
import { postMomaJson } from './transport.ts'

/** Resolve the current signed-in MoMA token; Host-only. */
export type ResolveToken = (signal?: AbortSignal) => Promise<string>

interface CatalogEntry {
  modelName: string
  status: string
  inputTokens?: number
  outputTokens?: number
  supportImageInput?: boolean
  baseUrl?: string
  upstreamUrl?: string
}

interface CatalogPayload {
  code?: number
  data?: CatalogEntry[]
}

interface SnapshotEntry {
  id: string
  info: LlmModelInfo
  contextWindow: number
  maxTokens: number
  endpoint?: URL | undefined
}

/**
 * Read one catalog page and keep the last good snapshot on failure.
 * @param profile - route profile carrying the catalog URL and allowlist.
 * @param resolveToken - Host-only token resolver.
 */
export class MomaModelCatalog {
  private readonly profile: MomaProviderProfile
  private readonly resolveToken: ResolveToken
  private snapshot = new Map<string, SnapshotEntry>()

  /** @param profile - route profile. @param resolveToken - Host-only token resolver. */
  constructor(profile: MomaProviderProfile, resolveToken: ResolveToken) {
    this.profile = profile
    this.resolveToken = resolveToken
  }

  /**
   * Refresh the in-memory snapshot.
   * @param signal - cancellation for this refresh.
   */
  async refresh(signal?: AbortSignal): Promise<void> {
    const token = await this.resolveToken(signal)
    if (!token) throw new LlmError('MoMA account is not signed in', 'ACCOUNT_SIGN_IN_REQUIRED')
    const url = new URL(this.profile.catalog.url)
    const payload = await postMomaJson<CatalogPayload>({
      url,
      host: this.profile.host ?? 'moma.hq.cmcc',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({ isVip: this.profile.catalog.isVip ?? true, redFlag: this.profile.catalog.redFlag ?? false }),
      signal,
      timeoutMs: this.profile.catalog.requestTimeoutMs,
    })
    if (payload.code !== 0 || !Array.isArray(payload.data)) return
    const next = new Map<string, SnapshotEntry>()
    for (const entry of payload.data) {
      const id = entry.modelName.trim()
      if (!id || !this.allowed(id) || !this.statusAllows(entry.status)) continue
      next.set(id, {
        id,
        info: {
          provider: 'moma',
          id,
          name: id,
          inputModalities: entry.supportImageInput === true ? ['text', 'image'] : ['text'],
        },
        contextWindow: this.positive(entry.inputTokens, this.profile.defaultContextWindow ?? 262_144),
        maxTokens: this.positive(entry.outputTokens, this.profile.defaultMaxTokens ?? 32_768),
        endpoint: this.sameOrigin(entry.upstreamUrl ?? entry.baseUrl),
      })
    }
    if (next.size > 0 || this.profile.catalog.dynamicModels === true) this.snapshot = next
  }

  /**
   * List currently advertised models.
   * @returns catalog entries merged with configured fallbacks.
   */
  list(): readonly LlmModelInfo[] {
    const entries = new Map<string, LlmModelInfo>()
    for (const model of this.profile.models) {
      entries.set(model.id, {
        provider: 'moma',
        id: model.id,
        name: model.name ?? model.id,
        inputModalities: model.input ?? ['text'],
      })
    }
    for (const [id, entry] of this.snapshot) entries.set(id, entry.info)
    return [...entries.values()]
  }

  /**
   * Resolve exact-route model metadata.
   * @param model - requested model id.
   * @returns merged metadata from catalog and configured fallbacks.
   */
  resolve(model: string): LlmResolvedModelInfo {
    const configured = this.profile.models.find(entry => entry.id === model)
    const live = this.snapshot.get(model)
    const contextWindow = live?.contextWindow ?? configured?.contextWindow ?? this.profile.defaultContextWindow ?? 262_144
    const maxTokens = live?.maxTokens ?? configured?.maxTokens ?? this.profile.defaultMaxTokens ?? 32_768
    return {
      provider: 'moma',
      id: model,
      name: configured?.name ?? live?.info.name ?? model,
      inputModalities: configured?.input ?? live?.info.inputModalities ?? ['text'],
      context: { contextWindow },
      defaultMaxTokens: maxTokens,
    }
  }

  /**
   * Resolve the same-origin chat URL for one model.
   * @param model - exact model id.
   * @returns model-specific endpoint or the route base URL.
   */
  chatUrl(model: string): URL {
    const override = this.snapshot.get(model)?.endpoint
    if (override === undefined) return new URL(this.profile.baseURL)
    return override
  }

  private allowed(id: string): boolean {
    return this.profile.catalog.dynamicModels === true || this.profile.models.some(model => model.id === id)
  }

  private statusAllows(status: string | undefined): boolean {
    return status === undefined || status === 'online' || status === 'enabled' || status === 'active' || status === '1'
  }

  private positive(value: number | undefined, fallback: number): number {
    return value !== undefined && Number.isFinite(value) && value > 0 ? value : fallback
  }

  private sameOrigin(candidate: string | undefined): URL | undefined {
    if (candidate === undefined) return undefined
    try {
      const url = new URL(candidate)
      const configured = new URL(this.profile.baseURL)
      if (url.origin !== configured.origin) return undefined
      return url.pathname === '' || url.pathname === '/' ? configured : url
    } catch {
      return undefined
    }
  }
}
