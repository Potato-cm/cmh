# Agent Note: MobileWork SIM account sign-in

Status: proposed

English | [中文](2026-12-06-mobilework-sim-login.zh.md)

## Problem

dsh signs in through a DeepSeek PKCE browser flow and stores a `deepseek-account-platform/default` grant. It has no SIM or phone path, and SIM must become the default sign-in method. MobileWork/九天 is a separate identity and gateway, so its token cannot be written into the DeepSeek grant. The unpacked MobileWork installation under `/home/Admin/Documents/code/mobilework` is a read-only reference: studying `sim-login.mjs`, `sms-login.mjs`, `oidc.mjs`, `model-proxy.mjs`, and `endpoints.mjs` only establishes the backend contract dsh must satisfy. The actual work is dsh-side: a new account service, extensions to the authorization and credentials seams, default composition, and a settings dialog that opens on SIM. Consuming the token through moma LLM is deliberately out of scope and belongs to a later plan.

## Proposal

Make SIM the default sign-in method in one release that includes the Host flow, base-bundle mounting, and the settings UI. The committed grant is the end of this change. Using that token to call moma LLM is verification only; the model integration is designed separately.

### Integration contract

dsh must satisfy the following backend contract, extracted from MobileWork 2026.2.4-34. All URLs derive from a configured `baseUrl`, and each request has a 15s timeout.

| Step | Contract | dsh obligation |
|---|---|---|
| Push | `POST {base}/www/auth/login/sim` with `{ cat: phone, ant?, dog? }`, `X-MW-Version` | `302` returns a one-time `state` and starts polling; `4006` returns `{ id, captcha }` for the slider; other codes terminate with the backend message |
| Poll | `POST {base}/www/auth/login/sim/result` with `{ phoneNumber, captcha: 'LOGIN', clientId, clientType, state }` | Every 2s until 57s; `302` keeps waiting, `200` returns `{ token, tokenHead, user }`, other codes terminate, transient errors keep waiting |
| Token | `token` already includes `Bearer `; `tokenHead` is only `Bearer ` | Strip the prefix before storing; never concatenate `tokenHead` |
| Finish | `GET {base}/gm/user/mw/info`, `POST {base}/gm/user/mw/info`, `POST {base}/ota/management/api/v1/webversion/available` | Plaintext profile and legitimacy check block sign-in; encrypted profile is best-effort; `/gm/client/ping` is only a heartbeat |
| Token verification | `{gatewayOrigin}/llm/v1/chat/completions` | Not implemented here. The committed token may be used later as login-success verification in the separate moma LLM plan |

No MobileWork source is copied into dsh; dsh implements this contract against its own seams.

### baseUrl configuration

MobileWork does not hardcode a base URL: `getOidcBaseUrl()` in `oidc.mjs:250-288` reads `process.env.OIDC_BASE_URL` first and falls back to the env file; unconfigured means `null`, never a built-in address. The installed configuration is `/opt/MobileWork/resources/.env.demo.local`, whose header (lines 1-7) identifies it as the prod baseline copied into the package. Line 12 sets `OIDC_BASE_URL` to `http://172.16.251.159:9070/mw2yunxi/rbacmgr/api`, the login base including the rbacmgr mount path. Line 35 sets `CMCC_BASE` to `http://172.16.251.159:9070`, the gateway origin; `gatewayOrigin()` in `endpoints.mjs:161-172` prefers `CMCC_BASE` and falls back to the origin of `OIDC_BASE_URL`, and `llmGatewayBaseUrl()` in `endpoints.mjs:174-178` appends `/llm/v1`.

Dev candidates under `app/electron/` follow `demo-env.mjs:94-105`: with `MOBILEWORK_ENV=prod`, `.env.prod.local` → `.env.prod` → `.env.demo.local`; otherwise `.env.uat.local` → `.env.uat`; packaged builds finally read `process.resourcesPath/.env.demo.local`. `process.env` overrides file values; `oidc.mjs:253` uses `||` while `endpoints.mjs:83-87` uses `??`. No command-line argument or remote config service supplies these URLs.

