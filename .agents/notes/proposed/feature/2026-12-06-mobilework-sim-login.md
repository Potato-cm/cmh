# Agent Note: MobileWork SIM account sign-in

Status: proposed

English | [中文](2026-12-06-mobilework-sim-login.zh.md)

## Problem

dsh signs in through a DeepSeek PKCE browser flow and stores a `deepseek-account-platform/default` grant. It has no SIM or phone path, and SIM must become the default sign-in method. MobileWork/九天 is a separate identity and gateway, so its token cannot be written into the DeepSeek grant. The unpacked MobileWork installation under `/home/Admin/Documents/code/mobilework` is a read-only reference: studying `sim-login.mjs`, `sms-login.mjs`, `oidc.mjs`, `model-proxy.mjs`, and `endpoints.mjs` only establishes the backend contract dsh must satisfy. The actual work is dsh-side: a new account service, extensions to the authorization and credentials seams, default composition, and a settings dialog that opens on SIM. Consuming the token through moma LLM is deliberately out of scope and belongs to a later plan.

## Proposal

Make SIM the default sign-in method in one release that includes the Host flow, base-bundle mounting, and the settings UI. The committed grant is the end of this change. Using that token to call moma LLM is verification only; the model integration is designed separately.

### Overall architecture

```mermaid
flowchart TD
    U["User<br/>existing"] --> W["Web settings dialog<br/>modified"]
    U --> D["Desktop welcome / workspace<br/>modified"]
    U --> X["accountSignIn.open<br/>existing"]

    subgraph CL["Client / renderer"]
        direction TB
        W --> UI["ui-settings-account<br/>modified: SIM tab, balance card, no DeepSeek button"]
        D --> WS["Welcome SIM page<br/>new"]
        X --> UI
        WS --> SL["SimSlider<br/>new"]
        UI --> SL
        UI --> RPC["ctx.remote.mobilework seam<br/>existing"]
        WS --> IPC["Welcome IPC state/start/cancel/complete<br/>modified"]
    end

    RPC -->|"Remote namespace mobilework"| SVC
    IPC -->|"invoke"| SVC

    subgraph HOST["DSH Host"]
        direction TB
        BUNDLE["bundle/base/cordis.patch.yml<br/>modified: mount service"] --> SVC
        SVC["@deepseek-ai/dsh-mobilework-account<br/>new"] --> PROTO["SIM protocol<br/>new: push / slider / poll / finish"]
        SVC --> GRANT["grant v1<br/>new: mobilework-account/default"]
        SVC --> LIFE["lifecycle Remote<br/>new: probe / balance / usage / logout"]
        SVC --> AUTH["ctx.authorization<br/>existing"]
        SVC --> CRED["ctx.credentials<br/>existing"]
        DS["dsh-deepseek-account<br/>modified: conflict guard"] --> CRED
        CRED --> STORE[("credential store<br/>existing: one identity at a time")]
        DS --> STORE
        GRANT --> STORE
    end

    PROTO -->|"POST /www/auth/login/sim, /result"| MW["MobileWork auth backend<br/>external"]
    PROTO -->|"profile / legitimacy"| MW
    PHONE["Phone<br/>external"] -->|"SIM push confirm"| MW
    LIFE -->|"ping / balance / usage / logout / oauth code"| GATE["MobileWork gateway<br/>external"]

    GRANT -.->|"deferred, not wired here"| MOMA["moma LLM plan<br/>external"]

    style U fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style X fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style RPC fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style AUTH fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style CRED fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style STORE fill:#e8f5e9,stroke:#2e7d32,color:#1b5e20
    style W fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style D fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style UI fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style IPC fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style BUNDLE fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style DS fill:#fff3e0,stroke:#ef6c00,color:#e65100
    style WS fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style SL fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style SVC fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style PROTO fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style GRANT fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style LIFE fill:#e3f2fd,stroke:#1565c0,color:#0d47a1
    style MW fill:#f5f5f5,stroke:#616161,color:#212121
    style GATE fill:#f5f5f5,stroke:#616161,color:#212121
    style PHONE fill:#f5f5f5,stroke:#616161,color:#212121
    style MOMA fill:#f5f5f5,stroke:#616161,color:#212121
```

Architecture markers / acceptance legend:

