---
description: "MobileWork 默认 SIM 登录：向手机推送确认，轮询结果，校验账号，并保存独立凭据。"
kind: "package-reference"
---

# @deepseek-ai/dsh-mobilework-account

[English](README.md) | 中文

## 概述

本服务拥有 MobileWork 的默认登录路径。它在 `mobilework-account/default` 下注册 `sim` 授权流程：向手机推送确认，轮询到手机确认或超时，校验用户档案与安装包合法性，最后通过 `ctx.credentials` 提交 v1 grant。

该 token 是 MobileWork/九天凭据，不是 DeepSeek 凭据，绝不会写入 `deepseek-account-platform/default`。`mobilework` Remote namespace 暴露 `getState`、`startSimSignIn`、`cancelSimSignIn`、`probeSession`、`getRemainTokenCount`、`getUsagePageUrl` 和 `signOut`；token、完整手机号和滑块答案都不会离开 Host。

## 目录

- [使用本包](#use-this-package)
- [开发备注](#dev-note)

<a id="use-this-package"></a>

## 使用本包

配置包含完整挂载路径的 `baseUrl` 和 SIM/SMS 专用的 `clientId`，不要使用 OIDC 授权 client ID。默认 bundle 从 `OIDC_BASE_URL`、`MOBILEWORK_SIM_CLIENT_ID`（或 `SMS_CLIENT_ID`）和 `MOBILEWORK_PRODUCT_VERSION`（或 `X_MW_VERSION`）读取；未配置的 profile 仍可加载，但 SIM 登录会立即报告配置错误。

`baseUrl` 是认证 origin 加挂载路径，例如 `http://host:port/mw2yunxi/rbacmgr/api`。本包不消费模型网关地址，该路由由后续集成负责。

推送返回 `4006` 时，调用方会收到滑块挑战，并在重试时提交 `ant` 与 JSON 序列化的 `dog` 轨迹。`302` 会启动每 `pollIntervalMs` 一次的轮询，直到 `waitTimeoutMs` 到期。终止错误、取消或登出都不会写入 grant。

<a id="dev-note"></a>

## 开发备注

SIM 协议是服务端推送加手机确认，并不读取本机 UICC。grant 使用独立 key 与 schema，因为 MobileWork token 的 issuer 和网关契约都与 DeepSeek token 不同。

## 模型体验

无，因为 SIM 账号授权不注册模型上下文或工具；其凭据只影响延后的网关路由。

#### KV Cache effect

无 KV 缓存影响。

## 已知限制与后续工作

- 天爱滑块由账号设置页渲染；本服务接收该组件生成的序列化 `ant`/`dog` 轨迹。
- 启用 `packageLegitimacyEnforce` 时，安装包合法性校验仅在明确拒绝时 fail-closed；后端返回 `5xx` 视为校验服务不可用，记录告警但不阻断登录。
- 模型网关集成留给单独的 moma LLM 方案。
