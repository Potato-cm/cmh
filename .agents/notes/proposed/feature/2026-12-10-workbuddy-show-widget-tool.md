# Agent Note: Port WorkBuddy inline HTML/SVG widgets through a show_widget tool

Status: proposed

English | [中文](2026-12-10-workbuddy-show-widget-tool.zh.md)

This proposal adds two model-facing tools, `widget_guidelines` and `show_widget`, and one client tool view that renders model-generated HTML/SVG inside a sandboxed iframe. All widget-specific protocol work stays in the two new packages, `@deepseek-ai/dsh-tool-show-widget` and `@deepseek-ai/dsh-client-ui-show-widget`. The agent loop, `SessionEventMap`, Markdown renderer, fence slots, and file-delivery tool remain unchanged. The proposal ports WorkBuddy's widget path only; Markdown presentation improvements and file artefact cards are separate work.

## Problem

WorkBuddy has three output paths for assistant content: ordinary text through Markdown, `show_widget` through an inline HTML/SVG block, and `present_files` through file cards. DSH has the first and third paths. It has no model-driven inline HTML/SVG path, so visual output that needs layout, interaction, or illustrations falls back to Markdown text or to a file the user must open separately.

A fence-based visual layer could place a widget inline, but it cannot carry tool call identity, execution status, structured failure, or a retry path. Its payload is only validated when the client renders it. WorkBuddy's widget converter reads `tool.status`, `tool.id`, `args`, `result`, and extracted errors; those states are exactly what make a generated visual recoverable. The tool path is therefore the stable seam for a full port.

Full parity also means more than putting HTML in an iframe. WorkBuddy drives widget updates, theme changes, resize negotiation, screenshot capture, link opening, text selection, and widget-to-conversation messages through 18 `widget:*` postMessage types. DSH must implement those semantics without granting model-generated markup access to the host document.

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

Legend: green `existing` modules remain unchanged; orange `modified` marks the only composition change, an opt-in overlay row; blue `new` marks behaviour added inside the two new packages; grey `external` marks the model tool call.

## Proposal

Add two experimental packages: `@deepseek-ai/dsh-tool-show-widget` for the Host tools and prompt guidance, and `@deepseek-ai/dsh-client-ui-show-widget` for rendering. The Host package registers two tools through `ctx.tools.register(defineTool(...))` and contributes one `ctx.systemPrompt.section`. `widget_guidelines` is a read-only setup tool: it validates a `modules` allowlist and returns composed guidance text. `show_widget` accepts raw HTML/SVG fragments and drives the renderer. The Client package registers a `tool.call.toolview` entry keyed `show_widget`, owns the sandbox iframe, and implements the message bridge.

The rendering tool accepts `code`, optional `title`, and optional `loadingMessages`. `code` is an HTML or SVG fragment; the protocol does not split HTML from SVG, because an SVG fragment renders inside the HTML document. The Host validates schema and configured limits before execution. Invalid or oversized arguments raise a structured tool error so the model can correct and retry. `tool/call.arguments` remains the single source of truth for `code`; `tool/result.meta` carries only parsed presentation facts such as `schemaVersion`, `title`, `loadingMessages`, and `bytes`.

The Client registers a tool view with `key: 'show_widget'`; an unclaimed or malformed call falls back to the generic tool row. The iframe uses `sandbox="allow-scripts"` without `allow-same-origin`, `allow-top-navigation`, or `allow-popups`. Its CSP is fixed: `default-src 'none'`, `script-src 'unsafe-inline'`, `style-src 'unsafe-inline'`, `img-src data: blob:`, `connect-src 'none'`, and `font-src 'none'`. The Host injects the vendored `Chart.js 4.4.1` UMD source into `srcDoc` as an inline trusted `<script>` before widget code; no external script URL is accepted. Every message is accepted only after checking `event.source === iframe.contentWindow` and narrowing the payload at the wire boundary.

## Compatibility boundary

No change touches `AgentLoop`, `LlmRuntime`, `assistant/message`, `tool/call`, `tool/result`, `SessionEventMap`, `SESSION_FORMAT_VERSION`, provider or model projections, provider/model routing, Web RPC contracts, or `dsh --profile` launch semantics. The existing `present` tool keeps sole ownership of file delivery; the fence slot keeps sole ownership of Markdown-internal layer dispatch.

The only composition change is one opt-in overlay row. The package is not mounted by a standard profile during the proposal stage. The plugin registers through `ctx.effect()` and disposes through Cordis teardown. Runtime copy goes through typed locale dictionaries; UI structure follows the client UI design review gate.

Model-visible input remains reconstructable: tool arguments and results are durable in `tool/call` and `tool/result`, including the guidance returned by `widget_guidelines`. W0 confirmed that the browser prompt path uses a Host-constructed `user-rpc` source and cannot attach an arbitrary widget source. A widget-specific source tag is therefore deferred, and `sendMessage` is not part of this slice; no silent client-side channel is added.

## Tool and payload contract