- Green `existing`: DSH modules that must stay unchanged — the renderer Remote seam, `ctx.authorization`, `ctx.credentials`, the credential store, and the `accountSignIn.open` entry point.
- Orange `modified`: in-place changes to existing packages — the Web and Desktop entry surfaces, `ui-settings-account`, Welcome IPC, the base-bundle plugin row, and the `deepseek-account` conflict guard.
- Blue `new`: the `@deepseek-ai/dsh-mobilework-account` service, its SIM protocol, grant schema, lifecycle Remotes, and the new slider/welcome surfaces.
- Gray `external`: the MobileWork backend, gateway, phone, and the deferred moma LLM plan; none are DSH code. The dashed edge means the committed token is not wired into any request-auth seam here.

### Integration contract

dsh must satisfy the following backend contract, extracted from MobileWork 2026.2.4-34. All URLs derive from a configured `baseUrl`, and each request has a 15s timeout.

| Step | Contract | dsh obligation |
|---|---|---|
| Push | `POST {base}/www/auth/login/sim` with `{ cat: phone, ant?, dog? }`, `X-MW-Version` | `302` returns a one-time `state` and starts polling; `4006` returns `{ id, captcha: { type, backgroundImage, templateImage, ... } }` for the slider; response bodies may exceed 64 KB, so the parser allows 256 KB; other codes terminate with the backend message |
| Poll | `POST {base}/www/auth/login/sim/result` with `{ phoneNumber, captcha: 'LOGIN', clientId, clientType, state }` | Every 2s until 57s; `302` keeps waiting, `200` returns `{ token, tokenHead, user }`, other codes terminate, transient errors keep waiting |
| Token | `token` may be `Bearer <token>` or a raw token; `tokenHead` may carry `Bearer ` | Trim the value, strip a case-insensitive `Bearer ` prefix for storage, and retain the raw value and head for Authorization candidates; never concatenate `tokenHead` into the stored token |
| Finish | `GET {base}/gm/user/mw/info`, `POST {base}/gm/user/mw/info`, `POST {base}/ota/management/api/v1/webversion/available` | Plaintext profile requires Authorization and blocks sign-in; encrypted profile is best-effort; the legitimacy check reuses the accepted Authorization, accepts `0` or `200`, skips beta users, treats `5xx` as an outage, and fails closed only on explicit rejection; `/gm/client/ping` is only a heartbeat |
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
        U->>C: Release slider
        C->>H: startSimSignIn(phone, ant, dog)
        Note over C: Login button counts down 60s, a later click retries manually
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
        C->>C: Publish mobileworkUser and close the dialog
        Note over C,K: grant committed, token consumption deferred
    end
