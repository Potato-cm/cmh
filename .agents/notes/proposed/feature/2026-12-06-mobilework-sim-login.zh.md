# Agent Note: MobileWork SIM 账号登录

Status: proposed

[English](2026-12-06-mobilework-sim-login.md) | 中文

## Problem

dsh 目前通过 DeepSeek PKCE 浏览器流程登录，并把凭据写入 `deepseek-account-platform/default` grant。它没有 SIM 或手机号路径，而 SIM 需要成为默认登录方式。MobileWork/九天是另一套身份和网关，其 token 不能写进 DeepSeek grant。`/home/Admin/Documents/code/mobilework` 下的解包安装是只读参考：研究 `sim-login.mjs`、`sms-login.mjs`、`oidc.mjs`、`model-proxy.mjs` 和 `endpoints.mjs` 只是为了确定 dsh 必须满足的后端契约。真正的改造在 dsh 侧：新增账号服务、扩展 authorization 与 credentials seam、调整默认组合，以及让设置对话框默认打开 SIM。通过该 token 使用 moma LLM 明确不在本方案内，留待后续方案。

## Proposal

在同一个版本中让 SIM 成为默认登录方式，交付 Host 流程、base bundle 挂载和设置页 UI。grant 提交即本变更的终点。用该 token 调 moma LLM 只作为登录成功验证，模型对接另行设计。

### 整体架构

```mermaid
flowchart TD
    U["User<br/>existing"] --> W["Web settings dialog<br/>modified"]
    U --> D["Desktop welcome / workspace<br/>modified"]
    U --> X["accountSignIn.open<br/>existing"]

    subgraph CL["Client / renderer"]
        direction TB
        W --> UI["ui-settings-account<br/>modified: SIM tab, balance card, no DeepSeek button"]
        D --> WS["Welcome SIM page<br/>new"]
        X --> UI
        WS --> SL["SimSlider<br/>new"]
        UI --> SL
        UI --> RPC["ctx.remote.mobilework seam<br/>existing"]
        WS --> IPC["Welcome IPC state/start/cancel/complete<br/>modified"]
    end

    RPC -->|"Remote namespace mobilework"| SVC
    IPC -->|"invoke"| SVC

    subgraph HOST["DSH Host"]
        direction TB
        BUNDLE["bundle/base/cordis.patch.yml<br/>modified: mount service"] --> SVC
        SVC["@deepseek-ai/dsh-mobilework-account<br/>new"] --> PROTO["SIM protocol<br/>new: push / slider / poll / finish"]
        SVC --> GRANT["grant v1<br/>new: mobilework-account/default"]
        SVC --> LIFE["lifecycle Remote<br/>new: probe / balance / usage / logout"]
        SVC --> AUTH["ctx.authorization<br/>existing"]
        SVC --> CRED["ctx.credentials<br/>existing"]
        DS["dsh-deepseek-account<br/>modified: conflict guard"] --> CRED
        CRED --> STORE[("credential store<br/>existing: one identity at a time")]
        DS --> STORE
        GRANT --> STORE
    end

    PROTO -->|"POST /www/auth/login/sim, /result"| MW["MobileWork auth backend<br/>external"]
    PROTO -->|"profile / legitimacy"| MW
    PHONE["Phone<br/>external"] -->|"SIM push confirm"| MW
    LIFE -->|"ping / balance / usage / logout / oauth code"| GATE["MobileWork gateway<br/>external"]

    GRANT -.->|"deferred, not wired here"| MOMA["moma LLM plan<br/>external"]

    style U fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style X fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style RPC fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style AUTH fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style CRED fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style STORE fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style W fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style D fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style UI fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style IPC fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style BUNDLE fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style DS fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style WS fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style SL fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style SVC fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style PROTO fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style GRANT fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style LIFE fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style MW fill:#f5f5f5,stroke:#616161,color:#212121
    style GATE fill:#f5f5f5,stroke:#616161,color:#212121
    style PHONE fill:#f5f5f5,stroke:#616161,color:#212121
    style MOMA fill:#f5f5f5,stroke:#616161,color:#212121
```

架构标记 / 验收图例：

- 绿色 `existing`：必须保持不变的 DSH 既有模块——renderer Remote seam、`ctx.authorization`、`ctx.credentials`、凭据存储，以及 `accountSignIn.open` 入口。
- 橙色 `modified`：对既有 package 的原地改动——Web 与 Desktop 登录入口、`ui-settings-account`、Welcome IPC、base bundle 插件行，以及 `deepseek-account` 的互斥守卫。
- 蓝色 `new`：`@deepseek-ai/dsh-mobilework-account` 服务、SIM 协议、grant schema、生命周期 Remote，以及新增的滑块与欢迎页界面。
- 灰色 `external`：MobileWork 后端、网关、手机与延后的 moma LLM 方案，均不属于 DSH 代码。虚线边表示本变更不把已提交的 token 接入任何请求认证 seam。

