---
description: "The MoMA-only LLM adapter for signed-in MobileWork sessions, model catalog, auto-router, and SSE translation."
kind: "package-reference"
---

# @deepseek-ai/dsh-llm-moma

English | [中文](README.zh.md)

## Summary

`@deepseek-ai/dsh-llm-moma` registers one `moma` model route on the harness LLM service. It reads the signed-in MobileWork OIDC token from the Host-only account service, refreshes the MoMA model catalog, applies the global auto-router candidate strategy, signs requests with MoMA headers, and translates OpenAI-compatible SSE into harness stream chunks. No separate loopback proxy or sidecar is used.

## Table of Contents

- [Use this package](#use-this-package)
- [Understand the implementation](#understand-the-implementation)
- [Further Exploration](#further-exploration)
- [Dev Note](#dev-note)
- [Model Experience](#model-experience)
- [Known Limitations and Deferred Work](#known-limitations-and-deferred-work)

-----

<a id="use-this-package"></a>
## Use this package

Mount this plugin in a composition that already has `mobilework-account` and `llm`. The plugin row supplies one `providers.moma` profile. Configuration names endpoints and model ids only; the access token and cloud-config plaintext stay in Host memory.

```yaml
- id: llm-mobilework-moma
  name: '@deepseek-ai/dsh-llm-moma'
  config:
    providers:
      moma:
        baseURL: http://172.16.251.159:9070/llm/v1
        host: moma.hq.cmcc
        catalog:
          url: http://172.16.251.159:9070/ota/management/api/v1/model/listEnabled
        cloudConfigUrl: http://172.16.251.159:9070/ota/management/api/v1/api/mobilework/client-config/v1/resolve
        models:
          - id: auto
          - id: glm-5.2
        auto:
          targetModelId: glm-5.2
          moduleName: mobilework_model_policy
          configKey: AUTO_ROUTER_CANDIDATES
          fallbackCandidates: [glm-5.2]
```

<a id="understand-the-implementation"></a>
## Understand the implementation

The adapter owns catalog refresh, client-config policy resolution, request rewriting, explicit `Host` transport, SSE translation, and stream-end telemetry. Auto-router candidates are resolved with an identity-scoped in-memory cache. One candidate pins `body.model` locally; multiple candidates set `body.model` to the configured target and append an `auto-router` plugin with `allowed_models`. All execution stays inside the adapter; the harness LLM flow is unchanged.

<a id="further-exploration"></a>
## Further Exploration

- [LLM service](../../llm/README.md)
- [MobileWork account](../../account/mobilework-account/README.md)
- [MoMA adapter proposal](../../../.agents/notes/proposed/feature/2026-12-07-moma-only-llm-adapter.md)

<a id="dev-note"></a>
## Dev Note

This package is a function plugin and exports `name`, `inject`, `Config`, and `apply`. It registers exactly one provider route and emits `mobilework-moma/stream-end` as an emit-mode event. The event payload type `MomaStreamEnd` is owned by this package's `src/trace.ts` and is documented here as part of the provider contract.

<a id="model-experience"></a>
## Model Experience

### MoMA provider route

#### What the model sees

The `moma` route contributes catalog-advertised model ids, `auto` candidate selection, translated text, reasoning, and tool-call chunks, plus the recorded `mobilework-moma/stream-end` telemetry to the Session model request.

#### Token effect

The adapter adds no system-prompt text; it forwards the existing request with MoMA headers and maps returned usage into the harness `usage` chunk.

#### KV Cache effect

The route publishes no cache identifier; stream chunks follow the harness provider contract and leave KV-cache ownership with the MoMA backend.

## Known Limitations and Deferred Work

<a id="known-limitations-and-deferred-work"></a>

- Dynamic client-config decryption is an injected seam; without a deployment-provided decryptor, auto-router uses configured fallback candidates.
- The global auto strategy does not yet map a session to a capability-specific policy.
- An outbound HTTP proxy is rejected loudly because the explicit `Host` path does not yet share a dispatcher with the proxy policy.
