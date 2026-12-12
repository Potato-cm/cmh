---
description: "内联沙箱 widget 渲染及其面向模型的工具的包索引。"
kind: "package-group"
---

# widget/ — 内联 widget

[English](README.md) | 中文

## 摘要

在宿主侧校验模型产出的 HTML/SVG 片段，把呈现事实记录到会话，并在聊天里的沙箱 iframe 中渲染。两个包构成同一能力：面向模型的工具半侧和浏览器渲染半侧。

## 目录

- [包](#packages)
- [相关文档](#related-documentation)
- [开发备注](#dev-note)

-----

<a id="packages"></a>
## 包

每个包负责自身配置和生命周期规则；tools 子系统说明工具 schema 如何进入模型请求。

| 包 | 职责 | ctx 键 |
|---|---|---|
| [tool-show-widget](tool-show-widget/README.zh.md) | 宿主工具 `widget_guidelines` 与 `show_widget`：加载设计规范、校验原始片段、记录供渲染器使用的呈现事实 | — |
| [ui-show-widget](ui-show-widget/README.zh.md) | 浏览器插件：在限定尺寸的沙箱 iframe 中渲染会话日志里的 widget 结果 | — |

-----

<a id="related-documentation"></a>
## 相关文档

- [工具](../../docs/subsystems/tools.zh.md) — 工具注册和模型可见的 schema。
- [客户端资源](../../docs/subsystems/client-resources.zh.md) — 浏览器资源和客户端插件加载。
- [沙箱](../../docs/subsystems/sandbox.zh.md) — 进程与渲染隔离。

<a id="dev-note"></a>
## 开发备注

<details>
<summary>维护者工作上下文 — 点击展开</summary>

宿主工具把渲染器需要的呈现事实写入会话日志；渲染器不会把模型产出的 HTML 当作可信代码执行。

</details>