### Integration contract

dsh 必须满足以下后端契约，取自 MobileWork 2026.2.4-34。所有 URL 由配置的 `baseUrl` 派生，每个请求超时 15s。

| 步骤 | 契约 | dsh 侧职责 |
|---|---|---|
| 推送 | `POST {base}/www/auth/login/sim`，body `{ cat: phone, ant?, dog? }`，带 `X-MW-Version` | `302` 返回一次性 `state` 并进入轮询；`4006` 返回 `{ id, captcha: { type, backgroundImage, templateImage, ... } }` 用于滑块；响应体可能超过 64 KB，解析上限提升到 256 KB；其他 code 终止并透传后端 message |
| 轮询 | `POST {base}/www/auth/login/sim/result`，body `{ phoneNumber, captcha: 'LOGIN', clientId, clientType, state }` | 每 2s 一次，直到 57s；`302` 继续等待，`200` 返回 `{ token, tokenHead, user }`，其他 code 终止，瞬时错误继续等待 |
| token | `token` 可能是 `Bearer <token>` 或原始 token；`tokenHead` 可能只有 `Bearer ` | 先 trim，再按大小写不敏感剥离 `Bearer ` 前缀存储，同时保留原始值和 tokenHead 作为 Authorization 候选；不要把 `tokenHead` 拼进存储 token |
| 收尾 | `GET {base}/gm/user/mw/info`、`POST {base}/gm/user/mw/info`、`POST {base}/ota/management/api/v1/webversion/available` | 明文档案需要 Authorization 且失败即阻断；加密档案 best-effort；合法性校验复用已接受的 Authorization，接受 `0` 或 `200`，beta 用户跳过，`5xx` 视为服务不可用而放行，只有明确拒绝才阻断；`/gm/client/ping` 只作心跳 |
| token 验证 | `{gatewayOrigin}/llm/v1/chat/completions` | 本方案不实现。提交的 token 可在后续 moma LLM 方案中作为登录成功验证 |

dsh 不复制 MobileWork 源码，而是在自己的 seam 中实现这份契约。

### baseUrl configuration

MobileWork 不硬编码 base URL：`oidc.mjs:250-288` 的 `getOidcBaseUrl()` 先读 `process.env.OIDC_BASE_URL`，再回落 env 文件；未配置返回 `null`，绝不使用内置地址。本机实际配置是 `/opt/MobileWork/resources/.env.demo.local`，文件头（1-7 行）说明它是复制进安装包的 prod 基线。第 12 行把 `OIDC_BASE_URL` 设为 `http://172.16.251.159:9070/mw2yunxi/rbacmgr/api`，这是包含 rbacmgr 挂载路径的登录 base。第 35 行把 `CMCC_BASE` 设为 `http://172.16.251.159:9070`，这是网关 origin；`endpoints.mjs:161-172` 的 `gatewayOrigin()` 优先 `CMCC_BASE`，回落到 `OIDC_BASE_URL` 的 origin，`endpoints.mjs:174-178` 的 `llmGatewayBaseUrl()` 再追加 `/llm/v1`。

`app/electron/` 下的开发候选文件按 `demo-env.mjs:94-105` 选择：`MOBILEWORK_ENV=prod` 时依次为 `.env.prod.local` → `.env.prod` → `.env.demo.local`；否则为 `.env.uat.local` → `.env.uat`；打包构建最后读取 `process.resourcesPath/.env.demo.local`。`process.env` 覆盖文件值；`oidc.mjs:253` 用 `||`，`endpoints.mjs:83-87` 用 `??`。没有命令行参数或远端配置服务提供这些 URL。

dsh 必须把两个字段分开并由配置提供，不能复制成常量：`baseUrl` 是完整的 `OIDC_BASE_URL`，包含 `/mw2yunxi/rbacmgr/api`；`gatewayBaseUrl` 留给后续 moma LLM 方案，本变更不消费它。配置缺失时明确失败，不回退到默认地址。`~/.mobilework/config/providers.jsonc` 指向本地代理 `http://127.0.0.1:33239/p/...`，不是上游配置源。

### Interface interaction

默认路径从 SIM 页签开始。图在 grant 提交处结束，token 消费延后。