dsh must keep the two fields distinct and configured, not copied as constants: `baseUrl` carries the full `OIDC_BASE_URL` including `/mw2yunxi/rbacmgr/api`, while `gatewayBaseUrl` is reserved for the later moma LLM plan and is not consumed by this change. Missing configuration fails loudly instead of falling back to a default address. `~/.mobilework/config/providers.jsonc` points at the local proxy `http://127.0.0.1:33239/p/...` and is not an upstream source.

### Interface interaction

The default path starts on the SIM tab. The diagram ends at the committed grant; token consumption is deferred.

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
        U->>C: Solve slider
        C->>H: startSimSignIn(phone, ant, dog)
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
        Note over C,K: grant committed, token consumption deferred
    end
```

### dsh package changes

| Area | File | Change |
|---|---|---|
| New service | `packages/account/mobilework-account/package.json`, `tsconfig.json`, `src/config.ts`, `src/types.ts`, `src/protocol.ts`, `src/index.ts` | Owns the SIM protocol, grant payload, and Remote state |
| Default composition | `packages/bundle/base/cordis.patch.yml`, `packages/bundle/base/package.json` | Mount the service so all shipped profiles get SIM |
| Settings UI | `packages/client/ui-settings-account/src/client/index.ts`, `SignInDialog.tsx`, `SignInDialog.module.css`, `locales.ts`, `locales/onboarding.ts`, `AccountSection.tsx`, `AccountMenu.tsx`, `AccountOnboarding.tsx` | Add the default SIM tab, phone input, slider challenge, wait and cancel states |
| Paths and docs | `tsconfig.base.json`, `docs/capability-seams.md`, subsystem pages, package READMEs, upgrade guide | Regenerate paths, document the new seam and the default-composition change |

The new service uses the Service class default export contract. Run `pnpm run gen-tsconfig-paths` after adding it. `llm-mobilework-account`, changes to `deepseek-auth`, closed-union consumer updates, and model catalog work are not part of this change; they belong to the separate moma LLM plan.

### Authorization flow in dsh

`mobilework-account` registers `ctx.authorization.registerFlow` with key `credentialKey('mobilework-account', 'default')` and a single `sim` method. `ctx.authorization.begin()` therefore selects SIM without an explicit method, and the primary UI action passes `method: 'sim'` explicitly. The browser tab starts the existing DeepSeek account flow under its own key; it is not a method of the MobileWork flow. The flow's `run(session)` starts the push, publishes phase changes through the service state for the slider challenge, waits on `AbortSignal.any([session.signal, deadline.signal])`, and calls `session.commit()` with a v1 grant only after profile and legitimacy checks pass. There is no module-level singleton for the active poll; the service owns at most one in-flight attempt per credential key, and cancellation is observable through `session.signal` and `ctx.authorization.cancel(key)`.

The grant payload is `{ version: 1, token, issuer, user? }` with its own zod schema. It must not be written to `deepseek-account-platform/default`, whose schema and issuer rules would reject or delete it. Logs include a masked phone number and state length only; tokens, full phone numbers, and slider answers never enter logs or Remote views.

### Deferred model integration

This change does not modify `DeepSeekAuthKind`, `deepseek-auth`, web search or speech consumers, and adds no LLM provider. The service may expose `resolveRequestCredential(endpoint)` for the later plan, but it is not wired into any request-auth seam here. Login success is established by the committed grant and can be verified later by using the token against moma LLM in the separate plan.

### Default login UI in dsh

The Host service exposes Remote methods `startSimSignIn`, `cancelSimSignIn`, `getState`, and `signOut` under its own namespace; the client reads the latest attempt from `getState()` on each call. `startSimSignIn` submits the phone, returns a slider challenge on the first call, accepts `ant`/`dogJson` on the retry, and polls until a terminal result. `SignInDialog.tsx` shows SIM by default with a phone input, slider handling, and waiting/cancel states; the DeepSeek browser tab remains reachable for DeepSeek-only routes. Cross-plugin `accountSignIn.open()` also opens on SIM. The view uses the service's `MobileworkView` projection, and new copy enters all eight dictionaries in `src/client/locales.ts` with paired README metadata.

### Composition and configuration in dsh

The service plugin mounts in `packages/bundle/base/cordis.patch.yml`, and its bare plugin name enters `packages/bundle/base/package.json` dependencies, so `acp`, `web`, `headless`, and `sdk` profiles all receive SIM by default. No optional bundle or product-policy exception is needed. Changing default composition is externally perceptible and needs an upgrade guide in the same change. Deployment-varying values are validated plugin config fields from `cordis.yml`: `baseUrl`, `clientId`, `clientType`, `clientVersion`, `pollIntervalMs`, `waitTimeoutMs`, `requestTimeoutMs`, and `packageLegitimacyEnforce`. `sim` is a fixed product default, not a tunable.

### Session and verification in dsh

A login method alone does not add a model-visible input, so `SESSION_FORMAT_VERSION` stays unchanged. Tests cover push codes, poll terminal and transient states, timeout and cancellation, token normalization, fail-closed finish, grant rejection, and the default method/tab. Each new product-visible plugin gets a REAL-composition test; a shipped-profile test asserts SIM is mounted by default, and the UI adds English and Chinese component snapshots. Verifying the token against moma LLM is a separate plan and is not tested here.

## Alternatives considered

**Reuse the DeepSeek account flow and grant key.** This avoids a new service, but a MobileWork token has a different issuer, gateway header, and profile contract. Writing it to `deepseek-account-platform/default` fails schema and issuer validation, and overloading the browser method hides two identity systems in one flow.

**Copy MobileWork Electron IPC code into dsh.** MobileWork's `sim-login.mjs` depends on its own logger, OTel fetch wrappers, SM4 session store, and renderer preload. dsh has different seam boundaries and no renderer slider source, so a literal copy cannot be assembled or tested here.

**Read the local SIM card or telephony API.** The upstream protocol pushes to the phone and waits for confirmation; it does not read a UICC. Native SIM access would be a different feature and would not interoperate with the backend.

**Keep the plugin in an optional bundle.** This makes SIM an opt-in extra. The requirement is a default sign-in path, so the service belongs in the base bundle; an optional bundle would leave browser sign-in as the default.

**Keep DeepSeek browser sign-in as the default and add SIM as a second tab.** This preserves existing behavior but contradicts the requested default. The browser method stays available, while SIM owns the primary action and the initially selected tab.

**Wire the grant into `deepseek-auth` and add an LLM provider in this change.** This would make the token immediately usable, but model integration is explicitly deferred to a separate moma LLM plan. Doing it here would force kind-union and closed-union consumer changes before there is a designed model route.

## Acceptance criteria

- A SIM attempt handles push `302`, push `4006`, polling `302` then `200`, explicit rejection codes, timeout, cancellation, and transient network errors without creating a session on cancel.
- The normalized token is committed only under `mobilework-account/default` with a valid v1 grant; the DeepSeek grant is untouched.
- `ctx.authorization.begin()` without a method selects `sim`, the UI opens on the SIM tab, and the primary sign-in action starts a SIM attempt.
- The service plugin is present in every shipped profile through the base bundle, `verify-product-use` passes without a policy exception, and an upgrade guide records the default-composition change.
- No changes are made to `DeepSeekAuthKind`, `deepseek-auth`, web or speech consumers, or LLM provider packages; DeepSeek browser sign-in remains available as a fallback.
- Logs and Remote views contain no full phone number, slider answer, or token; failed profile or legitimacy checks block sign-in.
- The settings UI keeps all eight locales in sync and passes `verify-client-ui-i18n` and translation pairing.

## Risks

Making the MobileWork service part of the base bundle changes every shipped profile and puts SIM first for new users. Existing DeepSeek users need a visible browser fallback and an upgrade guide; treating the default as exclusive would strand users whose work depends on DeepSeek-only routes.

The Tianai slider renderer is implemented in the account settings UI, so the `4006` branch no longer depends on an external captcha provider; its drag trace must continue to match the backend's expected `dog` shape. The installation legitimacy endpoint is tied to a MobileWork client version, and dsh is not a MobileWork installer, so fail-closed may reject every dsh client unless the backend accepts `clientVersion` or the check is explicitly disabled with a documented configuration decision.

The committed token has no runtime consumer until the moma LLM plan lands, so this change establishes identity but cannot exercise the end-to-end product value. Verification must rely on the grant and the deferred token check, and the later plan must define the kind, headers, and model route before the token is used in production.
