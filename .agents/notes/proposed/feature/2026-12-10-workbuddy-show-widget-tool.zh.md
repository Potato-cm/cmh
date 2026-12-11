# Agent Note: Port WorkBuddy inline HTML/SVG widgets through a show_widget tool

Status: proposed

[English](2026-12-10-workbuddy-show-widget-tool.md) | 中文

本提案新增两个面向模型的工具 `widget_guidelines` 和 `show_widget`，以及一个客户端工具视图，把模型生成的 HTML/SVG 渲染在沙箱 iframe 中。所有 widget 专用协议工作都留在新增的两个包内：`@deepseek-ai/dsh-tool-show-widget` 与 `@deepseek-ai/dsh-client-ui-show-widget`。agent loop、`SessionEventMap`、Markdown renderer、fence slot 和文件交付工具保持不变。本提案只移植 WorkBuddy 的 widget 路径；Markdown 呈现优化与文件产物卡片是独立工作。

## Problem

WorkBuddy 对 assistant 内容有三条输出路径：普通文本走 Markdown，`show_widget` 走内联 HTML/SVG 块，`present_files` 走文件卡片。DSH 已有第一条和第三条，缺少模型驱动的内联 HTML/SVG 路径，需要布局、交互或插画的视觉输出只能退回 Markdown 文本，或变成用户需要单独打开的文件。

基于 fence 的视觉层可以把 widget 放在正文位置，但无法携带工具调用身份、执行状态、结构化失败或重试路径，其 payload 也只在客户端渲染时校验。WorkBuddy 的 widget converter 读取 `tool.status`、`tool.id`、`args`、`result` 和抽取出的错误；这些状态正是生成式视觉内容可恢复的原因。因此工具路径是完整移植的稳定接缝。

完整对齐还不止"把 HTML 放进 iframe"。WorkBuddy 通过 18 类 `widget:*` postMessage 驱动更新、主题变化、尺寸协商、截图、链接打开、文字选择和 widget 向会话发消息。DSH 必须实现这些语义，同时不能让模型生成的 markup 获得宿主文档访问权。

```mermaid
flowchart TD
    M["Model tool call: show_widget<br/>external"] --> TC["ctx.tools.register(defineTool)<br/>new: two tools"]
    GT["widget_guidelines tool<br/>new"] --> M
    TC -->|"tool/call + tool/result(meta)"| SL["Session Log<br/>existing"]
    SL --> TV["tool.call.toolview key='show_widget'<br/>new"]
    TV --> IF["Sandbox iframe + message bridge<br/>new"]
    IF --> TH["dsh theme tokens<br/>existing"]
    IF --> SC["[data-conversation-scroll]<br/>existing"]
    IF --> RP["ctx.remote.prompt<br/>existing"]
    SP["ctx.systemPrompt.section visualizer:tool<br/>new"] --> M
    BUNDLE["opt-in overlay plugin row<br/>modified"] --> TC
    BUNDLE --> TV
    AL["AgentLoop<br/>existing"] --> TC
    AL --> SL
    SL -->|"session/event"| CL["Web / Desktop Client<br/>existing"]

    style M fill:#f5f5f5,stroke:#616161,color:#212121
    style AL fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style SL fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style TH fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style SC fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style RP fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style CL fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style BUNDLE fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style TC fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style GT fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style TV fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style IF fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style SP fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
```

图例：绿色 `existing` 模块保持不变；橙色 `modified` 标记唯一组合改动，即一条 opt-in overlay 插件行；蓝色 `new` 标记只在两个新包内新增的行为；灰色 `external` 标记模型工具调用。

## Proposal

新增两个实验包：`@deepseek-ai/dsh-tool-show-widget` 承载 Host 工具与提示词规范，`@deepseek-ai/dsh-client-ui-show-widget` 承载渲染。Host 包通过 `ctx.tools.register(defineTool(...))` 注册两个工具，并贡献一个 `ctx.systemPrompt.section`。`widget_guidelines` 是只读 setup 工具：校验 `modules` allowlist 并返回组合后的指导文本。`show_widget` 接受原始 HTML/SVG 片段并驱动渲染。Client 包注册一个以 `show_widget` 为 key 的 `tool.call.toolview` 条目，拥有沙箱 iframe，实现消息桥。

渲染工具接受 `code`、可选 `title` 和可选 `loadingMessages`。`code` 是 HTML 或 SVG 片段；协议不区分 HTML 与 SVG，因为 SVG 片段可以直接在 HTML 文档中渲染。Host 在执行前校验 schema 和配置上限。非法或超限参数抛出结构化工具错误，让模型可以修正并重试。`tool/call.arguments` 是 `code` 的唯一事实来源；`tool/result.meta` 只承载解析后的呈现事实，如 `schemaVersion`、`title`、`loadingMessages` 和 `bytes`。