```mermaid
sequenceDiagram
    actor U as User
    participant C as dsh Client
    participant H as mobilework-account
    participant A as ctx.authorization
    participant K as ctx.credentials
    participant B as MobileWork auth backend
    participant P as Phone

    U->>C: Open sign-in (SIM is default)
    C->>H: startSimSignIn(phone)
    H->>A: begin(key=mobilework-account/default, method=sim)
    A->>H: run(session)
    H->>B: POST /www/auth/login/sim {cat: phone}
    alt slider required
        B-->>H: 4006 {id, captcha}
        H-->>C: slider challenge
        U->>C: Release slider
        C->>H: startSimSignIn(phone, ant, dog)
        Note over C: Login button counts down 60s, a later click retries manually
        H->>B: POST /www/auth/login/sim {cat, ant, dog}
        B-->>H: 302 state
    else push accepted
        B-->>H: 302 state
    end
    loop every 2s until 57s deadline
        H->>B: POST /www/auth/login/sim/result {phoneNumber, clientId, clientType, state}
        alt waiting for phone
            B-->>H: 302
        else transient error
            B-->>H: timeout / network error
        else phone confirmed
            P-->>B: Confirm SIM push
            B-->>H: 200 {token, tokenHead, user}
        end
    end
    opt user cancels or leaves SIM tab
        U->>C: Cancel / switch tab
        C->>H: cancelSimSignIn()
        H->>A: cancel(key)
        Note over H,B: abort poll, no credential written
    end
    H->>B: GET/POST /gm/user/mw/info
    H->>B: POST /ota/management/api/v1/webversion/available
    alt finish fails
        B-->>H: error
        H-->>C: failed, no credential written
    else finish succeeds
        H->>K: session.commit grant v1
        A-->>H: settled authorized
        H-->>C: getState succeeded
        C->>C: Publish mobileworkUser and close the dialog
        Note over C,K: grant committed, token consumption deferred
    end
```

### dsh package changes

| 区域 | 文件 | 改造 |
|---|---|---|
| 新增服务 | `packages/account/mobilework-account/package.json`、`tsconfig.json`、`src/types.ts`、`src/protocol.ts`、`src/index.ts` | 拥有 SIM 协议、grant payload、Remote 状态、探活、登出、余额与用量页 URL；配置 Schema 内联在 `src/index.ts` |
| 账户生命周期协议 | `src/protocol.ts`、`tests/sim.spec.ts` | `probeSession`、`remoteLogout`、`getRemainTokenCount`、`getUsagePageUrl`，带各自超时 |
| 账户 UI | `ui-settings-account/src/client/{AccountMenu.tsx,AccountMenu.module.css,formatBalance.ts,sim-contract.ts,index.ts,locales.ts}`、`tests/{account,sign-in-dialog}.client.spec.tsx` | 余额卡片、`万Token` 格式化、刷新、用量页跳转、本地化失败文案 |
| 菜单表面 | `ui-primitives/src/client/{Menu.tsx,Menu.module.css}` | 新增 `header` 插槽，将账户卡片固定在滚动菜单行之上 |
| Liveshare 策略 | `experimental/liveshare/src/endpoint-classification.ts` | 将三个新增 `mobilework/*` 端点归类为 `owner-only` |
| 默认组合 | `packages/bundle/base/cordis.patch.yml`、`packages/bundle/base/package.json` | 挂载服务使所有已发布 profile 获得 SIM，并注入 `oidcClientId` |
| 设置页 UI | `packages/client/ui-settings-account/src/client/index.ts`、`SignInDialog.tsx`、`SimSlider.tsx`、`SignInDialog.module.css`、`AccountAvatar.tsx`、`AccountMenu.tsx`、`AccountSection.tsx`、`locales.ts`、`locales/onboarding.ts`、`AccountOnboarding.tsx` | 增加 SIM 弹窗、手机号输入、可见天爱滑块、按钮读秒、红色拒绝提示条、侧栏身份与启动恢复；从 SIM 弹窗移除 DeepSeek 账号按钮 |
| 路径与文档 | `tsconfig.base.json`、`docs/capability-seams.md`、subsystem 页、包 README、upgrade guide | 重新生成路径，记录新 seam 与默认组合变更 |

新服务遵循 Service 类默认导出约定。添加后运行 `pnpm run gen-tsconfig-paths`。`llm-mobilework-account`、`deepseek-auth` 改造、封闭联合消费方更新与模型目录工作均不在本方案内，属于后续 moma LLM 方案。

### 模块改动汇总