```

### dsh package changes

| Area | File | Change |
|---|---|---|
| New service | `packages/account/mobilework-account/package.json`, `tsconfig.json`, `src/types.ts`, `src/protocol.ts`, `src/index.ts` | Owns the SIM protocol, grant payload, Remote state, probe, logout, balance, and usage URL; config schema is inline in `src/index.ts` |
| Account lifecycle protocol | `src/protocol.ts`, `tests/sim.spec.ts` | `probeSession`, `remoteLogout`, `getRemainTokenCount`, `getUsagePageUrl` with per-call timeouts |
| Account UI | `ui-settings-account/src/client/{AccountMenu.tsx,AccountMenu.module.css,formatBalance.ts,sim-contract.ts,index.ts,locales.ts}`, `tests/{account,sign-in-dialog}.client.spec.tsx` | Balance card, `万Token` formatting, refresh, usage jump, localized failure copy |
| Menu surface | `ui-primitives/src/client/{Menu.tsx,Menu.module.css}` | New `header` slot pinning the account card above scrolling menu rows |
| Liveshare policy | `experimental/liveshare/src/endpoint-classification.ts` | Classify the three new `mobilework/*` endpoints as `owner-only` |
| Default composition | `packages/bundle/base/cordis.patch.yml`, `packages/bundle/base/package.json` | Mount the service so all shipped profiles get SIM and inject `oidcClientId` |
| Settings UI | `packages/client/ui-settings-account/src/client/index.ts`, `SignInDialog.tsx`, `SimSlider.tsx`, `SignInDialog.module.css`, `AccountAvatar.tsx`, `AccountMenu.tsx`, `AccountSection.tsx`, `locales.ts`, `locales/onboarding.ts`, `AccountOnboarding.tsx` | Add the SIM dialog, phone input, visible Tianai slider, countdown button, red rejection banner, sidebar identity, and startup restore; remove the DeepSeek account button from the SIM dialog |
| Paths and docs | `tsconfig.base.json`, `docs/capability-seams.md`, subsystem pages, package READMEs, upgrade guide | Regenerate paths, document the new seam and the default-composition change |

The new service uses the Service class default export contract. Run `pnpm run gen-tsconfig-paths` after adding it. `llm-mobilework-account`, changes to `deepseek-auth`, closed-union consumer updates, and model catalog work are not part of this change; they belong to the separate moma LLM plan.

### Module change summary

| Module | Change points | Supported feature point |
|---|---|---|
| `@deepseek-ai/dsh-mobilework-account` (new) | Host service under namespace `mobilework`; `registerFlow` with key `mobilework-account/default` and method `sim`; seven `@Remote` methods (`getState`, `startSimSignIn`, `cancelSimSignIn`, `probeSession`, `getRemainTokenCount`, `getUsagePageUrl`, `signOut`); v1 grant with optional accepted `authorization`; `SimProtocolError`, 256 KB response limit, push/`4006`/poll/finish/ping/logout/balance/oauth-code/usage endpoints; 14 validated config fields; CAS-like `clearGrantIfCurrent(token)` | SIM default sign-in end to end, session lifecycle, mutual exclusion, and no token or slider answer in the renderer |
| `@deepseek-ai/dsh-deepseek-account` | Config-driven `conflictingCredentialKeys` checked in `startSignIn`; `SignInErrorCode` gains `conflict` | Mutual exclusion from the DeepSeek side without depending on the MobileWork module |
| `@deepseek-ai/dsh-api-remotes` | Imports and mounts `mobileworkRemote` and re-exports its types | Typed `ctx.remote.mobilework` for every client |
| `packages/bundle/base` | New `mobilework-account` plugin row with environment-sourced config; bare dependency | SIM mounted by default in every shipped profile |
| `apps/desktop` | `welcome-sim.ts` owns SIM IPC channels, backend interface and operations; `completeSimSignIn: enterWorkspace`; `WelcomePage` `sim` page reusing the `sim-ui.ts` barrel; `welcomeSimSignIn` in eight locales | SIM sign-in before workspace entry, with SIM wiring cohesive in one module |
| `@deepseek-ai/dsh-client-ui-settings-account` | `mobilework.ts` owns Remote access, restore/probe/expiry, balance coalescing and SIM operations behind a snapshot patch; `sim-ui.ts` is the leaf barrel for `SimSlider` and dictionaries; `simBalanceUnit` is locale-owned; the account plugin stays a thin consumer | Settings sign-in surface, sidebar identity and balance, expiry reset, without embedding MobileWork behavior in the DeepSeek flow |
| `@deepseek-ai/dsh-client-ui-primitives` | `Menu.header` slot rendered above the scrolling viewport | Account card pinned above menu rows |
| `@deepseek-ai/dsh-liveshare` | Seven `mobilework/*` endpoints classified `owner-only` | Permission boundary for the new Remotes |
| Generators, catalogs, and docs | `api-catalog.ts`, subsystem pages, config catalog, doc graphs, README allowlist, package reference, and upgrade guide | New service is discoverable and the default-composition change is auditable |
| Build support | `tsconfig.base.json` path, `tsconfig.host.json` reference, `pnpm-lock.yaml` links, package dependencies | Source-plane resolution and Host compilation |

### Desktop welcome sign-in

Desktop already mounts the SIM service and account UI in the workspace through `@dsh/default`, and `dshDesktop` makes the same Remote namespace available there. The remaining Desktop-only surface is the pre-workspace welcome window, whose renderer and IPC bridge are separate from the account settings UI. Add a SIM entry to the welcome entry page and a dedicated SIM page that reuses `SimSlider` from `ui-settings-account` and the account locale dictionaries. The welcome renderer keeps the same interaction contract as the settings dialog: phone input, slider release starts verification, a 60-second button countdown, manual retry, a red rejection banner, and workspace entry on success.

Welcome IPC adds state/start/cancel/complete channels; the welcome backend forwards state/start/cancel to `mobilework/getState`, `mobilework/startSimSignIn`, and `mobilework/cancelSimSignIn` through the existing generic `invoke`. The `complete` channel is handled locally by the main process: `completeSimSignIn` calls `enterWorkspace` and does not call `mobilework/signOut`. Closing the welcome window without entering the workspace cancels any active SIM attempt. Desktop Host configuration stays environment-driven through the same `OIDC_BASE_URL`, `MOBILEWORK_SIM_CLIENT_ID`, and `MOBILEWORK_PRODUCT_VERSION` values as Web; no credential or backend host is hardcoded in the renderer.

### Authorization flow in dsh

`mobilework-account` registers `ctx.authorization.registerFlow` with key `credentialKey('mobilework-account', 'default')` and a single `sim` method. `ctx.authorization.begin()` therefore selects SIM without an explicit method, and the primary UI action passes `method: 'sim'` explicitly. The browser tab starts the existing DeepSeek account flow under its own key; it is not a method of the MobileWork flow. The flow's `run(session)` starts the push, publishes phase changes through the service state for the slider challenge, waits on `AbortSignal.any([session.signal, deadline.signal])`, and calls `session.commit()` with a v1 grant only after profile and legitimacy checks pass. There is no module-level singleton for the active poll; the service owns at most one in-flight attempt per credential key, and cancellation is observable through `session.signal` and `ctx.authorization.cancel(key)`.

The grant payload is `{ version: 1, token, issuer, user? }` with its own zod schema. It must not be written to `deepseek-account-platform/default`, whose schema and issuer rules would reject or delete it. At finish time the service tries `Bearer <normalized>`, the raw token value, and `<tokenHead> <normalized>` against plaintext userinfo, then reuses the accepted Authorization header for the encrypted profile POST and the legitimacy check. Logs include a masked phone number, state length, accepted header candidate index, and legitimacy warning code only; tokens, full phone numbers, and slider answers never enter logs or Remote views.

### Account lifecycle and balance

Session liveness uses `GET ${OIDC_BASE_URL}/gm/client/ping` with `X-MW-Version` and the Authorization header candidate accepted by `finishLogin()`. The accepted candidate must be persisted with the grant (or re-derived from `token`/`tokenHead`) and reused by `probeSession()`, `getRemainTokenCount()`, `getUsagePageUrl()`, and `remoteLogout()`; a hardcoded `Bearer <token>` is not sufficient because login deliberately accepts raw and composed header shapes. A new Remote `probeSession()` returns `active` for business code `200`, `expired` for HTTP `401/403` or a non-success business code, and `unknown` for transport errors or `5xx`. Only `expired` clears the stored grant; `unknown` keeps the session because a transient outage must not destroy a usable credential. Clearing a grant from the periodic probe MUST be observable by the renderer so it drops `AccountSnapshot.mobileworkUser`, `mobileworkBalance`, and `mobileworkBalanceStatus` and shows the sign-in prompt. The client subscribes to the already-forwarded `credentials/record-updated` Remote event and re-reads `mobilework.getState()`; when the user is absent it clears the three snapshot fields and the balance card. An explicit `probeSession()` RPC returning `expired` applies the same client-side reset. Without that observation the sidebar keeps a stale signed-in identity until a full reload. Startup restore publishes `mobileworkUser` from `getState()` and triggers a one-shot `probeSession()`; an `expired` result follows the same expiry path as the periodic probe. A configurable `sessionProbeIntervalMs` controls periodic probing while the app is open; `sessionProbeTimeoutMs`, `logoutTimeoutMs`, and `balanceTimeoutMs` are validated config fields, not plugin-local tunables.

Logout uses `GET ${OIDC_BASE_URL}/gm/user/logout?access_token=<access token>` as a best-effort server-side invalidation before the existing local `signOut()` deletes `mobilework-account/default`. A failed, slow, or non-2xx logout response never blocks local cleanup. The full URL and token never enter logs; only a sanitized status or error class is recorded. Web and Desktop keep calling the same `mobilework/signOut` RPC, so this is a Host-side behavior change rather than a renderer contract change.

Balance uses `POST ${origin}/mw2yunxi/tokensmgr/api/tokensCheck/getRemainTokenCount` with `Authorization: Bearer <token>`, `Accept: application/json`, `Content-Type: application/json`, and body `{}`. A new Remote `getRemainTokenCount()` accepts business code `200`, parses a finite number or numeric string from `data`, and returns a client-safe discriminated union without throwing into the renderer: `{ ok: true, balance: number | null }` for a valid response (`balance: null` only when `data` is absent or non-numeric), or `{ ok: false, error: string }` for transport/business failures. The renderer shows "balanceUnavailable" for `ok: false` and keeps the refresh action enabled. The UI divides the returned value by `10000` and formats two decimals with thousands separators, matching the MobileWork `万Token` display; the request timeout is a validated `balanceTimeoutMs` config field.

The usage-page jump uses `POST ${OIDC_BASE_URL}/gm/oauth/code` with PKCE fields (`response_type`, `client_id`, `state`, `nonce`, `target: WEB`, `code_challenge`, `code_challenge_method: S256`, and optional `redirect_uri`). The backend response contains only `code`, `grant_type`, and `state`; `code_verifier` is NOT returned and must be the locally generated PKCE verifier whose SHA-256 was sent as `code_challenge`. The Remote builds `${origin}/mw2yunxi/bbsweb/#/agentCenter/myUsage?state=...&code_verifier=...&code=...&grant_type=...&platform=mobilework` and treats a missing `code`/`state`/`grant_type` as an invalid response. A new Remote `getUsagePageUrl()` returns the URL without opening it. Web opens a blank window synchronously in the click handler (browsers block `window.open` after an `await`), writes the returned URL into `popup.location.href`, clears `popup.opener`, and closes the popup with a localized toast on failure; Desktop keeps the main-process external-link seam. `oidcClientId` is an explicit config field, preferring `MOBILEWORK_OIDC_CLIENT_ID` with a documented fallback to `MOBILEWORK_SIM_CLIENT_ID`.

`AccountSnapshot` gains `mobileworkBalance` and `mobileworkBalanceStatus`. The sidebar "更多" menu shows a top account card with the surname avatar, login name, a balance row with a refresh action, and a clickable balance value that opens the usage page. Balance failures show a localized unavailable state and do not disable sign-out or other menu actions.

### Deferred model integration

This change does not modify `DeepSeekAuthKind`, `deepseek-auth`, web search or speech consumers, and adds no LLM provider. The service may expose `resolveRequestCredential(endpoint)` for the later plan, but it is not wired into any request-auth seam here. Login success is established by the committed grant and can be verified later by using the token against moma LLM in the separate plan.

### Identity mutual exclusion

DeepSeek and MobileWork credentials are mutually exclusive: at most one identity may be signed in at a time. Both Host services check the other credential before starting an authorization flow — `deepseek-account.startSignIn()` throws `PlatformAuthError('conflict')` when a MobileWork grant exists, and `mobilework-account.startSimSignIn()` returns a `conflict` failed view when a DeepSeek grant exists. The renderer disables the alternative sign-in entry and shows localized `conflict` / `simConflict` copy. Switching identities requires signing out first; sign-out only removes the current service's grant.

### Default login UI in dsh

The Host service exposes Remote methods `startSimSignIn`, `cancelSimSignIn`, `getState`, `signOut`, `probeSession`, `getRemainTokenCount`, and `getUsagePageUrl` under its own namespace; the client reads the latest attempt from `getState()` on each call. `startSimSignIn` submits the phone, returns a slider challenge on the first call, accepts `ant`/`dogJson` on the retry, and polls until a terminal result. Cross-plugin `accountSignIn.open()` also opens on SIM. The view uses the service's `MobileworkView` projection, and new copy enters all eight dictionaries in `src/client/locales.ts` with paired README metadata.

The SIM dialog is the only sign-in surface in the settings dialog: it has no DeepSeek account button and its primary action is "登录". Phone entry starts a push. When the backend returns `4006`, `SimSlider.tsx` renders the background and template images with a separate track below them; releasing the pointer computes the `ant` id and `dog` trace and immediately calls `startSimSignIn` with that challenge. The phone verification starts at once, and the primary button becomes a 60-second countdown. When the countdown ends the button returns to an enabled "登录" and waits for a manual click; no automatic retry occurs. A backend rejection is shown as a red banner with the sanitized backend message.

A successful sign-in closes the dialog and returns to the main page. The client publishes the returned `MobileworkView.user` into `AccountSnapshot.mobileworkUser`; the sidebar "更多" entry shows `realName` or `userName` and an avatar containing the first character of that name. The dialog itself no longer renders a success panel. On startup the client calls `mobilework.getState()` and restores `mobileworkUser` from the stored Host grant, so a browser refresh keeps the visible login state. When only MobileWork is present, "Sign out" calls `mobilework.signOut()` and clears both the snapshot and the Host grant. When DeepSeek and MobileWork grants coexist, the design must state which identity the single "Sign out" action removes (and whether it removes both) before implementation; the current `profileLabel ?? mobileworkLabel` fallback must be covered by that decision and by an acceptance test. The settings sidebar no longer renders the remote `ConnectionIndicator` "reconnecting" pill.

### Composition and configuration in dsh

The service plugin mounts in `packages/bundle/base/cordis.patch.yml`, and its bare plugin name enters `packages/bundle/base/package.json` dependencies, so `acp`, `web`, `headless`, and `sdk` profiles all receive SIM by default. No optional bundle or product-policy exception is needed. Changing default composition is externally perceptible and needs an upgrade guide in the same change. Deployment-varying values are validated plugin config fields from `cordis.yml`: `baseUrl`, `clientId`, `clientType`, `clientVersion`, `pollIntervalMs`, `waitTimeoutMs`, `requestTimeoutMs`, `packageLegitimacyEnforce`, `oidcClientId`, `usageRedirectUri`, `sessionProbeIntervalMs`, `sessionProbeTimeoutMs`, `logoutTimeoutMs`, and `balanceTimeoutMs`. `oidcClientId` prefers `MOBILEWORK_OIDC_CLIENT_ID`, falls back to `MOBILEWORK_SIM_CLIENT_ID`, then to `SMS_CLIENT_ID`; `clientId` accepts `MOBILEWORK_SIM_CLIENT_ID` or `SMS_CLIENT_ID`, and `clientVersion` accepts `MOBILEWORK_PRODUCT_VERSION` or `X_MW_VERSION`. Missing `oidcClientId` fails the usage-page RPC loudly. `sim` is a fixed product default, not a tunable.

### Session and verification in dsh

A login method alone does not add a model-visible input, so `SESSION_FORMAT_VERSION` stays unchanged. Tests cover push codes, object-shaped `4006` captcha parsing, token normalization and Authorization candidates, legitimacy `0`/`200`/`5xx`/explicit-rejection and beta skip cases, poll terminal and transient states, timeout and cancellation, grant rejection, and the default method/tab. Client tests cover slider pointer drag and trace generation, release-to-verify, 60-second button countdown with manual retry, red rejection banner, dialog close on success, sidebar name/initial, and startup identity restore. Each new product-visible plugin gets a REAL-composition test; a shipped-profile test asserts SIM is mounted by default, and the UI adds English and Chinese component snapshots. Verifying the token against moma LLM is a separate plan and is not tested here.

## Alternatives considered

**Reuse the DeepSeek account flow and grant key.** This avoids a new service, but a MobileWork token has a different issuer, gateway header, and profile contract. Writing it to `deepseek-account-platform/default` fails schema and issuer validation, and overloading the browser method hides two identity systems in one flow.

**Copy MobileWork Electron IPC code into dsh.** MobileWork's `sim-login.mjs` depends on its own logger, OTel fetch wrappers, SM4 session store, and renderer preload. dsh has different seam boundaries and no renderer slider source, so a literal copy cannot be assembled or tested here.

**Read the local SIM card or telephony API.** The upstream protocol pushes to the phone and waits for confirmation; it does not read a UICC. Native SIM access would be a different feature and would not interoperate with the backend.

**Keep the plugin in an optional bundle.** This makes SIM an opt-in extra. The requirement is a default sign-in path, so the service belongs in the base bundle; an optional bundle would leave browser sign-in as the default.

**Keep DeepSeek browser sign-in as the default and add SIM as a second tab.** This preserves existing behavior but contradicts the requested default. The browser method stays available, while SIM owns the primary action and the initially selected tab.

**Wire the grant into `deepseek-auth` and add an LLM provider in this change.** This would make the token immediately usable, but model integration is explicitly deferred to a separate moma LLM plan. Doing it here would force kind-union and closed-union consumer changes before there is a designed model route.

## Acceptance criteria

- The overall architecture diagram keeps the `existing`/`modified`/`new`/`external` acceptance markers, and the English and Chinese versions use a verbatim-identical Mermaid block.
- A SIM attempt handles push `302`, push `4006`, polling `302` then `200`, explicit rejection codes, timeout, cancellation, and transient network errors without creating a session on cancel.
- The normalized token is committed only under `mobilework-account/default` with a valid v1 grant; the DeepSeek grant is untouched.
- `ctx.authorization.begin()` without a method selects `sim`, the UI opens on the SIM tab, and the primary sign-in action starts a SIM attempt.
- The service plugin is present in every shipped profile through the base bundle, `verify-product-use` passes without a policy exception, and an upgrade guide records the default-composition change.
- No changes are made to `DeepSeekAuthKind`, `deepseek-auth`, web or speech consumers, or LLM provider packages; DeepSeek browser sign-in remains available as a fallback.
- Logs and Remote views contain no full phone number, slider answer, or token; failed profile or legitimacy checks block sign-in.
- The settings UI keeps all eight locales in sync and passes `verify-client-ui-i18n` and translation pairing.
- Slider release starts phone verification immediately; the login button shows a 60-second countdown and waits for a manual click after it ends; no DeepSeek account button appears in the SIM dialog.
- A successful sign-in closes the dialog, shows the login name and first-character avatar under "更多", and remains visible after a browser refresh through `mobilework.getState()`; `signOut()` clears both the snapshot and the Host grant.
- The legitimacy check reuses the accepted Authorization header and allows backend `5xx` as an outage while still failing closed on explicit rejection; the settings sidebar does not render the reconnect indicator.
- Desktop welcome exposes the same SIM flow before workspace entry, reuses the slider and account locale, forwards state/start/cancel/complete over Welcome IPC, enters the workspace on success, and treats an existing MobileWork grant as authenticated at startup.
- Startup and periodic `probeSession()` distinguish `active`, `expired`, and `unknown`; only `expired` clears the grant, while `unknown` keeps the session. An `expired` probe deletes the grant, and the `credentials/record-updated` listener makes the renderer clear `mobileworkUser`, `mobileworkBalance`, and `mobileworkBalanceStatus` and show the sign-in prompt.
- Liveness, balance, usage URL, and logout requests reuse the Authorization header candidate accepted at login; a hardcoded `Bearer <token>` alone is not sufficient.
- `signOut()` calls the best-effort remote logout without logging the token and always deletes the local grant; balance queries and usage-page URLs stay in the Host and never expose the token to renderers. With both DeepSeek and MobileWork grants present, the documented "Sign out" identity policy is covered by an acceptance test.
- The usage-page `code_verifier` comes from the locally generated PKCE verifier, never from the `/gm/oauth/code` response; Web allocates the popup synchronously in the click handler so the browser does not block it.
- The "更多" account card shows localized balance formatted as `万Token`, supports refresh, and opens the configured "我的用量" page on click; `ok: false` balance results show the unavailable copy while refresh stays enabled.

## Risks

Making the MobileWork service part of the base bundle changes every shipped profile and puts SIM first for new users. Existing DeepSeek users still have DeepSeek-only routes through their own entry points, but the settings SIM dialog intentionally does not expose a browser fallback; that product decision must stay visible in the upgrade guide.

The Tianai slider renderer is implemented in the account settings UI, so the `4006` branch no longer depends on an external captcha provider; its drag trace must continue to match the backend's expected `dog` shape. The installation legitimacy endpoint is tied to a MobileWork client version and requires the accepted Authorization header; dsh is not a MobileWork installer, so explicit rejection still blocks sign-in, while a `5xx` response is logged and allowed as a backend outage. This keeps a backend fault from stranding a client whose token and profile already passed, but it also means a temporary 5xx does not prove installation legitimacy.

Best-effort logout and `unknown` probe handling intentionally favor availability over immediate invalidation: a failed remote logout or a `5xx` probe leaves a locally usable credential until the next explicit `expired` result or user sign-out. Balance and usage-page requests add two more authenticated backend calls, so their URLs and responses must never be logged with tokens, and the `万Token` divisor is part of the display contract rather than a local presentation guess.

The committed token has no runtime consumer until the moma LLM plan lands, so this change establishes identity but cannot exercise the end-to-end product value. Verification must rely on the grant and the deferred token check, and the later plan must define the kind, headers, and model route before the token is used in production.
