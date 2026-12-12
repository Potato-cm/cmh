---
description: "Package map for inline sandboxed widget rendering and its model-facing tools."
kind: "package-group"
---

# widget/ — Inline widgets

English | [中文](README.zh.md)

## Summary

Validate model-produced HTML/SVG fragments on the Host, record their presentation facts in the session, and render them in a sandboxed iframe in the chat. The two packages form one capability: a model-facing tool half and a browser renderer half.

## Table of Contents

- [Packages](#packages)
- [Related documentation](#related-documentation)
- [Dev Note](#dev-note)

-----

<a id="packages"></a>
## Packages

Each package owns its configuration and lifetime rules; the tools subsystem documents how tool schemas reach a model request.

| Package | Role | ctx key |
|---|---|---|
| [tool-show-widget](tool-show-widget/README.md) | Host tools `widget_guidelines` and `show_widget`: load design guidance, validate raw fragments, and record presentation facts for the renderer | — |
| [ui-show-widget](ui-show-widget/README.md) | Browser plugin that renders logged widget results in a sandboxed iframe with bounded dimensions | — |

-----

<a id="related-documentation"></a>
## Related documentation

- [Tools](../../docs/subsystems/tools.md) — tool registration and model-visible schemas.
- [Client resources](../../docs/subsystems/client-resources.md) — browser resources and client plugin loading.
- [Sandbox](../../docs/subsystems/sandbox.md) — process and renderer confinement.

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The Host tool records the presentation facts the renderer reads from the session log; the renderer never interprets model HTML as trusted code.

</details>