| 模块 | 改动点 | 支撑的功能点 |
|---|---|---|
| `@deepseek-ai/dsh-mobilework-account`（新增） | Host 服务，namespace `mobilework`；以 `mobilework-account/default` 为 key、`sim` 为 method 注册 `registerFlow`；七个 `@Remote` 方法（`getState`、`startSimSignIn`、`cancelSimSignIn`、`probeSession`、`getRemainTokenCount`、`getUsagePageUrl`、`signOut`）；v1 grant 带可选已接受 `authorization`；`SimProtocolError`、256 KB 响应上限、push/`4006`/poll/finish/ping/logout/balance/oauth-code/usage 端点；14 个校验过的配置字段；类 CAS 的 `clearGrantIfCurrent(token)` | SIM 默认登录全链路、会话生命周期、身份互斥，且 token 与滑块答案不进 renderer |
| `@deepseek-ai/dsh-deepseek-account` | `startSignIn` 检查配置驱动的 `conflictingCredentialKeys`；`SignInErrorCode` 增加 `conflict` | DeepSeek 侧的反向互斥，且不依赖 MobileWork 模块 |
| `@deepseek-ai/dsh-api-remotes` | 导入并挂载 `mobileworkRemote`，re-export 其类型 | 所有客户端获得类型化 `ctx.remote.mobilework` |
| `packages/bundle/base` | 新增 `mobilework-account` 插件行，配置由环境变量注入；新增裸插件依赖 | 所有已发布 profile 默认挂载 SIM |
| `apps/desktop` | `welcome-sim.ts` 统一拥有 SIM IPC 通道、后端接口与操作；`completeSimSignIn: enterWorkspace`；`WelcomePage` 的 `sim` 页复用 `sim-ui.ts` 叶子导出；八语新增 `welcomeSimSignIn` | 工作区前完成 SIM 登录，SIM 接线内聚在单一模块 |
| `@deepseek-ai/dsh-client-ui-settings-account` | `mobilework.ts` 统一拥有 Remote 访问、恢复/探活/过期、余额在途合并与 SIM 操作，仅通过快照 patch 与插件交互；`sim-ui.ts` 作为 `SimSlider` 与字典的叶子导出；`simBalanceUnit` 归 locale 所有；账号插件保持薄消费方 | 设置页登录入口、侧栏身份与余额、过期身份重置，且 DeepSeek 流程不内嵌 MobileWork 行为 |
| `@deepseek-ai/dsh-client-ui-primitives` | `Menu.header` 插槽，在滚动区之上渲染 | 账户卡片固定在菜单行上方 |
| `@deepseek-ai/dsh-liveshare` | 七个 `mobilework/*` 端点归类 `owner-only` | 新 Remote 的权限边界 |
| 生成器、目录与文档 | `api-catalog.ts`、subsystem 页面、配置目录、文档图、README 白名单、包清单与升级指南 | 新服务可被发现，默认组合变更可审计 |
| 构建支撑 | `tsconfig.base.json` 路径、`tsconfig.host.json` 引用、`pnpm-lock.yaml` link 条目、各包依赖 | source plane 解析与 Host 编译 |

### Desktop welcome sign-in

Desktop 工作区已通过 `@dsh/default` 挂载 SIM 服务和账号 UI，`dshDesktop` 在工作区内也能访问同一套 Remote namespace。Desktop 独有的缺口是工作区之前的欢迎窗口：它的 renderer 与 IPC 桥和账号设置页相互独立。方案是在欢迎入口页增加 SIM 入口，并新增独立 SIM 页面，复用 `ui-settings-account` 的 `SimSlider` 与账号语言字典。欢迎页沿用与设置弹窗一致的交互契约：手机号输入、释放滑块发起验证、登录按钮 60 秒读秒、手动重试、红色拒绝横条，以及成功后进入工作区。

欢迎 IPC 增加 state/start/cancel/complete 通道；欢迎后端通过既有通用 `invoke` 把 state/start/cancel 转发到 `mobilework/getState`、`mobilework/startSimSignIn` 与 `mobilework/cancelSimSignIn`。`complete` 通道由主进程本地处理：`completeSimSignIn` 调用 `enterWorkspace`，不调用 `mobilework/signOut`。欢迎窗口未进入工作区就关闭时，取消仍在途的 SIM 尝试。Desktop Host 配置继续通过 `OIDC_BASE_URL`、`MOBILEWORK_SIM_CLIENT_ID`、`MOBILEWORK_PRODUCT_VERSION` 由环境注入，与 Web 一致；renderer 不硬编码凭据或后端地址。

