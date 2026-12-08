# Agent Note: 新增仅 MoMA 的 LLM adapter，不改变 harness LLM 主流程

Status: proposed

[English](2026-12-07-moma-only-llm-adapter.md) | 中文

本提案为 DSH 增加一个仅支持 MoMA 的模型 adapter。它在接缝层面保持现有 `AgentLoop -> ctx.llm -> LlmAdapter -> StreamChunk -> session log` 路径不变：所有 MobileWork 协议工作都留在新增的 adapter 包内。提案明确排除磐智、聚智、通用 gateway 层、OpenCode sidecar 和 loopback 签名代理。

## 问题

MobileWork 通过本机签名代理调用后端 LLM。该代理负责改写请求体、解析云端策略、生成各 provider 的签名和业务头、嗅探 SSE、改写 reasoning chunk、对 GLM5.2 的带内错误做重试，并输出流终态遥测。DSH 不能靠 `llm-pi-ai/request-headers` 获得这些行为，因为请求体改写和流式改写发生在更下面的接缝。

完整移植 MobileWork 代理会引入第二个 HTTP 入口、带凭据的 loopback 服务、端口发现，以及 DSH 并不需要的 OpenAI-compatible 兼容面。通用的多 provider registry 又会把磐智/聚智的凭据语义带进只需要 MoMA 的部署。

## 提议

新增一个 workspace 包 `@deepseek-ai/dsh-llm-moma`，只通过 `ctx.llm.registerAdapter()` 注册一个 provider route `moma`。adapter 自己负责模型目录、云端策略、请求改写、MoMA 头、显式 `Host` 传输、SSE 翻译、trace ID 和流终态遥测。不修改任何核心包、session event、持久化类型、Web/Client RPC 或应用启动路径。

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

图例 / 验收标记：

- 绿色 `existing`：必须保持不变的 DSH 既有模块，用于验收“主流程未改动”。
- 橙色 `modified`：唯一允许的 Host 侧改动，即一条 bundle 插件行和 Host-only `resolveAccessToken()`。
- 蓝色 `new`：只在 `@deepseek-ai/dsh-llm-moma` 内新增的行为与文件。
- 灰色 `external`：MoMA 后端，不属于 DSH 代码。

## 兼容性边界

新包之外只有两处 Host 侧改动：一条 bundle 插件行，以及 `mobilework-account` 上一个 Host-only `resolveAccessToken()` 方法。后者不是 `@Remote`，永不向 renderer 返回 token。

`agent-loop`、`LlmRuntime`、`llm/stream`、`agent/assistant-stream`、`SessionEventMap`、`SESSION_FORMAT_VERSION`、provider/model 投影、Web RPC 与 `dsh --profile` 启动语义保持不变。自定义 bearer 模型继续使用 `llm-pi-ai`。

## 配置形态

配置沿用 `llm-pi-ai` 现有 route-profile 约定：插件行只负责装载 adapter，`providers` 字典负责 route profile。MoMA-only 只有一个键 `moma`。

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

`baseURL`、`models`、`defaultContextWindow`、`defaultMaxTokens`、`timeoutMs` 和 `retryPolicy` 与 `llm-pi-ai` 使用同一套词汇。配置里没有 `apiKeyEnv` 或静态凭据：MoMA token 来自已登录账户。VL 后端凭据配置不在范围内，支持图片输入的模型只是普通 `models[]` 条目。

## 模型目录

`MomaModelCatalog` 调用 `POST ${providers.moma.catalog.url}`，携带 `Authorization: Bearer <token>`，请求体使用配置中的 `{isVip, redFlag}`。成功判据是 `code === 0 && Array.isArray(data)`。失败保留上一份内存快照，不阻断启动或会话。