`widget_guidelines(modules)` accepts a string or an array and normalizes it into the allowlist `diagram`, `mockup`, `interactive`, `chart`, and `art`. It returns composed guidance text: core design system, color palette, SVG setup or UI components, and module-specific rules. It renders nothing, writes no session event, and needs no client view. Like WorkBuddy, it is an internal setup step that the model must not narrate to the user.

The `show_widget` payload fields are:

| Field | Owner | Contract |
|---|---|---|
| `code` | model | HTML or SVG fragment, validated at the tool boundary; source of truth is `tool/call.arguments` |
| `title` | model | Short display title; copied to `tool/result.meta` after validation |
| `loadingMessages` | model | Bounded string list shown before the widget settles |
| `schemaVersion` | Host | Version tag for defensive meta narrowing on replay |
| `bytes` | Host | Measured payload size used by limits and diagnostics |
| `accepted` | Host | Model-facing result fact; the markup itself stays in the call arguments |

Config fields are `maxCodeBytes`, `maxTitleLength`, `maxLoadingMessages`, `maxFrameHeight`, and `captureTimeoutMs`. CSP rules and sandbox flags are security invariants and are not configurable.

DSH dispatches a tool only after its arguments are complete. The proposal therefore does not claim true model streaming for `update`: the Host plays the validated fragment forward in bounded chunks and sends `finalize` when playback ends. This preserves the visual behaviour without inventing a new partial-tool-argument wire format.

## Prompt and guidance tool

A system section named `visualizer:tool` ports the trigger rules from WorkBuddy's `<instructions_for_visualizer>`: explicit visual verbs, proactive teaching and architecture cases, specification-like noun phrases, multiple widgets with prose between them, theme-aware design, and no mention of internal machinery. It directs the model to call `widget_guidelines` before its first `show_widget` call and to use `present` when the user needs a separate file.

WorkBuddy's `widget_guidelines(modules)` is a read-only setup tool aliased as `read_me`. This proposal keeps that contract rather than moving the guidance into a SKILL.md: module names are validated in the tool schema, the returned text is durable in `tool/result`, and the model sees the same two-step sequence. A SKILL.md would add skill discovery and diverge from the requested full parity.

## Widget protocol

The bridge implements all 18 WorkBuddy message types. Direction is relative to the host page.

| Direction | Message | Role |
|---|---|---|
| host to iframe | `host-ready` | Handshake after load with retry and backoff |
| iframe to host | `ready` | Confirms the iframe can receive content |
| host to iframe | `update` | Bounded progressive fragment during playback |
| host to iframe | `finalize` | Marks playback complete |
| host to iframe | `theme` | Sends CSS variables and dark-mode state |
| iframe internal | `themechange` | Notifies widget scripts after a theme update |
| iframe to host | `resize` | Reports height for clamping and anti-jitter |
| iframe to host | `wheel` | Forwards wheel events to `[data-conversation-scroll]` |
| iframe to host | `text-selection` | Reports selected text and iframe-local bounds |
| host to iframe | `text-highlights` | Sends host selection ranges back for highlighting |
| iframe to host | `link` | Opens a safe href through the host link handler |
| iframe to host | `sendMessage` | Admits text of at most 500 characters through `remote.prompt` |
| iframe to host | `error` | Reports runtime failures to the local error channel |
| host to iframe | `capture-prepare` | Starts the screenshot handshake with a request id |
| iframe to host | `capture-ready` | Returns capture height for validation and viewport expansion |
| host to iframe | `capture` | Requests the screenshot after relayout |
| iframe to host | `capture-progress` | Reports screenshot progress |
| iframe to host | `capture-result` | Returns `dataUrl`, width, and height or a structured error |

Screenshot capture uses a request-id state machine, validates finite height against `maxFrameHeight`, checks `event.source`, enforces `captureTimeoutMs`, and rejects a mismatched or late result. The v1 implementation prefers an iframe-local `foreignObject` plus canvas path so no new rendering dependency enters the supply chain.

## Security boundary

Untrusted inputs are model-generated markup, iframe scripts, and postMessage payloads. Trusted inputs are DSH theme tokens, Session projections, validated config, and fixed CSP constants. The accepting boundaries are tool execution, iframe sandbox, message schema narrowing, link scheme rejection, and prompt admission.

Threats and mitigations:

- Tampering and host access: sandbox omits `allow-same-origin`; every message checks event source and schema.
- Data exfiltration: `connect-src 'none'`; no session data is injected into the iframe.
- Supply chain: Chart.js 4.4.1 is vendored with a recorded SHA-256 and MIT licence; the iframe never fetches a script URL.
- Resource exhaustion: configured byte, title, list, height, and capture-time limits; resize streak guards.
- Spoofed messages: request-id matching for capture and source matching for every message.
- Privilege escalation: no top-level navigation, no popups, and rejection of `javascript:` and `data:` links.
- Auditability: `sendMessage` is deferred because the existing browser prompt path cannot attach a widget-specific durable source without a new RPC contract.

