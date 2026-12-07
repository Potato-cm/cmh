---
kind: upgrade-guide
description: "默认登录路径改为 MobileWork SIM，base bundle 新增 MobileWork 配置键。"
---

# 默认登录改为 MobileWork SIM

[English](guide.md) | 中文

## 变更

base bundle 现在挂载 `@deepseek-ai/dsh-mobilework-account`。账号对话框默认打开 SIM 页签，`accountSignIn.open()` 会启动 SIM 尝试，而不是 DeepSeek 浏览器流程。DeepSeek 浏览器登录仍可通过浏览器页签使用。此变更影响所有已发布 profile（`acp`、`web`、`headless`、`sdk`）以及所有调用 `accountSignIn.open()` 的客户端。

SIM 流程从插件配置读取 `baseUrl`、`clientId` 和 `clientVersion`。base patch 从 `OIDC_BASE_URL`、`MOBILEWORK_SIM_CLIENT_ID`（或 `SMS_CLIENT_ID`）和 `MOBILEWORK_PRODUCT_VERSION`（或 `X_MW_VERSION`）取值。SIM/SMS client ID 不是 OIDC 授权 client ID。变量缺失时应用仍可加载，但 SIM 登录会报告配置错误。

## 迁移

1. 如果部署需要 SIM 登录，请把 `OIDC_BASE_URL` 设为包含挂载路径的完整认证 base，例如 `http://host:port/mw2yunxi/rbacmgr/api`，并把 `MOBILEWORK_SIM_CLIENT_ID` 设为 SIM/SMS client ID（例如 `862399690438881280`）。把 `MOBILEWORK_PRODUCT_VERSION` 设为转发到 `X-MW-Version` 的产品版本；版本不匹配时后端会拒绝。
2. 如果部署只使用 DeepSeek 账号，可不设置这些变量，并使用账号设置中的 DeepSeek 账号入口；SIM 弹窗没有浏览器页签，无需移除插件。
3. 如果自定义 profile 不使用 base bundle，仅在需要 SIM 路径时把 `@deepseek-ai/dsh-mobilework-account` 加入 patch。

打开账号登录对话框即可确认迁移结果：SIM 页签默认选中，已配置的部署无需浏览器窗口即可发送手机确认。
