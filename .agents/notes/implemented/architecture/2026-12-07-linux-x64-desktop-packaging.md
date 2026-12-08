# Agent Note: Add a linux-x64 Desktop release target from the available UOS runner

Status: implemented

English | [中文](2026-12-07-linux-x64-desktop-packaging.zh.md)

This note extends [package and update the Electron desktop application](2026-08-25-electron-desktop-packaging-and-updates.md) and [channel convergence and decoupled publishing](2026-11-25-desktop-channel-convergence-and-decoupled-publishing.md) for a Linux x64 release. It partially supersedes their fixed target list, artifact qualification, and platform-specific feed vocabulary for Linux release builds only; their macOS and Windows rules remain in force. `linux-arm64` is outside this note and needs a separate native runner and proposal.

## Problem

Desktop packaging and publication recognized only `mac-arm64`, `mac-x64`, and `win-x64`. The target registry, build-path resolver, package scripts, update headers, publisher routes, and CI workflows rejected `linux-x64` before any build started.

The native payload was already available. `native/system` ships glibc and musl `system.node` plus `landlock-run` for `linux-x64`, the primary runtime lock names the target, and the Office kit resolves `linux-x64-glibc` engines. The missing work was Desktop target plumbing, Electron Linux runtime extraction, AppImage packaging, Linux update feeds, a publication qualification for unsigned Linux artifacts, and a release runner.

Linux cannot inherit the Windows or macOS release rules. Windows artifacts carry Authenticode signatures and macOS artifacts carry notarization; Linux has neither. Treating an unqualified Linux build as `signed` or `notarized` would weaken the publisher's existing gate, while treating every Linux build as `unsigned` would make release publication impossible under the current qualification policy.

The available host is UOS Desktop 20 x86_64 with glibc 2.28, Node 24.22.3, pnpm 11.28.5, gcc 8.3.0, make, tar, bwrap, and fusermount. It lacks g++, clang++, cmake, patchelf, and fusermount3. The installed Electron 44.11.5 starts on this host and its ELF requires up to `GLIBC_2.25`; the in-tree `linux-x64` glibc addon requires only `GLIBC_2.2.5`. Those versions establish the host's native payload baseline. A release plan that assumes an Ubuntu 24.04 image cannot run on this machine.

## Decision

The fixed `linux-x64` target uses the available UOS Desktop 20 x86_64 machine as its release runner. `linux-x86` means `amd64`; 32-bit `ia32` stays out of scope. The target packages as an AppImage and publishes under the Linux-only `verified` qualification after integrity checks and packaged smoke tests pass.

```text
UOS 20 x64 release runner
  -> package:desktop:linux:x64 --check
  -> build:official
  -> release pack + runtime preparation + electron-builder --linux --x64
  -> smoke-packaged-runtime on linux-unpacked
  -> retain-desktop-ci with qualification=verified
  -> desktop-publish feed and fixed installer
```

### Compatibility guardrails

Existing `mac-arm64`, `mac-x64`, and `win-x64` commands, host checks, environment files, artifact names, signatures, notarization, feeds, qualification, and workflows keep identical behavior. Shared source files changed only by adding Linux branches behind `platform === 'linux'` or a `linux-` target name; no existing branch default or return value changed.

Linux uses new `.env.linux`, `.desktop-build/targets/linux-x64/`, `desktop-linux` feed headers, a `verified` qualification, and one new workflow. It does not reuse macOS or Windows credentials, artifact names, or qualification states.

`prepare-runtime.ts` and `smoke-packaged-runtime.ts` add Linux path branches without editing the Windows or macOS path construction. `electron-builder-config.mjs` adds `linux.icon` and a Linux-specific `libreoffice-kit-linux-x64-glibc` unpack pattern without changing `extraResources` or the existing unpack patterns used by other targets.

`desktop-package-environment.mjs` branches explicitly on Linux instead of treating every non-macOS target as Windows. `packageTarget()` keeps its Windows signing stage and pack concurrency lookup on the Windows branch; Linux uses its own settings lookup.

Publisher qualification and website-installer checks use an explicit map: Windows stays `signed`, macOS stays `notarized`, Linux adds `verified`. Existing feed names and fixed installer filenames stay unchanged.

Tests keep every macOS and Windows assertion. Assertions that previously rejected Linux targets became positive Linux coverage, and all new Linux tests are additive.

### Target and host plumbing

`package-target.ts` carries `platform: 'linux'`, the `--linux` builder selector, the `linux-x64` target entry, and host validation that rejects any non-Linux or non-x64 host. `desktop-build-paths.mjs` maps the target to `platform: 'linux', arch: 'x64'` and owns a target-scoped `.desktop-build/targets/linux-x64/` tree. `--skip-notarization` is rejected for Linux because it is a macOS-only switch.

The toolchain preflight accepts `platform: 'linux'` and keeps its archive probe; Linux packaging does not build native addons, so it does not require C++. `desktop-package-environment.mjs` reads `.env.linux` or a Linux machine preset, validates shared update and policy settings for release builds, and skips signing credentials. Local unsigned packaging uses `localLinuxPackageEnvironment()`. `desktop-build-version-discovery.ts` maps `linux-x64` to Linux update paths while preserving the existing macOS and Windows results.

### Artifact and qualification

The electron-builder Linux configuration emits an AppImage named `deepseek-harness-<version>-linux-x64.AppImage` with executable name `deepseek-harness` and the existing brand icon. `verified` records that the full build, runtime verification, artifact checksums, and packaged smoke test succeeded without an operating-system signature. The publisher accepts `verified` only for Linux targets and keeps `signed` for Windows and `notarized` for macOS. The fixed download is `dsh-latest-linux-x64.AppImage`.

