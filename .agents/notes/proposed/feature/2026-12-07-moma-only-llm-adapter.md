# Agent Note: Add a MoMA-only LLM adapter without changing the harness LLM flow

Status: proposed

English | [中文](2026-12-07-moma-only-llm-adapter.zh.md)

This proposal adds one MoMA-only model adapter to DSH. It preserves the existing `AgentLoop -> ctx.llm -> LlmAdapter -> StreamChunk -> session log` path byte-for-byte at the seam level: all MobileWork protocol work stays inside the new adapter package. It deliberately excludes panzhi, juzhi, a generic gateway layer, the OpenCode sidecar, and a loopback signing proxy.

## Problem

MobileWork talks to its backend LLM through a local signing proxy. That proxy rewrites request bodies, resolves cloud policies, adds provider-specific signatures and business headers, sniffs SSE, rewrites `reasoning` chunks, retries in-band GLM5.2 errors, and emits stream telemetry. DSH cannot obtain these behaviors by adding request headers through `llm-pi-ai/request-headers`: body rewrites and stream rewriting happen below that seam.

A full port of the MobileWork proxy would add a second HTTP ingress, credential-bearing loopback service, port discovery, and an OpenAI-compatible compatibility surface that DSH does not need. A generic multi-provider registry would also drag panzhi and juzhi credential semantics into a deployment that only needs MoMA.

## Proposal

Add a single workspace package `@deepseek-ai/dsh-llm-moma` and register exactly one provider route, `moma`, through `ctx.llm.registerAdapter()`. The adapter owns model catalog, cloud policy, request rewrite, MoMA headers, explicit-`Host` transport, SSE translation, trace IDs, and stream-end telemetry. No core package, session event, persistence type, Web/Client RPC, or application launch path changes.

```mermaid
flowchart TD
    U["User / SDK<br/>existing"] --> C["Web / SDK Client<br/>existing"]
    C --> AL["AgentLoop<br/>existing"]
    AL -->|"turn/start, step/start"| S["Session Log<br/>existing"]
    AL -->|"llm/stream waterfall"| LR["ctx.llm.LlmRuntime<br/>existing"]
    LR --> PC["prepareCall<br/>existing"]
    PC --> MA["MomaAdapter<br/>new"]

    subgraph HostOnly["DSH Host"]
        direction TB
        BUNDLE["bundle/base/cordis.patch.yml<br/>modified: plugin row"] -->|"load"| MA
        subgraph NEW["new: dsh-llm-moma"]
            direction TB
            MA --> CAT["MomaModelCatalog<br/>new"]
            MA --> POL["MomaPolicyClient<br/>new"]
            MA --> HDR["buildMomaHeaders<br/>new"]
            MA --> TR["MomaTransport<br/>new"]
            MA --> STREAM["MomaStreamTranslator<br/>new"]
            MA --> TRACE["MomaTraceStore<br/>new"]
        end
        ACCT["mobilework-account / credentials<br/>modified: Host-only resolveAccessToken"] -->|"token"| HDR
        ACCT -->|"token"| CAT
        ACCT -->|"token"| POL
    end

    CAT -->|"POST listEnabled"| MOMA["MoMA backend<br/>external"]
    POL -->|"POST client-config"| MOMA
    HDR --> TR
    TR -->|"POST /llm/v1/chat/completions"| MOMA
    MOMA -->|"SSE / JSON"| STREAM
    STREAM -->|"StreamChunk"| LR
    LR --> AL
    AL -->|"assistant/message, assistant/attempt"| S
    S -->|"session/event"| C

    style U fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style C fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style AL fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style S fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style LR fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style PC fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style BUNDLE fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style ACCT fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style MA fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style CAT fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style POL fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style HDR fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style TR fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style STREAM fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style TRACE fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style MOMA fill:#f5f5f5,stroke:#616161,color:#212121
```

Legend / acceptance markers:

- Green `existing`: DSH modules that must remain unchanged; these are the acceptance check for "no main-flow change".
- Orange `modified`: the only permitted Host-side edits, one bundle row and one Host-only `resolveAccessToken()`.
- Blue `new`: behavior and files added only inside `@deepseek-ai/dsh-llm-moma`.
- Grey `external`: the MoMA backend, outside DSH code.