### Authorization flow in dsh

`mobilework-account` 通过 `ctx.authorization.registerFlow` 注册流程，key 为 `credentialKey('mobilework-account', 'default')`，只有一个 `sim` method。因此 `ctx.authorization.begin()` 不传 method 时默认选中 SIM，UI 主登录动作仍显式传 `method: 'sim'`。浏览器页签启动的是已有 DeepSeek 账号流程及其独立 key，不是 MobileWork flow 的 method。流程的 `run(session)` 发起推送，通过服务状态发布阶段变化供 UI 渲染滑块挑战，用 `AbortSignal.any([session.signal, deadline.signal])` 等待，并仅在用户档案与合法性校验通过后用 v1 grant 调用 `session.commit()`。流程不保留模块级单例保存当前轮询；服务对每个凭据 key 最多拥有一个在途尝试，取消通过 `session.signal` 与 `ctx.authorization.cancel(key)` 可观察。

grant payload 为 `{ version: 1, token, issuer, user? }`，使用独立 zod schema。它不能写入 `deepseek-account-platform/default`，后者的 schema 与 issuer 规则会拒绝或删除该记录。收尾时依次尝试 `Bearer <normalized>`、原始 token 值和 `<tokenHead> <normalized>` 三种 Authorization 头读取明文档案，并把被接受的头复用到加密档案 POST 和合法性校验。日志只记录脱敏手机号、state 长度、被接受的头候选序号与合法性告警 code；token、完整手机号与滑块答案不进入日志或 Remote 视图。

### Account lifecycle and balance

会话保活使用 `GET ${OIDC_BASE_URL}/gm/client/ping`，携带 `X-MW-Version` 与 `finishLogin()` 接受的那个 Authorization 候选。被接受的候选必须随 grant 一起保存（或从 `token`/`tokenHead` 重新推导），供 `probeSession()`、`getRemainTokenCount()`、`getUsagePageUrl()` 和 `remoteLogout()` 复用；仅写死 `Bearer <token>` 不够，因为登录阶段有意接受原始与组合形态的请求头。新增 Remote `probeSession()`：业务码 `200` 返回 `active`，HTTP `401/403` 或非成功业务码返回 `expired`，网络错误或 `5xx` 返回 `unknown`。只有 `expired` 清除本地 grant；`unknown` 保留会话，避免短暂后端故障销毁可用凭据。周期探活清除 grant 后必须让 renderer 能观察到变化，从而清除 `AccountSnapshot.mobileworkUser`、`mobileworkBalance` 与 `mobileworkBalanceStatus` 并显示登录提示。客户端订阅已被转发的 `credentials/record-updated` Remote 事件并重新读取 `mobilework.getState()`；用户身份缺失时清空这三个快照字段与余额卡片。显式 `probeSession()` RPC 返回 `expired` 时采用同样的前端清理。没有该观察机制时，侧栏会保留过期登录态直到整页刷新。启动恢复先从 `getState()` 发布 `mobileworkUser`，再触发一次性 `probeSession()`；返回 `expired` 时走与周期探活相同的过期路径。`sessionProbeIntervalMs` 作为可配置字段控制应用运行期间周期探活，`sessionProbeTimeoutMs`、`logoutTimeoutMs` 与 `balanceTimeoutMs` 也必须是经过校验的配置字段，而不是插件内硬编码常量。

登出在现有本地 `signOut()` 删除 `mobilework-account/default` 之前，best-effort 调用 `GET ${OIDC_BASE_URL}/gm/user/logout?access_token=<access token>` 做服务端失效。远端失败、超时或非 2xx 都不能阻断本地清理。完整 URL 与 token 不进入日志，只记录脱敏状态或错误类别。Web 与 Desktop 继续调用同一个 `mobilework/signOut` RPC，因此这是 Host 行为增强，不改变 renderer 契约。

余额使用 `POST ${origin}/mw2yunxi/tokensmgr/api/tokensCheck/getRemainTokenCount`，带 `Authorization: Bearer <token>`、`Accept: application/json`、`Content-Type: application/json`，body 为 `{}`。新增 Remote `getRemainTokenCount()`：只接受业务码 `200`，从 `data` 解析有限数字或数字字符串，返回 client-safe 判别联合且不把异常抛进 renderer：有效响应返回 `{ ok: true, balance: number | null }`（只有 `data` 缺失或非数字时 `balance: null`），传输或业务失败返回 `{ ok: false, error: string }`。renderer 在 `ok: false` 时显示“余额不可用”文案，刷新按钮保持可用。UI 将返回值除以 `10000`，保留两位小数并加千分位，与 MobileWork 的 `万Token` 展示一致；请求超时使用可配置的 `balanceTimeoutMs`。