The AppImage carries its block map inside the installer; the build does not emit a separate `.AppImage.blockmap`. The release evidence chain relies on HTTPS object storage, SHA-512 checks before upload, runner-name routing, and the retained build manifest. The publisher continues to reject `unsigned` and `unnotarized` packages.

### Payload and native capabilities

Runtime preparation locates the Linux Electron executable, grants it executable permission, and installs the POSIX `dsh` launcher with executable permission. Native addon verification recognizes ELF64 images with `e_machine` 62 for x64, so each `dsh.native` package in the prepared tree is checked by architecture, record, and hash. The in-tree `linux-x64` glibc addon and Electron 44.11.5 both fit the host's glibc 2.28.

Linux ships no shared-texture or frame-forwarding addon. Main omits `frameReceiverPath`, the Host treats that option as optional, and the frame-forwarding service already reports the capability as unsupported before loading an addon. Office native preview remains disabled through the existing capability gate and falls back to renderer preview.

### Update and publication

The update provider sends `x-client-platform: desktop-linux`. Feed naming adds `stable-linux.yml` and `nightly-linux.yml` beside the existing `stable[-mac].yml` and `nightly[-mac].yml` names. Upload planning validates the AppImage, metadata, and checksum agreement before any COS write, and the embedded block map stays inside the AppImage.

The publisher registers one Linux workflow, `.github/workflows/linux-x64-package.yml`, and routes it back to this host through the `dsh-linux-x64-package` label. The qualification schema accepts `verified`; retention records the exact workflow, runner, target, and attempt. The website installer path accepts the Linux AppImage extension.

### Change inventory

| Area | Change |
|---|---|
| Target plumbing | `package-target.ts`, `desktop-build-paths.mjs`, `desktop-toolchain-preflight.ts`, `desktop-package-environment.mjs`, `desktop-build-version-discovery.ts`, root and Desktop `package.json` |
| Runtime preparation | `prepare-runtime.ts`, `prepare-cli.ts`, `smoke-packaged-runtime.ts`, `native-package-builds.mjs` |
| Packaging | `electron-builder-config.mjs`, Linux icon, `libreoffice-kit-linux-x64-glibc` unpack pattern |
| Shell identity | `main.ts`, `platform-view.ts`, `mandatory-update-policy.ts`, deepseek-account client headers and config, `cordis.patch.yml` |
| Update and upload | update provider, publisher environment, upload plan, upload target, retention script |
| Publication | publish target schema, route, qualification, website installer |
| CI | one `linux-x64` package workflow, runner mapping for this host, Linux packaging and publishing templates |
| Tests and docs | positive Linux target coverage, Linux feed and qualification coverage, updated packaging and publishing guides |

### Verification

- `package:desktop:linux:x64 --check` passes on this UOS host and rejects mismatched hosts before building.
- `linux-x64` produces an AppImage, update metadata, and a release record under its own build path.
- Packaged runtime smoke verifies Linux ELF addons, the glibc Office engine, launcher files, and the installed Electron 44.11.5 startup on glibc 2.28.
- Update clients send `desktop-linux`, and upload plans validate Linux metadata and checksums before any COS write.
- Publication accepts `verified` only for Linux targets, continues to reject `unsigned` and `unnotarized`, and leaves Windows and macOS qualification checks unchanged.
- Retention and route validation identify the exact workflow, runner, target, and attempt for the `linux-x64` package.
- Focused Linux, publisher, account, packaging, and workflow tests pin the target, header, feed, qualification, and runner behavior.

## Alternatives considered

**Include `linux-arm64` in this change.** Rejected because no native arm64 runner is available and this x64 host cannot qualify an arm64 release. A separate proposal will own the arm64 workflow, runner, and qualification when that machine exists.

**Ship `deb` or `rpm` first.** Rejected because AppImage is already configured, needs no installer signing hierarchy, and keeps one artifact per target. Distribution packages remain a later capability with their own repository signing and upgrade rules.

**Publish Linux builds under the existing `unsigned` qualification.** Rejected because the publisher explicitly blocks `unsigned` artifacts from test, production, and update feeds. Weakening that rule would also let debugging packages from other platforms enter release paths.

**Port shared-texture and frame-forwarding addons to Linux.** Rejected because the sources use IOSurface and Direct3D handles. The capability system already reports these transports as unsupported on Linux and Office preview already falls back.

**Wait for an arm64 runner and ship both Linux targets together.** Rejected because it blocks x64 delivery and forces unrelated qualification evidence into this change. Keeping one target and one runner per decision preserves a single evidence chain.

**Add a musl Desktop target at the same time.** Rejected because this release uses the glibc Office engine and a glibc host. musl desktop support needs its own engine and runner qualification.

## Consequences

The release matrix now includes `linux-x64` with an AppImage artifact, a dedicated self-hosted runner, and a Linux-only `verified` qualification. Native system, primary runtime, and Office payloads run unchanged on the supported glibc host.

Linux artifacts have no operating-system signature. Release trust depends on the build host, HTTPS object storage, SHA-512 checks, runner routing, and retained manifests rather than platform code signing.

Linux support is glibc-only and excludes 32-bit x86 and musl. Shared-texture and frame-forwarding addons are absent, so frame forwarding reports unsupported and Office preview uses the renderer fallback.

Adding `'linux'` to the Desktop platform identity changes account and policy headers to `desktop-linux`, while macOS and Windows header values remain byte-identical.

The new workflow, environment templates, publisher target, and qualification branch add release-surface area that must be kept aligned with the existing mac/win workflows.

A future Electron bump can raise the glibc baseline. The installed Electron 44.11.5 starts on UOS 20 with `GLIBC_2.25` requirements, below the host's glibc 2.28; any Electron upgrade must repeat this check before this host remains qualified.