## Compatibility boundary

The only host-side changes outside the new package are two lines of composition: one bundle row and one Host-only `resolveAccessToken()` method on `mobilework-account`. The latter is not `@Remote` and never returns a token to a renderer.

`agent-loop`, `LlmRuntime`, `llm/stream`, `agent/assistant-stream`, `SessionEventMap`, `SESSION_FORMAT_VERSION`, provider/model projection, Web RPC, and `dsh --profile` launch semantics stay unchanged. Custom bearer models continue to use `llm-pi-ai`.

## Configuration shape

Configuration follows the existing `llm-pi-ai` route-profile convention: the plugin row only loads the adapter, and a `providers` dictionary holds the route profile. MoMA-only has exactly one key, `moma`.

```yaml
- id: llm-mobilework-moma
  name: '@deepseek-ai/dsh-llm-moma'
  config:
    providers:
      moma:
        displayName: MoMA
        baseURL: http://172.16.251.159:9070/llm/v1
        host: moma.hq.cmcc
        defaultContextWindow: 262144
        defaultMaxTokens: 32768
        timeoutMs: 180000
        streamIdleTimeoutMs: 180000
        catalog:
          url: http://172.16.251.159:9070/ota/management/api/v1/model/listEnabled
          isVip: true
          redFlag: false
          requestTimeoutMs: 10000
          refreshOnStart: true
          refreshIntervalMs: 300000
          dynamicModels: false
        cloudConfigUrl: http://172.16.251.159:9070/ota/management/api/v1/api/mobilework/client-config/v1/resolve
        models:
          - id: auto
            name: MoMA Auto
            contextWindow: 262144
            maxTokens: 32768
            input: [text, image]
          - id: glm-5.2
            name: GLM 5.2
            contextWindow: 262144
            maxTokens: 32768
        auto:
          targetModelId: glm-5.2
          moduleName: mobilework_model_policy
          configKey: AUTO_ROUTER_CANDIDATES
          cacheTtlMs: 300000
          fallbackCandidates:
            - glm-5.2
            - deepseek-v4-flash
        moma507:
          maxRetries: 10
          intervalMs: 2000
          budgetMs: 60000
        trace:
          turnStoreDir: $DSH_HOME/mobilework/model-turns
          propagateTraceparent: true
        maxSerializedBodyBytes: 32000000
```

`baseURL`, `models`, `defaultContextWindow`, `defaultMaxTokens`, `timeoutMs`, and `retryPolicy` match the vocabulary used by `llm-pi-ai`. There is no `apiKeyEnv` or static credential: the MoMA token comes from the signed-in account. VL backend credential configuration is out of scope; image-capable models are ordinary `models[]` entries.

## Model catalog

`MomaModelCatalog` calls `POST ${providers.moma.catalog.url}` with `Authorization: Bearer <token>` and body `{isVip, redFlag}` from configuration. Success requires `code === 0 && Array.isArray(data)`. Failure keeps the last snapshot and never blocks startup or a turn.

The catalog reads only `status`, `modelName`, `inputTokens`, `outputTokens`, `supportImageInput`, `isVip`, `redFlag`, and `baseUrl/upstreamUrl`. It ignores panzhi/juzhi credential fields (`authType`, `appId`, `appKey`, `apiSecret`, `modelId`, `modelSource`). By default `dynamicModels: false` means `models[].id` is an allowlist and the catalog only refreshes metadata. `dynamicModels: true` exposes all active entries but still routes every model through MoMA chat. A catalog `baseUrl/upstreamUrl` may override the chat endpoint only when it has the same origin as the configured base URL; cross-origin values fail loud so the OIDC token is never sent to an unknown host.

Refresh happens on start, on identity-generation change, and on the configured interval. In-flight requests for the same identity are coalesced; stale-generation responses are cancelled and cannot write into the new snapshot.

## Client config