用量页跳转先调用 `POST ${OIDC_BASE_URL}/gm/oauth/code`，携带 PKCE 字段（`response_type`、`client_id`、`state`、`nonce`、`target: WEB`、`code_challenge`、`code_challenge_method: S256`，以及可选 `redirect_uri`）。后端响应只返回 `code`、`grant_type` 和 `state`，**不返回** `code_verifier`；`code_verifier` 必须是本地生成的 PKCE verifier，其 SHA-256 已作为 `code_challenge` 发送。Remote 拼接 `${origin}/mw2yunxi/bbsweb/#/agentCenter/myUsage?state=...&code_verifier=...&code=...&grant_type=...&platform=mobilework`，缺少 `code`/`state`/`grant_type` 视为无效响应。新增 Remote `getUsagePageUrl()` 只返回 URL，不负责打开。Web 在点击处理器中同步打开空白窗口（`await` 之后再 `window.open` 会被浏览器拦截），写入返回的 URL 到 `popup.location.href`，清空 `popup.opener`，失败时用本地化 toast 关闭并提示；Desktop 保留主进程外链 seam。`oidcClientId` 是显式配置字段，优先 `MOBILEWORK_OIDC_CLIENT_ID`，可文档化回落 `MOBILEWORK_SIM_CLIENT_ID`。

`AccountSnapshot` 增加 `mobileworkBalance` 与 `mobileworkBalanceStatus`。左下角“更多”菜单顶部展示账户卡片：姓氏头像、登录名、带刷新动作的余额行，以及点击后跳转用量页的余额数值。余额失败显示本地化不可用状态，不影响登出和其他菜单操作。

### Deferred model integration

本变更不修改 `DeepSeekAuthKind`、`deepseek-auth`、web 搜索或语音消费方，也不新增 LLM provider。服务可以为后续方案暴露 `resolveRequestCredential(endpoint)`，但本变更不把它接入任何请求认证 seam。登录成功以已提交的 grant 为准，并可在后续 moma LLM 方案中通过 token 验证。

### 身份互斥

DeepSeek 与 MobileWork 凭证互斥：同一时间只允许一个身份登录。两个 Host 服务在启动授权流程前都检查对方的凭证——存在 MobileWork grant 时 `deepseek-account.startSignIn()` 抛 `PlatformAuthError('conflict')`，存在 DeepSeek grant 时 `mobilework-account.startSimSignIn()` 返回 `conflict` 失败视图。renderer 禁用另一个登录入口，并显示本地化的 `conflict` / `simConflict` 文案。切换身份必须先登出当前身份；登出只清除当前服务的 grant。

### Default login UI in dsh

Host 服务暴露自己的 namespace 下的 Remote 方法 `startSimSignIn`、`cancelSimSignIn`、`getState`、`signOut`、`probeSession`、`getRemainTokenCount` 和 `getUsagePageUrl`；客户端每次调用时从 `getState()` 读取最新尝试状态。`startSimSignIn` 提交手机号，首次返回滑块挑战，重试时接受 `ant`/`dogJson`，并轮询到终态。跨插件的 `accountSignIn.open()` 也默认打开 SIM。视图使用服务的 `MobileworkView` 投影，新增文案进入 `src/client/locales.ts` 的全部八种字典并配对 README 元数据。

SIM 弹窗是设置对话框里唯一的登录界面：没有 DeepSeek 账号按钮，主按钮文案为“登录”。输入手机号后先发起推送；后端返回 `4006` 时，`SimSlider.tsx` 在图形下方用独立轨道展示滑块。释放鼠标即计算 `ant` id 与 `dog` 轨迹，并立刻携带挑战调用 `startSimSignIn`。手机验证随即开始，主按钮进入 60 秒读秒；读秒结束后按钮恢复为可用的“登录”，等待用户手动点击，不会自动重试。后端拒绝时以红色横条展示脱敏后的后端 message。

