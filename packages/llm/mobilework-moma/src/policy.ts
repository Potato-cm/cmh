/** Client-config policy client for MoMA auto-router candidates. */
import { randomUUID } from 'node:crypto'
import { LlmError } from '@deepseek-ai/dsh-llm'
import type { MomaProviderProfile } from './config.ts'
import type { ResolveToken } from './catalog.ts'
import { postMomaJson } from './transport.ts'

/** Decrypt one client-config value; injected by the deployment until shipped. */
export type DecryptConfig = (token: string, requestId: string, data: unknown) => unknown

interface ClientConfigPayload {
  code?: number
  data?: unknown
}

interface CachedCandidates {
  token: string
  expiresAt: number
  candidates: readonly string[]
}

/**
 * Resolve auto-router candidates with an in-memory, identity-scoped cache.
 * @param profile - route profile carrying cloud config settings.
 * @param resolveToken - Host-only token resolver.
 * @param decrypt - optional client-config decrypt seam.
 */
export class MomaPolicyClient {
  private readonly profile: MomaProviderProfile
  private readonly resolveToken: ResolveToken
  private readonly decrypt: DecryptConfig | undefined
  private cached: CachedCandidates | undefined
  private pending: Promise<readonly string[]> | undefined

  /** @param profile - route profile. @param resolveToken - token resolver. @param decrypt - decrypt seam. */
  constructor(profile: MomaProviderProfile, resolveToken: ResolveToken, decrypt?: DecryptConfig) {
    this.profile = profile
    this.resolveToken = resolveToken
    this.decrypt = decrypt
  }

  /**
   * Resolve candidates for this route's global auto strategy.
   * @param signal - cancellation for one fetch.
   * @returns normalized candidates or configured fallback.
   */
  async autoCandidates(signal?: AbortSignal): Promise<readonly string[]> {
    const auto = this.profile.auto
    if (auto === undefined) return []
    const now = Date.now()
    if (this.cached !== undefined && this.cached.expiresAt > now) return this.cached.candidates
    if (this.pending !== undefined) return this.pending
    const task = this.fetchCandidates(auto.moduleName, auto.configKey, signal)
      .then((candidates) => {
        this.cached = { token: '', expiresAt: now + (auto.cacheTtlMs ?? 300_000), candidates }
        return candidates
      })
      .catch((error: unknown) => {
        if (error instanceof LlmError && error.code === 'ABORTED') throw error
        return this.fallback()
      })
      .finally(() => { this.pending = undefined })
    this.pending = task
    return task
  }

  private async fetchCandidates(moduleName: string, configKey: string, signal?: AbortSignal): Promise<readonly string[]> {
    if (this.profile.cloudConfigUrl === undefined || this.decrypt === undefined) return this.fallback()
    const token = await this.resolveToken(signal)
    if (!token) return this.fallback()
    const requestId = randomUUID()
    const payload = await postMomaJson<ClientConfigPayload>({
      url: new URL(this.profile.cloudConfigUrl),
      host: this.profile.host ?? 'moma.hq.cmcc',
      headers: { authorization: `Bearer ${token}` },
      body: JSON.stringify({
        token,
        requestId,
        configType: 'skill',
        moduleName,
        configKey: [configKey],
      }),
      signal,
      timeoutMs: this.profile.timeoutMs,
    })
    if (payload.code !== 200 || payload.data === undefined) return this.fallback()
    const plaintext = await this.decrypt(token, requestId, payload.data)
    const candidates = normalize(plaintext, configKey)
    return candidates.length > 0 ? candidates : this.fallback()
  }

  private fallback(): readonly string[] {
    return normalize(this.profile.auto?.fallbackCandidates ?? [], '')
  }
}

function normalize(value: unknown, configKey: string): readonly string[] {
  const resolved = typeof value === 'string' && configKey !== '' ? readKey(parseObject(value), configKey) : value
  if (!Array.isArray(resolved)) return []
  const seen = new Set<string>()
  const result: string[] = []
  for (const item of resolved) {
    if (typeof item !== 'string') continue
    const candidate = item.trim()
    if (candidate === '' || seen.has(candidate)) continue
    seen.add(candidate)
    result.push(candidate)
  }
  return result
}

function parseObject(text: string): unknown {
  try { return JSON.parse(text) as unknown } catch { return undefined }
}

function readKey(value: unknown, key: string): unknown {
  if (value === null || typeof value !== 'object' || Array.isArray(value)) return undefined
  return (value as Record<string, unknown>)[key]
}
