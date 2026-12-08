---
description: "仅支持 MoMA 的 LLM adapter，负责已登录会话鉴权、模型目录、auto-router 与 SSE 翻译。"
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-moma

[English](README.md) | 中文

## Summary

`@deepseek-ai/dsh-llm-moma` 在 harness LLM 服务上注册一个 `moma` 模型路由。它从 Host-only 账户服务读取已登录 MobileWork OIDC token，刷新 MoMA 模型目录，应用全局 auto-router 候选策略，生成 MoMA 请求头，并把 OpenAI-compatible SSE 翻译成 harness 流分片。它不使用独立 loopback 代理或 sidecar。

## Table of Contents

- [使用本包](#use-this-package)
- [理解实现](#understand-the-implementation)
- [延伸阅读](#further-exploration)
- [模型体验](#model-experience)
- [已知限制与延后工作](#known-limitations-and-deferred-work)
- [开发说明](#dev-note)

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
- [MobileWork 账户](../../../account/mobilework-account/README.zh.md)
- [MoMA adapter 提案](../../../../.agents/notes/proposed/feature/2026-12-07-moma-only-llm-adapter.zh.md)

<a id="model-experience"></a>
## 模型体验

本路由从配置与 `listEnabled` 暴露模型。模型 `auto` 会 pin 单候选，或把多候选选择交给 MoMA 后端。模型上下文与输出上限优先取目录值。

<a id="known-limitations-and-deferred-work"></a>
## 已知限制与延后工作

动态 client-config 解密是注入 seam；没有部署提供的解密器时，auto-router 使用配置 fallback。全局 auto 策略尚未把 session 映射到能力专属策略。显式 `Host` 路径尚未与代理策略共享 dispatcher，因此会明确拒绝出站 HTTP 代理。

<a id="dev-note"></a>
## 开发说明

本包是函数插件，导出 `name`、`inject`、`Config` 与 `apply`。它只注册一个 provider route，并发出 emit 模式的 `mobilework-moma/stream-end` 事件。