登录成功后弹窗立即关闭并返回主页面。客户端把返回的 `MobileworkView.user` 写入 `AccountSnapshot.mobileworkUser`；左下角“更多”显示 `realName` 或 `userName`，头像使用该名字的第一个字。弹窗内部不再渲染成功信息区。启动时客户端调用 `mobilework.getState()`，从 Host 已保存的 grant 恢复 `mobileworkUser`，所以浏览器刷新后仍保持可见登录态。只有 MobileWork 身份时，“登出”调用 `mobilework.signOut()` 并同时清理快照与 Host grant。DeepSeek 与 MobileWork 两种 grant 并存时，必须在实现前明确单个“登出”动作移除哪个身份（或两个都移除），并让当前的 `profileLabel ?? mobileworkLabel` 回退逻辑有对应决策与验收用例。设置页侧栏不再渲染远端 `ConnectionIndicator` 的“重新连接中”提示。

### Composition and configuration in dsh

服务插件挂载到 `packages/bundle/base/cordis.patch.yml`，其裸插件名加入 `packages/bundle/base/package.json` 的 dependencies，因此 `acp`、`web`、`headless`、`sdk` profile 都默认获得 SIM。不需要可选 bundle 或 product-policy 例外。改变默认组合是外部可感知变更，需要在同一变更中提供 upgrade guide。部署可变项都是来自 `cordis.yml` 的校验后插件配置字段：`baseUrl`、`clientId`、`clientType`、`clientVersion`、`pollIntervalMs`、`waitTimeoutMs`、`requestTimeoutMs`、`packageLegitimacyEnforce`、`oidcClientId`、`usageRedirectUri`、`sessionProbeIntervalMs`、`sessionProbeTimeoutMs`、`logoutTimeoutMs` 和 `balanceTimeoutMs`。`oidcClientId` 优先 `MOBILEWORK_OIDC_CLIENT_ID`，回落 `MOBILEWORK_SIM_CLIENT_ID`，再回落 `SMS_CLIENT_ID`；`clientId` 接受 `MOBILEWORK_SIM_CLIENT_ID` 或 `SMS_CLIENT_ID`，`clientVersion` 接受 `MOBILEWORK_PRODUCT_VERSION` 或 `X_MW_VERSION`。缺少 `oidcClientId` 时用量页 RPC 明确报错。`sim` 是固定的产品默认值，不是可调项。

### Session and verification in dsh

登录方式本身不增加模型可见输入，因此 `SESSION_FORMAT_VERSION` 保持不变。测试覆盖推送码、对象形 `4006` captcha 解析、token 归一与 Authorization 候选、合法性 `0`/`200`/`5xx`/明确拒绝及 beta 跳过、轮询终态与瞬态、超时与取消、grant 拒绝以及默认 method/页签。客户端测试覆盖滑块指针拖拽与轨迹生成、释放即验证、60 秒按钮读秒与手动重试、红色拒绝横条、成功后关闭弹窗、侧栏姓名/首字头像和启动身份恢复。每个新产品可见插件都要有 REAL-composition 测试；已发布 profile 测试断言 SIM 默认挂载，UI 补充英文与中文组件快照。用 moma LLM 验证 token 属于后续方案，本变更不测试。

## Alternatives considered

**复用 DeepSeek 账号流程与 grant key。** 这样可以少建一个服务，但 MobileWork token 的 issuer、网关请求头和用户档案契约都不同。写入 `deepseek-account-platform/default` 会触发 schema 与 issuer 校验失败，把浏览器 method 重载又会隐藏两套身份系统。

**把 MobileWork Electron IPC 代码复制进 dsh。** `sim-login.mjs` 依赖它自己的 logger、OTel fetch 封装、SM4 会话存储和 renderer preload。dsh 的 seam 边界不同，也没有渲染层滑块源码，逐字复制无法在此组装或测试。

**读取本机 SIM 卡或 telephony API。** 上游协议是向手机推送并等待确认，并不读取 UICC。原生 SIM 访问会是另一个功能，且无法与后端互通。

**把插件留在可选 bundle。** 这会让 SIM 成为选择性附加项。需求是默认登录路径，因此服务应进入 base bundle；可选 bundle 会让浏览器登录继续作为默认。

**保持 DeepSeek 浏览器登录为默认，只把 SIM 作为第二个页签。** 这样保留现有行为，但与默认方式的要求矛盾。浏览器 method 仍保留，但 SIM 拥有主登录动作和初始选中的页签。

**在本变更里把 grant 接入 `deepseek-auth` 并新增 LLM provider。** 这样 token 立即可用，但模型对接已明确延后到单独的 moma LLM 方案。现在做会迫使 kind 联合和封闭联合消费方在模型路由尚未设计时先行改动。

## Acceptance criteria

