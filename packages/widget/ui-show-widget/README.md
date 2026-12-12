---
description: "Browser renderer for inline sandboxed HTML/SVG widgets produced by show_widget."
kind: "package-reference"
---

# @deepseek-ai/dsh-client-ui-show-widget

English | [中文](README.zh.md)

## Summary

This Client plugin renders settled `show_widget` tool results as inline sandboxed iframes. It projects each call as a Turn-level `show-widget` Chat Node, so a folded process disclosure never hides the visual, then injects the recorded fragment into a strict-CSP document — running its own inline scripts, since parsed markup never executes them — and implements handshake, update, finalize, theme, resize, error, local Chart.js injection, screenshot capture, link, and wheel messages. Text selection and `sendMessage` remain deferred.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin in the Web/Desktop Client beside `@deepseek-ai/dsh-tool-show-widget`. It contributes no markdown renderer changes and no new session events.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `maxFrameHeight` | `1600` | Absolute iframe height clamp |
| `captureTimeoutMs` | `5000` | Deadline for one `capture-prepare`/`capture` round trip |

Both fields are declared once in the Host `Config` schema ([`src/index.ts`](src/index.ts)) and reach the browser face through its synced Config, so a `cordis.yml` value applies without rebuilding the Client bundle.

### Rendered behavior

A `show_widget` call renders the recorded `code` from `tool/call.arguments` in an iframe with `sandbox="allow-scripts"` and no `allow-same-origin`. While the call is still writing its arguments the row is already on screen, and every delta hands the fragment so far to that same frame — a half-written trailing tag is dropped and scripts wait for the settled fragment — so a diagram draws itself instead of appearing whole at the end. The row stands at the `turn` group position, outside the collapsible process disclosure that holds the call's own row, so folding reasoning and tool rows never hides the visual. The frame sits inside one rounded card with no border, header, or title row, and takes the height the sandbox reports for its own content, in both directions — re-measured on replacement, on late layout, and on resize, with the fragment's root graphic stretched to the row and sized from its `viewBox` ratio for the current width — and only content taller than `maxFrameHeight` scrolls inside the frame. The renderer ignores messages that carry no recognized type and accepts those whose source is the frame window. Invalid or incomplete calls leave the generic tool row and render no Node.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`widgetConversationDefinition` matches `tool/call` by name, keeps the argument fragment, and reads display facts from the result's recorded meta. `buildSandboxHtml` writes a fixed CSP and a payload script with `<` escaped. `attachWidgetBridge` owns the host side of the message protocol and clamps reported height.

### Source map

| File | Role |
|---|---|
| [`src/client/apply.tsx`](src/client/apply.tsx) | Node definition and renderer registration |
| [`src/client/widget-node.ts`](src/client/widget-node.ts) | Turn-level Chat Node definition |
| [`src/client/WidgetNodeView.tsx`](src/client/WidgetNodeView.tsx) | Sandboxed iframe host |
| [`src/client/sandbox.ts`](src/client/sandbox.ts) | CSP document builder |
| [`src/client/bridge-core.ts`](src/client/bridge-core.ts) | Core message bridge |
| [`src/types.ts`](src/types.ts) | Render limits shared with the Host [`Config`](src/index.ts) schema |

</details>

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The shipped Web profile mounts this renderer beside the paired tool package; the renderer reads only recorded tool facts.

</details>

-----

<a id="model-experience"></a>
## Model Experience

None, as the Client renderer draws logged widget results in a sandboxed iframe without adding prompt text, a tool schema, or a Session event.

#### KV Cache effect

None; this package neither assembles nor sends a provider request.

## Known Limitations and Deferred Work

- **Rendering only** — the row renders settled `show_widget` results; text selection, text highlights, and `sendMessage` remain unimplemented.
- **Settled calls only** — partial tool arguments never stream, so a row appears once the call settles.
- **Browser-dependent capture** — screenshots serialize through iframe-local `foreignObject`, so capture follows the browser matrix.