目录只读取 `status`、`modelName`、`inputTokens`、`outputTokens`、`supportImageInput`、`isVip`、`redFlag` 和 `baseUrl/upstreamUrl`。它忽略磐智/聚智凭据字段（`authType`、`appId`、`appKey`、`apiSecret`、`modelId`、`modelSource`）。默认 `dynamicModels: false`，即 `models[].id` 是 allowlist，目录只刷新元数据。`dynamicModels: true` 会暴露所有可用条目，但所有模型仍统一走 MoMA chat。目录返回的 `baseUrl/upstreamUrl` 只有与配置的 base URL 同源时才允许覆盖 chat 端点；跨 origin 直接拒绝，避免把 OIDC token 发给未知主机。

刷新发生在启动后、身份代际变化和配置的周期刷新时。同一身份的在途请求合并，旧代际响应取消且不能写入新快照。

## client-config

`MomaPolicyClient` 调用 `POST ${providers.moma.cloudConfigUrl}`，请求体为 `{token, requestId, configType:"skill", moduleName, configKey}`。成功判据是 `code === 200`；`data` 由注入的 `decryptConfig(token, requestId, data)` seam 解密。成功值只用于 auto-router 候选，只驻 Host 内存，永不返回 renderer。瞬时失败使用配置的 fallback 候选；`401/403/404` 是确定性失败，不重试。

## auto-router 实现

所有 auto 逻辑都在 `MomaAdapter` 内；不改 agent-loop 或 runtime 代码。只有 `options.provider === 'moma' && options.model === 'auto'` 时才执行。其它模型不会调用 client-config，也不会收到 `auto-router` 插件。

配置的 `auto.targetModelId` 是后端路由身份。候选解析用 `(identityGeneration, moduleName, configKey)` 做 cache key。命中缓存直接使用快照；未命中则拉取 client-config、解密，接受字符串数组或可解析为字符串数组的 JSON，然后逐项 trim、去重、保序、丢空串。网络失败、解密失败、格式非法或身份代际变化回退 `fallbackCandidates`。如果两处都没有有效候选，adapter 抛 `LlmError(..., 'INVALID_CONFIG')`，不把 `model:auto` 发给上游。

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

单候选时直接 pin `body.model`，不发插件。多候选时设置 `body.model = auto.targetModelId`，移除旧的 `auto-router` 插件，再追加 `{id:"auto-router", allowed_models}`。预检在 `pinned` 分支使用 pin 后模型的上下文容量，在 `plugin` 分支使用 target 模型的上下文容量。所有 MoMA body 在字段缺失时注入 `enable_moderation:false`。两个分支都把 `x-model-name` 保持为 `moma/auto`，而 `stream_end` 记录 `requestedModelId`、`effectiveModelId` 和 `routeMode`。两个分支都参与 GLM5.2 `507` 重试条件。

协议没有暴露后端 auto-router 的选择算法。本提案只实现候选契约，并使用全局策略：所有 `model:auto` 请求共享一个 `moduleName/configKey`。MobileWork 的 `sessionId -> capabilityId -> configKey` 映射延后；以后增加它只需要 Host-only 的会话能力绑定，不需要改 harness 主流程。

## 请求与流协议

chat URL 是配置的 base URL 加 `/chat/completions`，除非 base URL 已以该路径结尾。每个请求携带 `Authorization: Bearer <token>`、配置的 `Host` 头、`attributionHeaders()`，以及 MoMA 业务头 `X-Ai-Domain`、`X-Ai-Industry`、`X-Ai-Scene-Name`、`X-Ai-App-Name`。不生成 MD5、HMAC 或 `Date` 签名头。由于 undici 会丢弃 `Host`，transport 使用 `node:http/https` 并显式设置 `Host` 和 `Content-Length`。

SSE 根据响应字节嗅探，不依赖 `Content-Type`。事件按空行切分；注释和多 `data` 帧原样透传。单 JSON `data` 帧进入 `<think>` 状态机（`pre -> think -> post`，按 `choice.index`）和 usage 缓冲。`usage` 在 `finish` 前发出，`finish` 后没有 chunk。业务输出前出现 GLM5.2 `error.code=507` 时做有预算的 attempt 内重试；预算耗尽映射为 `SERVER`，不触发 DSH 压缩。