- 整体架构图保留 `existing`/`modified`/`new`/`external` 验收标记，且中英文版本使用逐字一致的 Mermaid 代码块。
- SIM 尝试能处理推送 `302`、推送 `4006`、轮询 `302` 后 `200`、明确拒绝码、超时、取消和瞬时网络错误；取消时不创建会话。
- 归一后的 token 只在 `mobilework-account/default` 下以合法 v1 grant 提交，DeepSeek grant 不受影响。
- `ctx.authorization.begin()` 不传 method 时选中 `sim`，UI 默认打开 SIM 页签，主登录动作启动 SIM 尝试。
- 服务插件通过 base bundle 出现在每个已发布 profile 中，`verify-product-use` 无需策略例外即通过，且有 upgrade guide 记录默认组合变更。
- 不修改 `DeepSeekAuthKind`、`deepseek-auth`、web 或语音消费方，也不新增 LLM provider 包；DeepSeek 浏览器登录作为回退仍可用。
- 日志与 Remote 视图不包含完整手机号、滑块答案或 token；用户档案或合法性校验失败时阻断登录。
- 设置页保持八种语言同步，并通过 `verify-client-ui-i18n` 与翻译配对检查。
- 释放滑块立即发起手机验证；登录按钮显示 60 秒读秒，结束后等待手动点击，不自动重试；SIM 弹窗中不出现 DeepSeek 账号按钮。
- 登录成功后关闭弹窗，并在“更多”显示登录名字与首字头像；浏览器刷新后通过 `mobilework.getState()` 仍保持可见登录态；`signOut()` 同时清理快照与 Host grant。
- 合法性校验复用已接受的 Authorization，后端 `5xx` 作为服务不可用放行，明确拒绝仍阻断；设置页侧栏不再渲染重新连接提示。
- Desktop 欢迎页在工作区之前提供同样的 SIM 流程，复用滑块组件与账号语言字典，通过 Welcome IPC 转发 state/start/cancel/complete，成功后进入工作区，并在启动时把已有 MobileWork grant 视为已登录。
- 启动与周期 `probeSession()` 区分 `active`、`expired`、`unknown`；只有 `expired` 清除 grant，`unknown` 保留会话。`expired` 时删除 grant，`credentials/record-updated` 监听器让 renderer 清除 `mobileworkUser`、`mobileworkBalance`、`mobileworkBalanceStatus` 并显示登录提示。
- 保活、余额、用量页 URL 与登出请求复用登录时被接受的 Authorization 候选；仅写死 `Bearer <token>` 不够。
- `signOut()` 调用 best-effort 远端登出且不记录 token，并始终删除本地 grant；余额与用量页 URL 留在 Host，不向 renderer 暴露 token。DeepSeek 与 MobileWork grant 并存时，文档化的登出身份策略要有验收用例覆盖。
- 用量页 `code_verifier` 来自本地生成的 PKCE verifier，绝不取自 `/gm/oauth/code` 响应；Web 在点击处理器中同步分配弹窗，避免被浏览器拦截。
- “更多”账户卡片显示本地化的 `万Token` 余额、支持刷新，点击余额打开配置的“我的用量”页面；`ok: false` 显示不可用文案且刷新按钮保持可用。

## Risks

把 MobileWork 服务纳入 base bundle 会改变每个已发布 profile，并使 SIM 成为新用户看到的第一个登录方式。既有 DeepSeek 用户仍可通过各自入口使用 DeepSeek 专属路由，但设置页 SIM 弹窗有意不提供浏览器回退；这个产品决策必须在 upgrade guide 中保持可见。

天爱滑块已在账号设置页中实现，`4006` 分支不再依赖外部验证码 provider；其拖拽轨迹必须持续匹配后端期望的 `dog` 结构。安装包合法性校验绑定 MobileWork 客户端版本，并要求已接受的 Authorization；dsh 不是 MobileWork 安装包，因此明确拒绝仍会阻断登录，而 `5xx` 会记录告警并放行，当作后端故障处理。这避免后端故障让已通过 token 与档案校验的客户端无法登录，但也意味着临时 5xx 不代表安装包已通过校验。

best-effort 登出与 `unknown` 探活策略有意优先可用性而非即时失效：远端登出失败或探活 `5xx` 会把本地可用凭据保留到下一次明确 `expired` 或用户主动登出。余额与用量页新增两次带认证的后端请求，其 URL 和响应不得携带 token 入日志；`万Token` 的除数是展示契约的一部分，不是本地临时猜测。

提交的 token 在 moma LLM 方案落地前没有运行时消费方，因此本变更建立身份，但无法验证端到端产品价值。验证只能依赖 grant 与延后的 token 检查；后续方案必须先定义 kind、请求头和模型路由，才能在生产中使用该 token。
