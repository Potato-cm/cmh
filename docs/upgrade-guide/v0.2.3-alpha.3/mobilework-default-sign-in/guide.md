---
kind: upgrade-guide
description: "The default sign-in path becomes MobileWork SIM, and the base bundle requires new MobileWork configuration keys."
---

# Default sign-in becomes MobileWork SIM

English | [中文](guide.zh.md)

## Change

The base bundle now mounts `@deepseek-ai/dsh-mobilework-account`. The account dialog opens on the SIM tab, and `accountSignIn.open()` starts a SIM attempt instead of the DeepSeek browser flow. DeepSeek browser sign-in remains available through the browser tab. This affects every shipped profile (`acp`, `web`, `headless`, `sdk`) and every client that calls `accountSignIn.open()`.

The SIM flow reads `baseUrl`, `clientId`, and `clientVersion` from the plugin config. The base patch sources them from `OIDC_BASE_URL`, `MOBILEWORK_SIM_CLIENT_ID` (or `SMS_CLIENT_ID`), and `MOBILEWORK_PRODUCT_VERSION` (or `X_MW_VERSION`). The SIM/SMS client ID is not the OIDC authorization client ID. When they are absent the application still loads, but a SIM attempt reports a configuration error.

## Migration

1. If your deployment needs SIM sign-in, set `OIDC_BASE_URL` to the full auth base including its mount path, for example `http://host:port/mw2yunxi/rbacmgr/api`, and set `MOBILEWORK_SIM_CLIENT_ID` to the SIM/SMS client ID (for example `862399690438881280`). Set `MOBILEWORK_PRODUCT_VERSION` to the product version forwarded as `X-MW-Version`; the backend rejects mismatched clients.
2. If your deployment uses only DeepSeek accounts, leave those variables unset and use the separate DeepSeek account entry in account settings. The SIM dialog has no browser tab; you do not need to remove the plugin.
3. If you compose a custom profile without the base bundle, add `@deepseek-ai/dsh-mobilework-account` to your patch only when you need the SIM path.

Confirm the migration by opening the account sign-in dialog: SIM is selected first, and a configured deployment sends a phone confirmation without a browser window.