`MomaPolicyClient` calls `POST ${providers.moma.cloudConfigUrl}` with `{token, requestId, configType:"skill", moduleName, configKey}`. Success requires `code === 200`; `data` is decrypted by an injected `decryptConfig(token, requestId, data)` seam. Values are used only for auto-router candidates, stay in Host memory, and are never returned to the renderer. Transient failures use configured fallback candidates; `401/403/404` are deterministic and not retried.

## Auto-router implementation

All auto logic lives in `MomaAdapter`; no agent-loop or runtime code changes. It runs only when `options.provider === 'moma' && options.model === 'auto'`. Other models never call client-config and never receive an `auto-router` plugin.

The configured `auto.targetModelId` is the backend router identity. Candidate resolution uses `(identityGeneration, moduleName, configKey)` as cache key. A cache hit uses the snapshot; a miss fetches client-config, decrypts it, accepts a string array or JSON that parses to one, then trims, deduplicates, preserves order, and drops empty values. Network failure, decrypt failure, invalid shape, or identity change falls back to `fallbackCandidates`. If neither source yields a candidate, the adapter throws `LlmError(..., 'INVALID_CONFIG')` instead of sending model `auto` upstream.

```ts ignore-check
async function rewriteAutoBody(base, options, deps) {
  if (options.model !== 'auto') return { body: base, routeMode: 'direct' }

  const auto = deps.profile.auto
  const candidates = await deps.policy.autoCandidates({
    moduleName: auto.moduleName,
    configKey: auto.configKey,
    cacheTtlMs: auto.cacheTtlMs,
    fallback: auto.fallbackCandidates,
    signal: options.signal,
  })

  if (candidates.length === 0) {
    throw new LlmError('MoMA auto-router has no valid candidate', 'INVALID_CONFIG')
  }

  if (candidates.length === 1) {
    return {
      body: { ...base, model: candidates[0] },
      effectiveModelId: candidates[0],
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
```

With one candidate the adapter pins `body.model` and sends no plugin. With multiple candidates it sets `body.model = auto.targetModelId`, removes stale `auto-router` plugins, and appends `{id:"auto-router", allowed_models}`. Preflight uses the pinned model's context for `pinned` and the target model's context for `plugin`. Every MoMA body gets `enable_moderation:false` when absent. `x-model-name` remains `moma/auto` in both branches, while `stream_end` records `requestedModelId`, `effectiveModelId`, and `routeMode`. Both branches participate in the GLM5.2 `507` retry condition.

The protocol does not expose the backend's selection algorithm. This proposal implements only the candidate contract. It also uses a global strategy: all `model:auto` requests share one `moduleName/configKey`. MobileWork's `sessionId -> capabilityId -> configKey` mapping is deferred; adding it later needs a Host-only session capability binding and no `agent-loop` change.

## Request and stream protocol

Chat URL is the configured base URL plus `/chat/completions` unless the base already ends with that path. Each request carries `Authorization: Bearer <token>`, the configured `Host` header, `attributionHeaders()`, and MoMA business headers `X-Ai-Domain`, `X-Ai-Industry`, `X-Ai-Scene-Name`, and `X-Ai-App-Name`. No MD5, HMAC, or `Date` signature headers are generated. Because undici drops `Host`, transport uses `node:http/https` with an explicit `Host` and `Content-Length`.

SSE is detected from body bytes, not `Content-Type`. Events split on blank lines; comments and multi-`data` frames pass through. Single-JSON `data` frames feed the `<think>` state machine (`pre -> think -> post`, per `choice.index`) and a usage buffer. `usage` is emitted before `finish`, and no chunk follows `finish`. GLM5.2 `error.code=507` before any business output triggers a bounded in-attempt retry; exhaustion maps to `SERVER` and does not trigger DSH compaction.

| MoMA result | DSH result |
|---|---|
| completed | `finish` plus session log |
| empty stream | `EMPTY_RESPONSE` |
| upstream error | mapped `LlmError` |
| idle timeout | `TIMEOUT` |
| client abort | `ABORTED` |

Every attempt emits exactly one `mobilework-moma/stream-end` emit event in `finally` with provider, host, call IDs, reason, bytes, duration, and cache fields. No durable session event is added in v1.

