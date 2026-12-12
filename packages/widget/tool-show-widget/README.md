---
description: "Model-facing tools that load inline widget design guidance and prepare HTML/SVG fragments for sandboxed chat rendering."
kind: "package-reference"
---

# @deepseek-ai/dsh-tool-show-widget

English | [中文](README.zh.md)

## Summary

`dsh-tool-show-widget` provides the Host half of the inline Visualizer. It exposes `widget_guidelines`, a read-only design-guidance loader, and `show_widget`, which validates a raw HTML/SVG fragment and records presentation facts for the paired Client renderer. The tools add a Visualizer system-prompt section and two schemas to every model request when the plugin is mounted.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)
-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin beside `@deepseek-ai/dsh-client-ui-show-widget` when an agent may render inline HTML/SVG widgets. The Client package owns the sandboxed iframe; this package only validates and records model output.

### Configuration

| Field | Default | Meaning |
|---|---|---|
| `maxCodeBytes` | `262144` | Maximum UTF-8 size of one widget fragment |
| `maxTitleLength` | `200` | Maximum normalized title length |
| `maxLoadingMessages` | `8` | Maximum number of loading messages |

### What the model can do

| Tool | What the model gets |
|---|---|
| `widget_guidelines` | Composed design guidance for `diagram`, `mockup`, `interactive`, `art`, or `chart` |
| `show_widget` | Structured acceptance of a raw HTML/SVG fragment for inline rendering |

`show_widget` rejects empty fragments, oversized payloads, malformed loading-message arrays, and full HTML documents. Rejections are `ToolArgsError` results the model can correct and retry.

-----

<a id="understand-the-implementation"></a>
## Understand the implementation

<details>
<summary>Implementation internals — click to expand</summary>

`widget_guidelines` normalizes string, JSON-array-string, comma-separated, and array inputs into the fixed module allowlist. `buildGuidance()` composes the core design system, color rules, conditional SVG/UI setup, and module-specific guidance.

`show_widget` keeps the raw fragment as `tool/call.arguments`; `presentationMeta` stores only replayable display facts. This avoids two competing copies of the markup.

### Source map

| File | Role |
|---|---|
| [`src/index.ts`](src/index.ts) | Plugin entry, prompt section, tool registration |
| [`src/config.ts`](src/config.ts) | Cordis Config schema |
| [`src/guidance.ts`](src/guidance.ts) | Module normalization and guidance composition |
| [`src/guidance-tool.ts`](src/guidance-tool.ts) | `widget_guidelines` definition |
| [`src/show-widget.ts`](src/show-widget.ts) | `show_widget` definition and validation |
| [`src/prompt.ts`](src/prompt.ts) | Visualizer system-prompt section |

</details>

-----

<a id="dev-note"></a>
## Dev Note

<details>
<summary>Working context for maintainers — click to expand</summary>

The shipped Web profile mounts these tools in the standard, Cordis, and PTC presets; the minimal preset stays tools-light.

</details>

-----

<a id="model-experience"></a>
## Model Experience

### Visualizer system prompt

#### What the model sees

`visualizer:tool` adds one `<instructions_for_visualizer>` section at order 3050 while the plugin is mounted. It names `widget_guidelines` and `show_widget`, requires the matching guidance module before the first widget call, asks for prose between consecutive widgets, and forbids narrating the guidance load. A `<visualizer_examples>` block of trigger examples follows the instructions.

##### Section excerpt

```markdown
<instructions_for_visualizer>
The Visualizer uses `widget_guidelines` to load design guidance and `show_widget` to stream inline SVG diagrams, illustrations, and HTML interactive widgets into the conversation — not files.
DSH loads the relevant `widget_guidelines` module before generating output: `diagram`, `mockup`, `interactive`, `chart`, `art`.
</instructions_for_visualizer>
```

#### Token effect

The section is a fixed per-request cost while the plugin is mounted. `maxCodeBytes`, `maxTitleLength`, and `maxLoadingMessages` bound the tool inputs and results; they change no prompt text and no schema.

#### KV Cache effect

Unchanged text at a stable order keeps the prefix cached. Mounting, unmounting, or editing the prompt module rewrites that span for the next request, and no widget call mutates it.

### Widget tools

#### What the model sees

The [tool catalog](../../../docs/tool-catalog.md#deepseek-aidsh-tool-show-widget) defines `widget_guidelines` and `show_widget`. `widget_guidelines` accepts a required `modules` value as an array, a JSON-encoded array string, or a comma-separated list over `diagram`, `mockup`, `interactive`, `art`, and `chart`, and returns the composed design guidance for those modules. `show_widget` accepts a required `title`, `code`, and `loadingMessages`; a successful result reads `Rendered widget: <normalized title>`, and the recorded display facts hold the normalized title, the UTF-8 byte size, and the parsed loading messages. Empty fragments, a title outside `maxTitleLength`, `code` above `maxCodeBytes`, loading messages outside `1..maxLoadingMessages`, and full HTML documents fail as correctable `ToolArgsError` results.

#### Token effect

Both schemas are a fixed per-request cost while mounted. Each `widget_guidelines` call appends its `modules` argument and the composed guidance text to tool history, and each `show_widget` call appends the full fragment plus one bounded acknowledgement line.

#### KV Cache effect

Unchanged schemas retain their prefix. Calls append after prior history; the display facts stay in the recorded tool result, so later requests carry no second copy of the markup.

## Known Limitations and Deferred Work

- **No rendering** — this package has no iframe, message bridge, screenshot pipeline, or interaction channel; the paired Client plugin owns every rendering behavior.
- **Complete arguments only** — validation runs after the full arguments arrive, so a call streams no partial fragment.

