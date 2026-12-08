# Agent Note: 从现有 UOS 主机新增 linux-x64 Desktop 发布目标

Status: implemented

[English](2026-12-07-linux-x64-desktop-packaging.md) | 中文

本记录为 Linux x64 发布扩展[打包并更新 Electron 桌面应用](2026-08-25-electron-desktop-packaging-and-updates.zh.md)与[更新渠道收敛和发布解耦](2026-11-25-desktop-channel-convergence-and-decoupled-publishing.zh.md)。它仅在 Linux 发布构建上部分取代上述记录中的固定目标列表、产物资质和平台专属更新源命名；macOS 与 Windows 规则继续有效。`linux-arm64` 不在本记录范围内，需要独立的原生 runner 和提案。

## 问题

Desktop 打包与发布此前只识别 `mac-arm64`、`mac-x64` 和 `win-x64`。目标注册表、构建路径解析、打包脚本、更新请求头、发布路由和 CI 工作流都会在构建开始前拒绝 `linux-x64`。

原生负载已经具备。`native/system` 为 `linux-x64` 提供 glibc 与 musl 版 `system.node` 和 `landlock-run`，primary runtime 锁定文件已列出该目标，Office kit 也能解析 `linux-x64-glibc` 引擎。缺口集中在 Desktop 目标接线、Electron Linux 运行时解压、AppImage 打包、Linux 更新源、面向未签名 Linux 产物的发布资质，以及发布 runner。

Linux 不能沿用 Windows 或 macOS 的发布规则。Windows 产物带 Authenticode 签名，macOS 产物经过公证，Linux 两者都没有。把未验收的 Linux 构建标记为 `signed` 或 `notarized` 会削弱发布方现有门槛；把所有 Linux 构建都标记为 `unsigned` 又会让当前资质策略下的发布无法进行。

可用主机是 UOS Desktop 20 x86_64，glibc 2.28，Node 24.22.3，pnpm 11.28.5，gcc 8.3.0，并有 make、tar、bwrap 和 fusermount。它缺少 g++、clang++、cmake、patchelf 和 fusermount3。已安装的 Electron 44.11.5 可在本机启动，其 ELF 最高要求 `GLIBC_2.25`；仓库内的 `linux-x64` glibc addon 只要求 `GLIBC_2.2.5`。这些版本确定了本机原生负载基线。任何假定 Ubuntu 24.04 镜像的发布方案都无法在这台机器上运行。

## 决策

固定目标 `linux-x64` 使用可用的 UOS Desktop 20 x86_64 机器作为发布 runner。`linux-x86` 指 `amd64`，32 位 `ia32` 不在范围内。该目标以 AppImage 形式打包，并在完整性检查与打包后冒烟测试通过后，以仅 Linux 可用的 `verified` 资质发布。

```text
UOS 20 x64 release runner
  -> package:desktop:linux:x64 --check
  -> build:official
  -> release pack + runtime preparation + electron-builder --linux --x64
  -> smoke-packaged-runtime on linux-unpacked
  -> retain-desktop-ci with qualification=verified
  -> desktop-publish feed and fixed installer
```

### 兼容性护栏

现有 `mac-arm64`、`mac-x64` 与 `win-x64` 的命令、主机校验、环境文件、产物名、签名、公证、更新源、资质和工作流保持行为一致。共享源文件只在 `platform === 'linux'` 或 `linux-` 目标名之后增加 Linux 分支；现有分支默认值与返回值没有改变。

Linux 使用新的 `.env.linux`、`.desktop-build/targets/linux-x64/`、`desktop-linux` 请求头、`verified` 资质和一个新工作流。它不复用 macOS 或 Windows 的凭据、产物名和资质状态。

`prepare-runtime.ts` 与 `smoke-packaged-runtime.ts` 只增加 Linux 路径分支，不改写 Windows 或 macOS 的路径构造。`electron-builder-config.mjs` 只增加 `linux.icon` 与 Linux 专属的 `libreoffice-kit-linux-x64-glibc` 解包模式，不改变 `extraResources` 或其他目标已有的解包模式。

`desktop-package-environment.mjs` 显式按 Linux 分支，不再把所有非 macOS 目标当作 Windows。`packageTarget()` 的 Windows 签名阶段与并发设置查询继续留在 Windows 分支；Linux 使用自己的设置查询。