| MoMA 结果 | DSH 结果 |
|---|---|
| 正常完成 | `finish` 加 session log |
| 空流 | `EMPTY_RESPONSE` |
| 上游错误 | 映射后的 `LlmError` |
| idle timeout | `TIMEOUT` |
| 客户端取消 | `ABORTED` |

每次 attempt 在 `finally` 中发出且仅发出一条 `mobilework-moma/stream-end` emit 事件，包含 provider、host、call ID、reason、bytes、duration 和 cache 字段。v1 不新增 durable session event。

## 包结构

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

不存在 registry、通用 signer、通用 transport 接口或兼容代理模块。

## 考虑过的替代方案

**原生 adapter 加 loopback 签名代理。** 不予采纳：DSH 调用方不需要 OpenAI-compatible loopback 面，代理会带来带凭据的 HTTP 入口、端口发现和 body 限制，却没有产品收益。

**通过通用 provider registry 保留磐智和聚智。** 不予采纳：部署只需要 MoMA。通用 signer 类型会把未使用的凭据字段和测试带进 adapter。

**在 v1 实现 MobileWork 的会话能力映射。** 不予采纳：当前协议契约只需要全局 auto 策略。以后增加 Host-only 会话能力绑定即可，不必改 harness 主流程。

**默认 `dynamicModels: true`。** 不予采纳：模型目录包含其它认证域的条目。allowlist 能防止这些条目通过 MoMA 与 OIDC token 被调用。

**为 `stream_end` 增加 durable session event。** v1 不予采纳：流终态是 transport metadata，不是模型可见输入。如果以后需要 replay 可见性，可增加 `ignorable` event。

## 验收标准

- 架构图保留 `existing/modified/new/external` 验收标记，且双语版本使用逐字一致的 Mermaid 代码块。
- `ctx.llm.registerAdapter(['moma'], adapter)` 是唯一运行时注册；没有核心包改动。
- 配置使用 `providers.moma`，并沿用 `llm-pi-ai` 的 `baseURL`、`models`、`defaultContextWindow`、`defaultMaxTokens`、`retryPolicy` 词汇；没有静态凭据或 `apiKeyEnv`。
- `resolveAccessToken()` 是 Host-only，token 值不出现在 settings、Remote 返回、session log 或 UI。
- 模型目录实现 `listEnabled`，忽略非 MoMA 鉴权字段，失败保留快照，并拒绝跨 origin 端点覆盖。
- client-config 只用于 auto 候选；decrypt 与 fallback 行为有测试覆盖。
- `model:auto` 单候选本地 pin；多候选设置 `auto.targetModelId` 并注入一个过滤后的 `auto-router` 插件；没有候选时 fail loud。
- MoMA 头、显式 `Host`、body 改写、SSE `<think>`、usage 顺序、507 重试、trace ID 和每次 attempt 一条 `stream_end` 均有聚焦测试覆盖。
- `dsh --profile web --dump-config` 能看到新 bundle 行；profile 集成、typecheck、lint、`build:artifacts && build:check` 和文档门禁通过。

## 风险

**`decryptConfig` 不在可见源码中。** policy seam 保持可注入；没有它时禁用动态候选，只使用 fallback。要交付动态候选，需要移植 crypto 实现或由 Host 服务提供。

**精确的 `x-msg-id/x-turn-id` 对齐需要更多上下文。** `GenerateOptions` 不携带 message id。v1 保证 `sessionId` 与 `modelCallId`；精确对齐需要从既有 agent 事件取得 Host-only trace context。

**`Host` 与企业代理组合需要真实网关验证。** 直接 `node:http/https` 流量必须遵守既有代理策略，同时保留 MoMA `Host` 值。

**后端 auto-router 选择算法不可见。** adapter 只提供候选与插件契约，不能声称协议未暴露的成本、延迟或语义路由行为。

**全局 auto 策略不感知会话能力。** 不同能力需要以后增加 Host-only 绑定；本提案不改 `agent-loop` 承载该状态。
