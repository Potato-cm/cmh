---
description: "浏览器渲染器：把 show_widget 产出的内联 HTML/SVG 渲染到沙箱 iframe。"
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-show-widget

[English](README.md) | 中文

## 概述

该 Client 插件把已 settle 的 `show_widget` 工具结果渲染为内联沙箱 iframe。它把每次调用投影为 Turn 级的 `show-widget` Chat Node，因此折叠过程区块不会隐藏图表；随后把记录下来的片段注入严格 CSP 文档，并执行片段自带的内联脚本（解析出的标记本身不会运行），同时实现握手、更新、finalize、主题、尺寸、错误、本地 Chart.js 注入、截图、链接和滚轮消息。文本选中与 `sendMessage` 仍延期。

## 目录

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
-----

<a id="use-this-package"></a>
## Use this package

在 Web/Desktop Client 中与 `@deepseek-ai/dsh-tool-show-widget` 一起挂载。它不改 Markdown renderer，也不新增会话事件。

### Configuration

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxFrameHeight` | `1600` | iframe 绝对高度上限 |
| `captureTimeoutMs` | `5000` | 一次 `capture-prepare`/`capture` 往返的超时 |

两个字段只在 Host `Config` schema（[`src/index.ts`](src/index.ts)）声明一次，并通过同步 Config 到达浏览器端，因此 `cordis.yml` 中的取值无需重新构建 Client bundle。

### Rendered behavior

`show_widget` 调用会从 `tool/call.arguments` 读取 `code`，在带 `sandbox="allow-scripts"` 且无 `allow-same-origin` 的 iframe 中渲染。调用仍在写参数时该行就已经出现，每个 delta 都把目前已写出的片段交给同一个帧——写了一半的尾部标签会先被丢掉，脚本则等到片段完整后才执行——因此图是一块块长出来的，而不是最后一次性出现。该行位于 `turn` 分组位置，在承载调用自身行的可折叠过程区块之外，因此折叠思考与工具行都不会隐藏图表。帧固定在一张无边框的圆角卡片里，无表头也无标题行；帧高度双向取沙箱上报的内容高度——内容替换、晚到的布局与尺寸变化都会重新测量，片段自身的根图形铺满整行并按当前宽度用 `viewBox` 比例定高——只有超过 `maxFrameHeight` 的内容才在帧内滚动。渲染器忽略无法识别的消息类型，接受来源为该 iframe 的消息。非法或不完整的调用保留通用工具行，不渲染 Node。

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`widgetConversationDefinition` 按工具名匹配 `tool/call`，保留参数片段，并从结果记录的 meta 读取展示事实。`buildSandboxHtml` 写入固定 CSP 和转义过 `<` 的 payload 脚本。`attachWidgetBridge` 拥有消息协议的宿主侧并 clamp 上报高度。

### Source map

| 文件 | 作用 |
|---|---|
| [`src/client/apply.tsx`](src/client/apply.tsx) | Node 定义与渲染器注册 |
| [`src/client/widget-node.ts`](src/client/widget-node.ts) | Turn 级 Chat Node 定义 |
| [`src/client/WidgetNodeView.tsx`](src/client/WidgetNodeView.tsx) | 沙箱 iframe 宿主 |
| [`src/client/sandbox.ts`](src/client/sandbox.ts) | CSP 文档构造 |
| [`src/client/bridge-core.ts`](src/client/bridge-core.ts) | 核心消息桥 |
| [`src/types.ts`](src/types.ts) | 与 Host [`Config`](src/index.ts) schema 共享的渲染上限 |

</details>

-----

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

随包发布的 Web profile 把该渲染器与配对工具包一起挂载；渲染器只读取已记录的工具事实。

</details>

-----

<a id="model-experience"></a>
## Model Experience

无。Client 渲染器只把已记录的 widget 结果显示在沙箱 iframe 里，不添加提示词文本、工具 schema 或会话事件。

#### KV Cache 影响

无；该包既不组装也不发送提供方请求。

## Known Limitations and Deferred Work

- **仅渲染** — 结果行只渲染已 settle 的 `show_widget` 结果；文本选中、高亮和 `sendMessage` 仍未实现。
- **仅已 settle 的调用** — 不流式接收部分工具参数，因此行在调用 settle 后才出现。
- **依赖浏览器的截图** — 截图通过 iframe 内 `foreignObject` 序列化，因此受浏览器矩阵影响。