发布方资质与官网安装包校验使用显式映射：Windows 仍为 `signed`，macOS 仍为 `notarized`，Linux 新增 `verified`。现有更新源名称与固定下载文件名保持不变。

测试保留所有 macOS 与 Windows 断言。原本拒绝 Linux 目标的断言改为正向 Linux 覆盖，所有新增 Linux 测试均采用追加方式。

### 目标与主机接线

`package-target.ts` 携带 `platform: 'linux'`、`--linux` builder 选择器、`linux-x64` 目标条目和主机校验；非 Linux 或非 x64 主机在构建前被拒绝。`desktop-build-paths.mjs` 将目标映射为 `platform: 'linux', arch: 'x64'`，并持有目标专属的 `.desktop-build/targets/linux-x64/` 目录。`--skip-notarization` 对 Linux 报错，因为它是 macOS 专属开关。

工具链预检接受 `platform: 'linux'` 并保留归档探测；Linux 打包不构建原生 addon，因此不要求 C++。`desktop-package-environment.mjs` 读取 `.env.linux` 或 Linux 机器预设，正式构建校验共享更新与策略设置，但不读取签名凭据。本地无签名打包使用 `localLinuxPackageEnvironment()`。`desktop-build-version-discovery.ts` 把 `linux-x64` 映射到 Linux 更新路径，同时保持 macOS 与 Windows 的现有结果。

### 产物与资质

electron-builder 的 Linux 配置产出 `deepseek-harness-<version>-linux-x64.AppImage`，可执行文件名为 `deepseek-harness`，图标沿用现有品牌图标。`verified` 表示完整构建、运行时校验、产物校验和与打包后冒烟测试均通过，但没有操作系统签名。发布方只对 Linux 目标接受 `verified`，Windows 继续要求 `signed`，macOS 继续要求 `notarized`。固定下载为 `dsh-latest-linux-x64.AppImage`。

AppImage 的 block map 内嵌在安装包中，构建不产生单独的 `.AppImage.blockmap`。发布证据链依赖 HTTPS 对象存储、上传前 SHA-512 校验、runner 名称路由和留存构建清单。发布方继续拒绝 `unsigned` 与 `unnotarized` 产物。

### 负载与原生能力

运行时准备定位 Linux Electron 可执行文件并赋予可执行权限，同时安装具有可执行权限的 POSIX `dsh` 启动脚本。原生 addon 校验识别 x64 的 ELF64 映像（`e_machine` 为 62），因此准备树中每个 `dsh.native` 包都按架构、记录和哈希校验。仓库内的 `linux-x64` glibc addon 与 Electron 44.11.5 都适配主机的 glibc 2.28。

Linux 不附带 shared-texture 或 frame-forwarding addon。Main 不传 `frameReceiverPath`，Host 已把该选项视为可选，frame-forwarding 服务在加载任何 addon 前就把能力报告为不支持。Office 原生预览继续通过现有能力门禁保持关闭，并回退到渲染器预览。

### 更新与发布

更新提供方发送 `x-client-platform: desktop-linux`。更新源命名在现有 `stable[-mac].yml` 与 `nightly[-mac].yml` 之外增加 `stable-linux.yml` 和 `nightly-linux.yml`。上传计划在任意 COS 写入前校验 AppImage、元数据和校验和一致，内嵌 block map 留在 AppImage 内部。

发布方注册一个 Linux 工作流 `.github/workflows/linux-x64-package.yml`，并通过 `dsh-linux-x64-package` 标签把产物路由回这台主机。资质 schema 接受 `verified`；留存记录标识确切的工作流、runner、目标和 attempt。官网安装包路径接受 Linux AppImage 扩展名。

### 改动清单

