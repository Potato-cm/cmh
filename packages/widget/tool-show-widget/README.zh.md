---
description: "面向模型的工具：加载内联 widget 设计规范并校验用于沙箱渲染的 HTML/SVG 片段。"
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-show-widget

[English](README.md) | 中文

## 概述

`dsh-tool-show-widget` 提供内联 Visualizer 的 Host 半边。它暴露只读设计规范工具 `widget_guidelines`，以及校验原始 HTML/SVG 片段并记录呈现事实的 `show_widget`。挂载该插件后，模型请求会增加一个 Visualizer 系统提示词 section 和两个工具 schema。

## 目录

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
-----

<a id="use-this-package"></a>
## Use this package

当 agent 可能需要渲染内联 HTML/SVG widget 时，把该插件与 `@deepseek-ai/dsh-client-ui-show-widget` 一起挂载。Client 包拥有沙箱 iframe；本包只校验并记录模型输出。

### Configuration

| 字段 | 默认值 | 含义 |
|---|---|---|
| `maxCodeBytes` | `262144` | 单个 widget 片段的 UTF-8 字节上限 |
| `maxTitleLength` | `200` | 归一化标题长度上限 |
| `maxLoadingMessages` | `8` | loading 文本条数上限 |

### What the model can do

| 工具 | 模型获得 |
|---|---|
| `widget_guidelines` | `diagram`、`mockup`、`interactive`、`art`、`chart` 的组合设计规范 |
| `show_widget` | 对原始 HTML/SVG 片段的结构化接收 |

`show_widget` 拒绝空片段、超限 payload、格式错误的 loading 文本数组和完整 HTML 文档。拒绝结果是模型可修正重试的 `ToolArgsError`。

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`widget_guidelines` 把字符串、JSON 数组字符串、逗号分隔字符串和数组输入归一化为固定 module allowlist。`buildGuidance()` 组合核心设计系统、颜色规则、条件 SVG/UI 设置和 module 专属规范。

`show_widget` 把原始片段保留为 `tool/call.arguments`；`presentationMeta` 只存可重放的展示事实，避免 markup 出现两份真相。

### Source map

| 文件 | 作用 |
|---|---|
| [`src/index.ts`](src/index.ts) | 插件入口、提示词 section、工具注册 |
| [`src/config.ts`](src/config.ts) | Cordis Config schema |
| [`src/guidance.ts`](src/guidance.ts) | module 归一化与规范组合 |
| [`src/guidance-tool.ts`](src/guidance-tool.ts) | `widget_guidelines` 定义 |
| [`src/show-widget.ts`](src/show-widget.ts) | `show_widget` 定义与校验 |
| [`src/prompt.ts`](src/prompt.ts) | Visualizer 系统提示词 section |

</details>

-----

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

随包发布的 Web profile 在 standard、Cordis 和 PTC preset 中挂载这些工具；minimal preset 保持精简。

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Visualizer 系统提示词

#### What the model sees

`visualizer:tool` 在插件挂载期间以 order 3050 添加一段 `<instructions_for_visualizer>`。它点名 `widget_guidelines` 与 `show_widget`，要求在第一次 widget 调用前加载对应规范 module，要求相邻 widget 之间插入正文，并禁止叙述规范加载过程。指令之后是 `<visualizer_examples>` 触发示例。

##### Section excerpt

```markdown
<instructions_for_visualizer>
The Visualizer uses `widget_guidelines` to load design guidance and `show_widget` to stream inline SVG diagrams, illustrations, and HTML interactive widgets into the conversation — not files.
DSH loads the relevant `widget_guidelines` module before generating output: `diagram`, `mockup`, `interactive`, `chart`, `art`.
</instructions_for_visualizer>
```

#### Token effect

该 section 在插件挂载期间是固定的每请求开销。`maxCodeBytes`、`maxTitleLength` 与 `maxLoadingMessages` 只约束工具输入和结果，不改变提示词文本，也不改变 schema。

#### KV Cache effect

文本不变且 order 稳定时前缀保持缓存。挂载、卸载或修改提示词 module 会改写该段落，widget 调用本身不会改动它。

### Widget 工具

#### What the model sees

[tool catalog](../../../docs/tool-catalog.zh.md#deepseek-aidsh-tool-show-widget) 定义 `widget_guidelines` 与 `show_widget`。`widget_guidelines` 接受必填 `modules`，可以是数组、JSON 数组字符串或逗号分隔列表，取值为 `diagram`、`mockup`、`interactive`、`art`、`chart`，返回对应 module 的组合设计规范。`show_widget` 接受必填 `title`、`code`、`loadingMessages`；成功结果形如 `Rendered widget: <归一化标题>`，记录的展示事实包含归一化标题、UTF-8 字节数与解析后的 loading messages。空片段、超出 `maxTitleLength` 的标题、超过 `maxCodeBytes` 的 `code`、超出 `1..maxLoadingMessages` 的 loading messages，以及完整 HTML 文档都会以可修正的 `ToolArgsError` 失败。

#### Token effect

两个 schema 在挂载期间是固定的每请求开销。每次 `widget_guidelines` 调用把 `modules` 参数与组合后的规范文本追加到工具历史；每次 `show_widget` 调用追加完整片段和一行有界的确认结果。

#### KV Cache effect

schema 不变时前缀保持缓存。调用追加在已有历史之后；展示事实留在已记录的工具结果里，后续请求不会携带第二份 markup。

## Known Limitations and Deferred Work

- **不渲染** — 本包没有 iframe、消息桥、截图流水线和交互通道；所有渲染行为由配对 Client 插件拥有。
- **仅完整参数** — 校验在完整参数到达后执行，因此调用不流式接收部分片段。