## Package layout

```text
packages/llm/mobilework-moma/
  package.json
  tsconfig.json
  README.md
  README.zh.md
  locale/{en,ja,es,fr,de,ru,pt}.json
  src/
    index.ts       # apply(), registerAdapter(), effects
    config.ts      # Schemastery Config + assertConfig
    adapter.ts     # MomaAdapter: resolveModel/listModels/stream + auto rewrite
    catalog.ts     # listEnabled fetch, normalization, snapshot
    moma.ts        # body rewrite, header build, preflight, 507 decision
    policy.ts      # client-config, decrypt seam, cache
    transport.ts   # node:http/https explicit Host + idle watchdog
    stream.ts      # SSE sniff, <think>, usage, StreamChunk
    trace.ts       # model-turn store + stream_end
```

No registry, generic signer, generic transport interface, or compatibility proxy module exists.

## Alternatives considered

**Native adapter plus loopback signing proxy.** Rejected: DSH callers do not need an OpenAI-compatible loopback surface, and the proxy would add credential-bearing HTTP ingress, port discovery, and body limits for no product benefit.

**Keep panzhi and juzhi behind a generic provider registry.** Rejected: the deployment uses only MoMA. Generic signer types would import unused credential fields and tests into the adapter.

**Implement MobileWork's session capability mapping in v1.** Rejected: the available protocol contract only needs a global auto strategy. A Host-only binding can be added later without changing the harness flow.

**Default to `dynamicModels: true`.** Rejected: the catalog contains entries for other authentication domains. An allowlist prevents those entries from being called through MoMA with the OIDC token.

**Add a durable session event for `stream_end`.** Rejected in v1: stream telemetry is transport metadata, not model-visible input. An `ignorable` event can be added later if replay visibility is required.

## Acceptance criteria

- The architecture diagram keeps the `existing/modified/new/external` acceptance markers and the bilingual pair uses the identical Mermaid block.
- `ctx.llm.registerAdapter(['moma'], adapter)` is the only runtime registration; no core package changes.
- Config uses `providers.moma` with `baseURL`, `models`, `defaultContextWindow`, `defaultMaxTokens`, and `retryPolicy` vocabulary from `llm-pi-ai`; no static credentials or `apiKeyEnv`.
- `resolveAccessToken()` is Host-only and token values never appear in settings, Remote responses, session log, or UI.
- Model catalog implements `listEnabled`, ignores non-MoMA auth fields, preserves snapshots on failure, and rejects cross-origin endpoint overrides.
- client-config is used only for auto candidates; decrypt and fallback behavior is covered by tests.
- `model:auto` with one candidate pins locally; with multiple candidates it sets `auto.targetModelId` and injects a single filtered `auto-router` plugin; no candidate fails loud.
- MoMA headers, explicit `Host`, body rewrite, SSE `<think>`, usage ordering, 507 retry, trace IDs, and one `stream_end` per attempt are covered by focused tests.
- `dsh --profile web --dump-config` shows the new bundle row; profile integration, typecheck, lint, `build:artifacts && build:check`, and doc gates pass.

## Risks

**`decryptConfig` is not in the visible source.** The policy seam stays injectable; without it, dynamic candidates are disabled and fallback candidates are used. Shipping dynamic candidates requires porting the crypto implementation or receiving it as a Host service.

**Exact `x-msg-id/x-turn-id` parity needs more context.** `GenerateOptions` does not carry a message id. v1 guarantees `sessionId` and `modelCallId`; exact parity needs a Host-only trace context sourced from existing agent events.

**`Host` plus corporate proxy needs real gateway verification.** Direct `node:http/https` traffic must respect the existing proxy policy while preserving the MoMA `Host` value.

**Backend auto-router selection is opaque.** The adapter supplies candidates and the plugin contract; it cannot claim cost, latency, or semantic routing behavior that the protocol does not expose.

**Global auto strategy is not session-capability aware.** Different capabilities require a later Host-only binding; this proposal does not change `agent-loop` to carry that state.