Client 以 `key: 'show_widget'` 注册工具视图；未认领或格式错误的调用回退到通用工具行。iframe 使用 `sandbox="allow-scripts"`，不包含 `allow-same-origin`、`allow-top-navigation` 或 `allow-popups`。其 CSP 固定为 `default-src 'none'`、`script-src 'unsafe-inline'`、`style-src 'unsafe-inline'`、`img-src data: blob:`、`connect-src 'none'` 和 `font-src 'none'`。Host 将本地内置的 `Chart.js 4.4.1` UMD 源码作为可信内联 `<script>` 注入 `srcDoc`，位置在 widget 代码之前；不接受任何外链脚本 URL。每条消息只有在检查 `event.source === iframe.contentWindow` 并在 wire 边界收窄 payload 后才被接受。

## Compatibility boundary

没有改动触碰 `AgentLoop`、`LlmRuntime`、`assistant/message`、`tool/call`、`tool/result`、`SessionEventMap`、`SESSION_FORMAT_VERSION`、provider/model 投影、provider/model 路由、Web RPC 契约或 `dsh --profile` 启动语义。现有 `present` 工具继续独占文件交付；fence slot 继续独占 Markdown 内部 layer 分派。

唯一组合改动是一条 opt-in overlay 插件行。提案阶段标准 profile 不挂载该包。插件通过 `ctx.effect()` 注册，并由 Cordis 生命周期卸载。运行时文案走 typed locale 字典；UI 结构遵循 client UI 设计审阅门禁。

模型可见输入保持可重建：工具参数和结果持久化在 `tool/call` 与 `tool/result` 中，包括 `widget_guidelines` 返回的指导文本。W0 确认浏览器 prompt 路径使用 Host 构造的 `user-rpc` source，不能附加任意 widget source。因此 widget 专属来源标签延期，`sendMessage` 不在当前切片内；不新增静默客户端旁路。

## Tool and payload contract

`widget_guidelines(modules)` 接受字符串或数组，并归一化为 allowlist：`diagram`、`mockup`、`interactive`、`chart` 和 `art`。它返回组合后的指导文本：核心设计系统、色板、SVG 设置或 UI 组件，以及各 module 专属规则。它不渲染、不写会话事件、不需要客户端视图。与 WorkBuddy 一样，它是模型不得向用户叙述的内部 setup 步骤。

`show_widget` 的 payload 字段：

| 字段 | 归属 | 契约 |
|---|---|---|
| `code` | 模型 | HTML 或 SVG 片段，在工具边界校验；事实来源是 `tool/call.arguments` |
| `title` | 模型 | 简短显示标题，校验后复制到 `tool/result.meta` |
| `loadingMessages` | 模型 | 有上限的字符串列表，在 widget settle 前显示 |
| `schemaVersion` | Host | 用于重放时防御性收窄 meta 的版本标签 |
| `bytes` | Host | 实测 payload 大小，用于上限与诊断 |
| `accepted` | Host | 面向模型的结果事实；markup 本身保留在调用参数中 |

配置字段是 `maxCodeBytes`、`maxTitleLength`、`maxLoadingMessages`、`maxFrameHeight` 和 `captureTimeoutMs`。CSP 规则与 sandbox flags 是安全不变量，不进入配置。

DSH 只在参数完整后分派工具。因此本提案不声称 `update` 具有真正的模型流式能力：Host 将已校验片段按上限分块播放，播放结束时发送 `finalize`。这保留了视觉行为，同时不发明新的部分工具参数 wire 格式。

## Prompt and guidance tool

名为 `visualizer:tool` 的 system section 移植 WorkBuddy `<instructions_for_visualizer>` 的触发规则：显式视觉动词、主动触发的教学与架构场景、规格式名词短语、多个 widget 之间必须有散文、主题感知设计、不暴露内部机制。它要求模型在第一次 `show_widget` 前调用 `widget_guidelines`，并在用户需要单独文件时改用 `present`。

WorkBuddy 的 `widget_guidelines(modules)` 是只读 setup 工具，别名 `read_me`。本提案保留这个契约，而不是把指导搬进 SKILL.md：module 名称在工具 schema 中校验，返回文本持久化在 `tool/result` 中，模型看到的是同样的两步调用序列。SKILL.md 会增加 skill 发现步骤，并偏离本次完整对齐的请求。

## Widget protocol

消息桥实现全部 18 类 WorkBuddy 消息。方向以宿主页面为参照。