The adversarial set covers parent-window scripting, SVG event handlers, outbound fetch, meta refresh, oversized payloads, resize storms, forged themes, forged capture results, dangerous link schemes, and oversized or blank `sendMessage`. Emergency stop is removal of the overlay row; historical sessions then render the generic tool row. The proposal explicitly does not copy WorkBuddy's bootstrap-timeout fallback to inline HTML in the host document.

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

There is no renderer registry, generic widget framework, SKILL.md, or compatibility proxy in this package.

## Alternatives considered

**Use a `visual` Markdown fence instead of a tool.** Not adopted: it keeps the widget at the prose position but has no call identity, status, error result, or model-visible retry. Its payload is only validated at render time, and `text-selection` or `sendMessage` would still need a new host channel.

**Carry design guidance in a `dsh-visualizer` SKILL.md.** Not adopted: DSH's skill mechanism is native, but it adds discovery and loses tool-schema module validation. The requested scope is full parity with WorkBuddy's `widget_guidelines` tool, including its durable tool result and two-step call sequence.

**Add a durable session event and a new `AssistantBlock` kind.** Not adopted: the existing `tool/call` and `tool/result` events already carry every required fact, and a new durable type would force projection changes, snapshot updates, and a type acknowledgement without adding a capability.

**Copy WorkBuddy's renderer registry wholesale.** Not adopted: DSH uses a static `AssistantBlock` union plus slot-based extensions. A second dispatch registry would duplicate an existing extension mechanism and would not respect the repository's package boundaries.

**Copy WorkBuddy's inline-HTML bootstrap fallback.** Not adopted: it places untrusted markup into the host document when the iframe handshake is slow. A local error state is preferable to widening the XSS boundary.

**Split capture and `sendMessage` into a later phase.** Not adopted for this proposal: the request is full parity with WorkBuddy's `show_widget`. Deferring them would leave the protocol table complete only on paper.

**Load Chart.js from a CDN or replace it with inline SVG/canvas.** Not adopted: the request is to keep WorkBuddy's Chart.js behaviour. The UMD build is vendored locally with a licence and checksum, so CSP remains closed and no external script request is needed.

**Introduce a third-party screenshot library immediately.** Not adopted: the zero-dependency iframe-local capture path is tried first. Dependency review and browser-matrix evidence are prerequisites for replacing it.

## Acceptance criteria

- `ctx.tools.register` adds exactly two tools, `widget_guidelines` and `show_widget`; no core package, session event, or session format file changes.
- `widget_guidelines` validates the module allowlist, returns composed guidance text, renders nothing, and needs no client view; no SKILL.md is added.
- One opt-in overlay row mounts the package; standard profiles remain unchanged, and removing the row restores the generic tool row for old sessions.
- Invalid, empty, and oversized arguments produce a structured tool error that is visible to the model; valid calls produce a durable `tool/call` and `tool/result` pair.
- The client view is registered as `tool.call.toolview` with `key: 'show_widget'`; malformed replay metadata degrades to the generic row.
- Chart.js 4.4.1 UMD and its MIT licence are vendored with recorded SHA-256; no external script request is observed in browser specs.
- Handshake, update, finalize, theme, resize, error, capture, link, and wheel messages have implemented handlers; every inbound message passes source and schema checks. Text selection, text highlights, and `sendMessage` are explicitly deferred.
- Theme changes propagate to the iframe, resize input is clamped and guarded, and capture failures are bounded by request id and timeout.
- No silent client-side state mutation stands in for a durable user message.
- Existing Markdown DOM snapshots and the `present` tool flow show no regression.
- Focused unit tests, browser client specs, keyless snapshot replay, typecheck, lint, `build:artifacts && build:check`, `doc-sync`, and `verify-agent-note-format` pass; real-model e2e is reported only when a key is available.

## Risks

**True model streaming is unavailable.** DSH dispatches a tool after complete arguments. `update` is host-driven playback of a complete fragment, so animations remain similar but latency before first paint is longer than WorkBuddy's incremental tool output.

**Vendored Chart.js increases client bundle size.** The UMD file is about 205 KB. The mitigation is to inject it only into widget iframes that actually request the `chart` module, rather than into every widget.

**Iframe-local capture depends on browser behaviour.** `foreignObject` serialization and canvas rules differ across engines. A failing browser matrix either narrows the supported capture path or triggers a reviewed dependency change.

**Cross-iframe selection mapping is approximate.** Host and iframe use different coordinate systems and text projections. The bridge must degrade to no highlight rather than selecting unrelated text.

**`remote.prompt` cannot carry a widget-specific source.** W0 found that the Host constructs the `user-rpc` source; `sendMessage` therefore needs a new Host RPC contract if it is required later.

**Tool-view access to settled result and meta needs verification.** The slot contract names keyed dispatch and phase data; the implementation must confirm that a settled `show_widget` view can read the persisted meta and raw arguments before the protocol is frozen.
