---
description: "仅支持 MoMA 的 LLM adapter，负责已登录会话鉴权、模型目录、auto-router 与 SSE 翻译。"
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-moma

[English](README.md) | 中文

## 概述

`@deepseek-ai/dsh-llm-moma` 在 harness LLM 服务上注册一个 `moma` 模型路由。它从 Host-only 账户服务读取已登录 MobileWork OIDC token，刷新 MoMA 模型目录，应用全局 auto-router 候选策略，生成 MoMA 请求头，并把 OpenAI-compatible SSE 翻译成 harness 流分片。它不使用独立 loopback 代理或 sidecar。

## 目录

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [开发备注](#dev-note)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## 使用本包

在已具备 `mobilework-account` 与 `llm` 的 composition 中挂载本插件。插件行提供一个 `providers.moma` profile。配置只写端点和模型 id；access token 与云端配置明文只驻 Host 内存。

```yaml
- id: llm-mobilework-moma
  name: '@deepseek-ai/dsh-llm-moma'
  config:
    providers:
      moma:
        baseURL: http://172.16.251.159:9070/llm/v1
        host: moma.hq.cmcc
        catalog:
          url: http://172.16.251.159:9070/ota/management/api/v1/model/listEnabled
        cloudConfigUrl: http://172.16.251.159:9070/ota/management/api/v1/api/mobilework/client-config/v1/resolve
        models:
          - id: auto
          - id: glm-5.2
        auto:
          targetModelId: glm-5.2
          moduleName: mobilework_model_policy
          configKey: AUTO_ROUTER_CANDIDATES
          fallbackCandidates: [glm-5.2]
```

<a id="understand-the-implementation"></a>
## 理解实现

adapter 自己负责目录刷新、client-config 策略解析、请求改写、显式 `Host` 传输、SSE 翻译与流终态遥测。auto-router 候选按身份代际在内存中缓存。单候选时本地 pin `body.model`；多候选时把 `body.model` 设为配置 target，并追加带 `allowed_models` 的 `auto-router` 插件。所有执行都留在 adapter 内，harness LLM 流程不变。

<a id="further-exploration"></a>
## 延伸阅读

- [LLM 服务](../../llm/README.zh.md)
- [MobileWork 账户](../../account/mobilework-account/README.zh.md)
- [MoMA adapter 提案](../../../.agents/notes/proposed/feature/2026-12-07-moma-only-llm-adapter.zh.md)

<a id="dev-note"></a>
## 开发备注

本包是函数插件，导出 `name`、`inject`、`Config` 与 `apply`。它只注册一个 provider route，并发出 emit 模式的 `mobilework-moma/stream-end` 事件。事件载荷类型 `MomaStreamEnd` 由本包的 `src/trace.ts` 定义，并在此处作为 provider 契约的一部分说明。

<a id="model-experience"></a>
## 模型体验

### MoMA provider 路由

#### 模型可见内容

`moma` 路由向 Session 模型请求提供目录声明的模型 id、`auto` 候选选择、翻译后的文本/思考/工具调用分片，以及记录的 `mobilework-moma/stream-end` 遥测。

#### Token 影响

adapter 不追加 system prompt；它携带 MoMA 请求头转发原请求，并把返回的用量映射到 harness 的 `usage` 分片。

#### KV Cache 影响

本路由不发布缓存标识；流分片遵循 harness provider 契约，KV cache 归 MoMA 后端所有。

## 已知限制与延后工作

<a id="known-limitations-and-deferred-work"></a>

- 动态 client-config 解密是注入 seam；没有部署提供的解密器时，auto-router 使用配置 fallback。
- 全局 auto 策略尚未把 session 映射到能力专属策略。
- 显式 `Host` 路径尚未与代理策略共享 dispatcher，因此会明确拒绝出站 HTTP 代理。