| 领域 | 改动 |
|---|---|
| 目标接线 | `package-target.ts`、`desktop-build-paths.mjs`、`desktop-toolchain-preflight.ts`、`desktop-package-environment.mjs`、`desktop-build-version-discovery.ts`、根与 Desktop `package.json` |
| 运行时准备 | `prepare-runtime.ts`、`prepare-cli.ts`、`smoke-packaged-runtime.ts`、`native-package-builds.mjs` |
| 打包 | `electron-builder-config.mjs`、Linux 图标、`libreoffice-kit-linux-x64-glibc` 解包模式 |
| 壳身份 | `main.ts`、`platform-view.ts`、`mandatory-update-policy.ts`、deepseek-account 客户端请求头与配置、`cordis.patch.yml` |
| 更新与上传 | 更新提供方、发布方环境、上传计划、上传目标、留存脚本 |
| 发布 | 发布目标 schema、路由、资质、官网安装包 |
| CI | 一个 `linux-x64` 打包工作流、本机 runner 映射、Linux 打包与发布模板 |
| 测试与文档 | 正向 Linux 目标覆盖、Linux 更新源与资质覆盖、更新打包与发布指南 |

### 验证

- `package:desktop:linux:x64 --check` 在这台 UOS 主机上通过，并在主机架构不匹配时于构建前拒绝。
- `linux-x64` 在自己的构建路径下产出 AppImage、更新元数据与发布记录。
- 打包运行时冒烟测试校验 Linux ELF addon、glibc Office 引擎、启动器文件以及已安装 Electron 44.11.5 在 glibc 2.28 上的启动。
- 更新客户端发送 `desktop-linux`，上传计划在任意 COS 写入前校验 Linux 元数据与校验和。
- 发布方只对 Linux 目标接受 `verified`，继续拒绝 `unsigned` 与 `unnotarized`，并让 Windows 与 macOS 资质检查保持不变。
- 留存与路由校验能识别 `linux-x64` 包的确切工作流、runner、目标和 attempt。
- Linux 定向测试、发布方测试、账户测试、打包测试和工作流测试锁定目标、请求头、更新源、资质和 runner 行为。

## 考虑过的替代方案

**把 `linux-arm64` 纳入本次改动。** 不予采纳，因为没有可用的原生 arm64 runner，且这台 x64 主机无法建立 arm64 发布资质。待对应机器出现后，由独立提案负责 arm64 工作流、runner 与资质。

**先交付 `deb` 或 `rpm`。** 不予采纳，因为 AppImage 已经配置，不需要安装器签名体系，并能保持每个目标一个产物。发行版包仍是后续能力，需要自己的仓库签名与升级规则。

**用现有 `unsigned` 资质发布 Linux 构建。** 不予采纳，因为发布方明确阻止 `unsigned` 产物进入 test、production 和更新源。削弱该规则也会让其他平台的调试包进入发布路径。

**把 shared-texture 与 frame-forwarding addon 移植到 Linux。** 不予采纳，因为源码使用 IOSurface 与 Direct3D 句柄。能力系统已经把这两种传输在非 darwin/win32 上报告为不支持，Office 预览也已回退。

**等 arm64 runner 到位后同时发布两个 Linux 目标。** 不予采纳，因为这会阻塞 x64 交付，并把无关的 arm64 资质证据塞进本次改动。每个决策只保留一个目标和一个 runner，证据链更清晰。

**同时增加 musl Desktop 目标。** 不予采纳，因为本次发布使用 glibc Office 引擎和 glibc 主机。musl 桌面支持需要独立的引擎与 runner 验收。

## 结果

发布矩阵现在包含 `linux-x64`：AppImage 产物、专用自托管 runner 和仅 Linux 可用的 `verified` 资质。原生 system、primary runtime 和 Office 负载在受支持的 glibc 主机上保持原有运行方式。

Linux 产物没有操作系统签名。发布信任依赖构建主机、HTTPS 对象存储、SHA-512 校验、runner 路由和留存清单，而不是平台代码签名。

Linux 支持仅限 glibc，不包括 32 位 x86 和 musl。shared-texture 与 frame-forwarding addon 不存在，frame forwarding 报告不支持，Office 预览使用渲染器回退。

为 `desktopPlatform` 加入 `'linux'` 会让账户与策略请求头变为 `desktop-linux`，而 macOS 与 Windows 的请求头值保持逐字节一致。

新工作流、环境模板、发布目标和资质分支增加了发布面，必须与现有 mac/win 工作流同步维护。

未来 Electron 升级可能抬高 glibc 基线。已安装的 Electron 44.11.5 在 UOS 20 上启动，要求 `GLIBC_2.25`，低于主机的 glibc 2.28；任何 Electron 升级都必须重做这项检查，本机才能继续保持发布资格。