| 方向 | 消息 | 作用 |
|---|---|---|
| host 到 iframe | `host-ready` | load 后握手，带重试与退避 |
| iframe 到 host | `ready` | 确认 iframe 可接收内容 |
| host 到 iframe | `update` | 播放期间分块发送受控片段 |
| host 到 iframe | `finalize` | 标记播放完成 |
| host 到 iframe | `theme` | 发送 CSS 变量与深色模式状态 |
| iframe 内部 | `themechange` | 主题更新后通知 widget 脚本 |
| iframe 到 host | `resize` | 上报高度用于 clamp 与防抖 |
| iframe 到 host | `wheel` | 把滚轮事件转发到 `[data-conversation-scroll]` |
| iframe 到 host | `text-selection` | 上报选中文本与 iframe 局部边界 |
| host 到 iframe | `text-highlights` | 把宿主选中范围送回 widget 高亮 |
| iframe 到 host | `link` | 通过宿主链接处理器打开安全 href |
| iframe 到 host | `sendMessage` | 通过 `remote.prompt` admit 最多 500 字文本 |
| iframe 到 host | `error` | 把运行时失败上报本地错误通道 |
| host 到 iframe | `capture-prepare` | 以 request id 启动截图握手 |
| iframe 到 host | `capture-ready` | 返回截图高度用于校验与视口扩展 |
| host 到 iframe | `capture` | 重排后请求截图 |
| iframe 到 host | `capture-progress` | 上报截图进度 |
| iframe 到 host | `capture-result` | 返回 `dataUrl`、宽高或结构化错误 |

截图使用 request-id 状态机，校验有限高度且不超过 `maxFrameHeight`，检查 `event.source`，执行 `captureTimeoutMs`，拒绝不匹配或迟到的结果。v1 优先使用 iframe 内 `foreignObject` 加 canvas 路径，避免新渲染依赖进入供应链。

## Security boundary

不可信输入是模型生成的 markup、iframe 脚本和 postMessage payload。可信输入是 DSH 主题 token、Session 投影、已校验配置和固定 CSP 常量。接受边界是工具执行、iframe sandbox、消息 schema 收窄、链接 scheme 拒绝和 prompt admission。

威胁与缓解：

- 篡改与宿主访问：sandbox 不包含 `allow-same-origin`；每条消息检查事件来源和 schema。
- 数据外发：`connect-src 'none'`；不向 iframe 注入会话数据。
- 供应链：Chart.js 4.4.1 本地内置并记录 SHA-256 与 MIT 许可证；iframe 不请求外链脚本。
- 资源耗尽：配置字节、标题、列表、高度与截图超时上限；resize streak 防护。
- 伪造消息：截图使用 request-id 匹配；所有消息使用 source 匹配。
- 提权：禁止顶层导航和弹窗，拒绝 `javascript:` 与 `data:` 链接。
- 可审计性：现有浏览器 prompt 路径无法附加 widget 专属持久化来源；`sendMessage` 因此延期到新的 Host RPC 契约。

对抗集覆盖父窗口脚本、SVG 事件处理器、出站 fetch、meta refresh、超大 payload、resize 风暴、伪造主题、伪造截图结果、危险链接 scheme，以及超长或空白 `sendMessage`。紧急熔断是移除 overlay 插件行；历史会话随后渲染通用工具行。本提案明确不复制 WorkBuddy 在握手超时后把不可信 HTML 注入宿主文档的内联回退。

## Package layout

```text
packages/experimental/tool-show-widget/
  package.json
  tsconfig.json
  README.md
  README.zh.md
  src/
    index.ts            # apply(), tool registration, prompt section, effects
    config.ts           # Schemastery Config
    guidance.ts         # module allowlist and composed guidance
    guidance-tool.ts    # widget_guidelines definition
    show-widget.ts      # show_widget definition, limits, meta
    prompt.ts           # visualizer:tool section

packages/experimental/client-ui-show-widget/
  package.json
  tsconfig.json
  tsdown.config.ts
  README.md
  README.zh.md
  src/client/
    vendor/
      chart.umd.js          # vendored Chart.js 4.4.1 UMD
      CHARTJS-LICENSE.md
    index.ts          # toolview registration and effects
    apply.tsx         # keyed slot registration
    widget-toolview.tsx
    sandbox.ts        # fixed CSP and srcDoc construction
    bridge-core.ts    # core, capture, link, wheel messages
    capture.ts        # request-id state machine
    interaction.ts    # link scheme and wheel guards
    chart.ts          # on-demand local Chart.js selection
    config.ts         # frame height and capture timeout
```

本包不含 renderer registry、通用 widget framework、SKILL.md 或兼容代理。

## Alternatives considered

