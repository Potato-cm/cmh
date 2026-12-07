---
description: "Default MobileWork SIM sign-in: push a confirmation to the phone, poll for the result, verify the account, and store an independent grant."
kind: "package-reference"
---

# @deepseek-ai/dsh-mobilework-account

English | [中文](README.zh.md)

## Summary

This service owns the default MobileWork sign-in path. It registers the `sim` authorization flow under `mobilework-account/default`, pushes a confirmation to the phone, polls until the phone confirms or the attempt times out, verifies the profile and installation, and commits a v1 grant under `ctx.credentials`.

The token is a MobileWork/九天 credential, not a DeepSeek credential. It is never written into `deepseek-account-platform/default`. The `mobilework` Remote namespace exposes `getState`, `startSimSignIn`, `cancelSimSignIn`, `probeSession`, `getRemainTokenCount`, `getUsagePageUrl`, and `signOut`; no token, full phone number, or slider answer leaves the Host.

## Table of Contents

- [Use this package](#use-this-package)
- [Dev Note](#dev-note)

<a id="use-this-package"></a>

## Use this package

Configure `baseUrl` with the full auth mount path and the SIM/SMS `clientId`, not the OIDC authorization client ID. The default bundle reads them from `OIDC_BASE_URL`, `MOBILEWORK_SIM_CLIENT_ID` (or `SMS_CLIENT_ID`), and `MOBILEWORK_PRODUCT_VERSION` (or `X_MW_VERSION`); a profile that leaves them empty still loads, but a SIM attempt immediately reports a configuration error.

`baseUrl` is the auth origin plus its mount path, for example `http://host:port/mw2yunxi/rbacmgr/api`. The model gateway is not consumed by this package; a later integration owns that route.

A `4006` push response returns a slider challenge to the caller. The caller submits `ant` and a JSON-serialized `dog` trace on the retry. A `302` response starts polling every `pollIntervalMs` until `waitTimeoutMs` expires. A terminal error, cancellation, or sign-out never writes a grant.

<a id="dev-note"></a>

## Dev Note

The SIM protocol is server-push plus phone-confirmation; it does not read a local UICC. The grant uses its own key and schema because MobileWork tokens have a different issuer and gateway contract from DeepSeek tokens.

## Model Experience

None, as SIM account authorization registers no model context or tools; its grant affects a deferred gateway route only.

#### KV Cache effect

No KV-cache effect.

## Known Limitations and Deferred Work

- The Tianai slider is rendered by the account settings UI; this service accepts the serialized `ant`/`dog` trace produced by that component.
- The installation legitimacy check is fail-closed on explicit rejection when `packageLegitimacyEnforce` is enabled. A backend `5xx` response is treated as a check outage and logged, not treated as a rejection.
- The model gateway integration is deferred to a separate moma LLM plan.
