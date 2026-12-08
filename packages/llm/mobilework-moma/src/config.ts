/** Configuration schema for the MoMA-only LLM adapter route. */
import type { Volatile } from '@deepseek-ai/cordis'
import z from '@deepseek-ai/schemastery'

/** One model advertised by this MoMA route. */
export interface MomaModelConfig {
  /** Model id accepted by the MoMA chat endpoint. */
  id: string
  /** Human-readable selector name. */
  name?: string | undefined
  /** Maximum combined request and response tokens. */
  contextWindow?: number | undefined
  /** Maximum generated output tokens. */
  maxTokens?: number | undefined
  /** Declared input modalities for this model. */
  input?: readonly ('text' | 'image')[] | undefined
}

/** Cloud catalog client settings. */
export interface MomaCatalogConfig {
  /** Absolute URL of the `listEnabled` endpoint. */
  url: string
  /** VIP flag sent in the catalog request body. */
  isVip?: boolean | undefined
  /** Red-flag value sent in the catalog request body. */
  redFlag?: boolean | undefined
  /** Timeout for each catalog request. */
  requestTimeoutMs?: number | undefined
  /** Whether to refresh the catalog after plugin load. */
  refreshOnStart?: boolean | undefined
  /** Periodic catalog refresh interval. */
  refreshIntervalMs?: number | undefined
  /** Whether all active catalog entries may be advertised. */
  dynamicModels?: boolean | undefined
}

/** Global auto-router strategy served by client-config. */
export interface MomaAutoConfig {
  /** Backend router identity used for multi-candidate requests. */
  targetModelId: string
  /** client-config module name carrying the candidate strategy. */
  moduleName: string
  /** client-config key carrying the candidate strategy. */
  configKey: string
  /** Time-to-live for the in-memory candidate cache. */
  cacheTtlMs?: number | undefined
  /** Candidates used when cloud configuration is unavailable. */
  fallbackCandidates: readonly string[]
}

/** GLM5.2 in-band 507 retry budget. */
export interface Moma507Config {
  /** Maximum additional requests after a 507 frame. */
  maxRetries?: number | undefined
  /** Delay between 507 retries. */
  intervalMs?: number | undefined
  /** Total time budget for all 507 retries. */
  budgetMs?: number | undefined
}

/** Request preflight settings. */
export interface MomaPreflightConfig {
  /** Whether to reject requests that exceed the model context window. */
  enabled?: boolean | undefined
}

/** Trace storage settings. */
export interface MomaTraceConfig {
  /** Directory used for model-turn identity files. */
  turnStoreDir?: string | undefined
  /** Whether a valid inbound traceparent may be forwarded. */
  propagateTraceparent?: boolean | undefined
}

/** One provider route profile; the `providers` dict key is the route. */
export interface MomaProviderProfile {
  /** MoMA LLM base URL, normally ending in `/llm/v1`. */
  baseURL: string
  /** Host header used by the MoMA router. */
  host?: string | undefined
  /** Provider display name shown by selectors. */
  displayName?: string | undefined
  /** Static model allowlist and fallback metadata. */
  models: readonly MomaModelConfig[]
  /** Context capacity used when a model has no catalog value. */
  defaultContextWindow?: number | undefined
  /** Output cap used when a model has no catalog value. */
  defaultMaxTokens?: number | undefined
  /** HTTP timeout for chat and catalog requests. */
  timeoutMs?: number | undefined
  /** Maximum idle interval between stream reads. */
  streamIdleTimeoutMs?: number | undefined
  /** Model catalog client settings. */
  catalog: MomaCatalogConfig
  /** Absolute client-config URL for auto-router candidates. */
  cloudConfigUrl?: string | undefined
  /** Global auto-router strategy; omit when model `auto` is unused. */
  auto?: MomaAutoConfig | undefined
  /** Request preflight settings. */
  preflight?: MomaPreflightConfig | undefined
  /** GLM5.2 507 retry settings. */
  moma507?: Moma507Config | undefined
  /** Trace identity settings. */
  trace?: MomaTraceConfig | undefined
  /** Maximum serialized request body size. */
  maxSerializedBodyBytes?: number | undefined
}

/** Plugin configuration with volatile provider profiles. */
export interface Config {
  /** MoMA provider profiles keyed by route; `moma` is the only supported key. */
  providers: Volatile<Record<string, MomaProviderProfile>>
}

/** Plain options accepted by the resolver. */
export type Options = { [K in keyof Config]?: Config[K] extends Volatile<infer T> ? T : never }

const model = z.object({
  id: z.string().required(),
  name: z.string(),
  contextWindow: z.number().min(1).step(1),
  maxTokens: z.number().min(1).step(1),
  input: z.array(z.union(['text', 'image'])),
})

const catalog = z.object({
  url: z.string().required(),
  isVip: z.boolean().default(true),
  redFlag: z.boolean().default(false),
  requestTimeoutMs: z.number().min(1).step(1).default(10_000),
  refreshOnStart: z.boolean().default(true),
  refreshIntervalMs: z.number().min(1).step(1).default(300_000),
  dynamicModels: z.boolean().default(false),
})

const auto = z.object({
  targetModelId: z.string().required(),
  moduleName: z.string().required(),
  configKey: z.string().required(),
  cacheTtlMs: z.number().min(1).step(1).default(300_000),
  fallbackCandidates: z.array(z.string()).default([]),
})

const profile = z.object({
  baseURL: z.string().required(),
  host: z.string().default('moma.hq.cmcc'),
  displayName: z.string(),
  models: z.array(model).default([]),
  defaultContextWindow: z.number().min(1).step(1).default(262_144),
  defaultMaxTokens: z.number().min(1).step(1).default(32_768),
  timeoutMs: z.number().min(1).step(1).default(180_000),
  streamIdleTimeoutMs: z.number().min(1).step(1).default(180_000),
  catalog: catalog.required(),
  cloudConfigUrl: z.string(),
  auto,
  preflight: z.object({ enabled: z.boolean().default(true) }),
  moma507: z.object({
    maxRetries: z.number().min(0).step(1).default(10),
    intervalMs: z.number().min(0).step(1).default(2_000),
    budgetMs: z.number().min(1).step(1).default(60_000),
  }),
  trace: z.object({
    turnStoreDir: z.string(),
    propagateTraceparent: z.boolean().default(true),
  }),
  maxSerializedBodyBytes: z.number().min(1).step(1).default(32_000_000),
})

/** Runtime schema for {@link Config}. */
export const ConfigSchema = z.object({
  providers: z.dict(profile).default({}).volatile(),
})