**用 `visual` Markdown fence 替代工具。** 不予采纳：它让 widget 保持在正文位置，但没有调用身份、状态、错误结果或模型可见重试，payload 也只在渲染时校验；`text-selection` 与 `sendMessage` 仍需新的宿主通道。

**用 `dsh-visualizer` SKILL.md 承载设计指导。** 不予采纳：DSH 的 skill 机制是原生能力，但会增加 skill 发现步骤，并失去工具 schema 的 module 校验。本次请求是与 WorkBuddy `widget_guidelines` 工具完整对齐，包括其持久化工具结果和两步调用序列。

**新增持久化会话事件和 `AssistantBlock` kind。** 不予采纳：现有 `tool/call` 与 `tool/result` 已经承载全部必要事实；新增持久化类型会迫使 projection、快照和类型确认一起改动，却不增加能力。

**整体复制 WorkBuddy renderer registry。** 不予采纳：DSH 使用静态 `AssistantBlock` 联合和基于 slot 的扩展机制。第二套分派 registry 会复制既有机制，也不符合仓库包边界。

**复制 WorkBuddy 的内联 HTML 握手超时回退。** 不予采纳：iframe 握手慢时它把不可信 markup 放进宿主文档。局部错误态优于扩大 XSS 边界。

**把截图和 `sendMessage` 拆到后续阶段。** 不予采纳：本次请求是与 WorkBuddy `show_widget` 完整对齐。延后两项会让协议表只在纸面上完整。

**从 CDN 加载 Chart.js 或改成 inline SVG/canvas。** 不予采纳：用户要求保留 WorkBuddy 的 Chart.js 行为。UMD 构建与许可证、校验值一起本地内置，CSP 保持关闭，不请求外链脚本。

**立即引入第三方截图库。** 不予采纳：先尝试零依赖的 iframe 内截图路径。替换它之前必须有依赖审查和浏览器矩阵证据。

## Acceptance criteria

- `ctx.tools.register` 只新增两个工具：`widget_guidelines` 和 `show_widget`；没有核心包、session event 或 session 格式文件改动。
- `widget_guidelines` 校验 module allowlist，返回组合后的指导文本，不渲染、不需要客户端视图；不新增 SKILL.md。
- 一条 opt-in overlay 插件行挂载该包；标准 profile 保持不变，移除该行后旧会话渲染通用工具行。
- 非法、空和超限参数产生模型可见的结构化工具错误；合法调用产生持久化的 `tool/call` 与 `tool/result` 对。
- 客户端视图以 `tool.call.toolview` 的 `key: 'show_widget'` 注册；格式错误的历史 meta 回退到通用工具行。
- Chart.js 4.4.1 UMD 与 MIT 许可证已本地内置并记录 SHA-256；浏览器 spec 中看不到外链脚本请求。
- 握手、update、finalize、theme、resize、error、capture、link、wheel 消息都有已实现处理器；所有入站消息都通过 source 与 schema 检查。文本选中、高亮和 `sendMessage` 明确延期。
- 主题变化能传播到 iframe；resize 输入被 clamp 并防抖；截图失败受 request id 与超时约束。
- 没有静默客户端状态变替代持久化用户消息。
- 既有 Markdown DOM 快照和 `present` 工具流程无回归。
- 聚焦单测、浏览器 client spec、keyless snapshot replay、typecheck、lint、`build:artifacts && build:check`、`doc-sync` 和 `verify-agent-note-format` 通过；真实模型 e2e 仅在有 key 时报告。

## Risks

**没有真正的模型流式能力。** DSH 在参数完整后才分派工具。`update` 是 Host 对完整片段的播放，动画相似，但首帧前的延迟长于 WorkBuddy 的增量工具输出。

**本地内置 Chart.js 会增加客户端体积。** UMD 文件约 205 KB。缓解方式是只在实际请求 `chart` module 的 widget iframe 中注入它，而不是每个 widget 都注入。

**iframe 内截图依赖浏览器行为。** `foreignObject` 序列化和 canvas 规则在各引擎有差异。浏览器矩阵失败时，要么收窄支持的截图路径，要么触发经过审查的依赖变更。

**跨 iframe 选中映射是近似值。** 宿主和 iframe 使用不同坐标系与文本投影。消息桥必须在不匹配时降级为不高亮，而不是选中无关文本。

**`remote.prompt` 无法携带 widget 专属来源。** W0 确认 Host 构造 `user-rpc` source；如果后续必须支持 `sendMessage`，需要新的 Host RPC 契约。

**工具视图读取 settled result 与 meta 的能力需要验证。** slot 契约声明了 keyed dispatch 和 phase data；在协议冻结前，实现必须确认 settled `show_widget` 视图能读取持久化 meta 和原始参数。
