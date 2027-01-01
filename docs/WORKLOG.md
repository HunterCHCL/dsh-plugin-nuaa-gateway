# 工作日志（追加式）

> 约定：新条目追加在末尾，不覆盖历史。历史全文按「月份 / 大版本」归档到 `docs/worklog/<YYYY-MM>/v<主版本>.md`，本文件保留索引与当前收尾记录。

## 归档索引

| 月份 / 大版本 | 范围 | 文件 |
|---|---|---|
| 2026-12 · v2 | 2026-12-14 分析阶段（v2.7.5 基线）→ 上游 2.17.2（2026-12-26，含 max_completion_tokens 硬顶/钳制与启动死锁修复、时段编辑、目录/设置锁、用量推断等全部上游记录，原文完整保留）→ 本地 2.18.0 DSH 0.4.0-alpha.1 兼容性更新（2026-12-26，合并时从本文件补归档） | [worklog/2026-12/v2.md](worklog/2026-12/v2.md) |

## 2026-12-26 · 2.18.0 PR 分支（基于 upstream/main `1a9bda9` 移植本地修复 + 智小航开放工具）

### 分支与移植策略

- 本地 `main`（`bd72b3c`）与 `upstream/main`（`1a9bda9`，4 个新提交）历史无关；本地原有修复先提交到本地功能分支 `local/fixes-2.18.0`（commit `5b351ce`），保留 `main` 原指针。
- PR 分支 `fix/upstream-http-client-guards` 从 `upstream/main` 新建干净 worktree，逐项移植本次修复，保留 upstream 的 2.17.1 max_completion_tokens 硬顶/钳制（`GATEWAY_MAX_COMPLETION_TOKENS=393216`）、2.17.2 同步 `apply` + 延迟修复启动死锁、aliyun provider 与所有上游新提交；不强推任何远端分支。
- upstream 缺失 `src/host/web-tools.js` 与 `src/host/tools/web-tools.js`（其版本为 2.17.2），本次把本地 2.18.0 的四个智小航开放工具一并移植进 PR 分支，使 2.18.0 功能完整；保留 upstream 新的 `limits.maxTokensMax` 393216 收紧逻辑并合并到移植后的 `gateway-catalog.js`。

### 本次移植内容

- **公共 HTTP**：新增 `src/host/gateway-http.js`（`requestGatewayJson`、`redactSecrets`）；`quota.js`、`gateway-catalog.js`、`web-tools.js` 复用；保留 upstream 393216 硬顶钳制。`routes.js` 的 `/models/fetch` catch 脱敏；`web-tools.js` 401 提示使用 `keyEnvName(config)`。
- **Client**：`model-picker.cjs` 拆为外壳 + `error-labels.cjs` / `tab-models.cjs` / `tab-pricing.cjs` / `tab-settings.cjs` / `schedule-editor.cjs`；合并 upstream 对拉取设置/设置页的 393216 提示与钳制文案（不保留过时的“默认 deepseek-v4.1-flash”说法）；`scripts/build-client.mjs` 写盘回读字节自检；`campus-chip.cjs` 定时器清理与 `aliveRef`；`fallback-gate.cjs` busy/alive 守卫。
- **安装器**：`install.ps1` 校验 Authenticode（`Status=Valid` 且签名者含 Sangfor|深信服），新增 `-EasyConnectPath`；显式路径不存在或签名失败时中止；保留默认 vendor 缺失警告分支与 UTF-8 BOM。
- **默认模型**：`constants.js` 的 `PRIMARY_MODEL`/`FALLBACK_MODEL`、`cordis.patch.yml` 的 `agent-default-model` 与 AGENTS/README/DEPLOY/ARCHITECTURE/HANDOFF 的当前状态说明统一为 `deepseek-flash`（1024000 / 131072）；`deepseek-v4.1-flash` 保留为可选模型（272144 保守值不清除）；`test/cases/config.mjs` 同步断言。
- **清理与归档**：`git rm __noop`（上游同为空文件，已确认 0 字节）；新增 `.gitignore`；上游原 `docs/WORKLOG.md` 通过 apply_patch Move 到 `docs/worklog/2026-12/v2.md`（只改首行归档标题，保留全部上游历史），本文件重建为索引 + 本轮记录；`CHANGELOG.md` 新增 2.18.0 条目，保留 2.17.x 上游条目。
- **测试**：新增 `test/cases/gateway-http.mjs`、`test/cases/client-guards.mjs`、`test/cases/web-tools.mjs`；`client.mjs` 增加拆分模块全部进入 bundle 断言；`host-surface.mjs` 工具数 5 → 9；`smoke.mjs` 注册新套件。

### 验证记录

- `npm run build:client` → `[client] wrote client.js (242338 bytes)`，exit 0。
- `npm test`（= `node test/smoke.mjs`，默认离线）→ **通过 190 项，失败 0 项**，exit 0（构建后含 dist 产物检查；真实网关套件按默认跳过；未设 `SMOKE_LIVE`）。
- `Get-AuthenticodeSignature vendor\EasyConnectInstaller.exe` → `Status = Valid`，Subject `CN=Sangfor Technologies Inc., ...`，SHA-256 `2C56CC6FAB26984A12F794ED5A8C9DE6122C3B1A92BB7E00D763C78CAF58D169`。
- `install.ps1` 缺失路径/临时未签名文件测试 → exit 1，输出错误并中止，未执行安装器；Windows PowerShell 5.1 解析通过；未实际运行 EasyConnect 安装。
- `node scripts/build.mjs` → 重建 PR worktree 的 `../dist/dsh-plugin-nuaa-gateway` 与 `dsh-plugin-nuaa-gateway-2.18.0.zip`（构建输出见提交/PR 描述；未删除主仓库旧 2.7.x/2.17.0 zip，vendor 继续入库）。

### 待确认 / 未验证

- `vendor/EasyConnectInstaller.exe` 按用户确认继续入库（upstream 已跟踪同一文件，不迁 LFS、不删除）。
- 主仓库 `dsh-插件/dist` 的旧 zip（`2.7.0/2.7.3/2.7.4/2.7.5/2.7.8` 与 `2.17.0`）保留未删，待确认后再处理。
- 真实网关 `SMOKE_LIVE=1`、真实 DSH Electron/浏览器 UI 未在 PR 环节重跑；安装器未实际执行。

## 2026-12-28 · 合入 2.18.1（DSH 0.4.0-rc.1 兼容与细节对齐）

- 基于 `fix/upstream-http-client-guards`（`e9cadc8`）补充合入本地 `local/fixes-2.18.0` 的 `2.18.1` 改动：
  - `package.json`：`version` 2.18.0 → 2.18.1，`engines.dsh` `^0.3.0-rc.2` → `^0.3.0-rc.2 || ^0.4.0-rc.1`；同步更新 `test/cases/build.mjs` 断言。
  - `src/host/tools/gateway-tools.js`：`nuaa_gateway_health` 描述对齐默认模型 `deepseek-flash`。
  - `scripts/build.mjs`：对齐 `vendor/` 注释。
  - `docs/NUAA-API-FINDINGS.md`：保留上游 2026-12-25 `max_completion_tokens=393216` 实测结论，同时追加 2026-12-23 智小航 `/v1/tools/*` 四个开放工具实测记录。
  - 同步 `AGENTS.md`、`CHANGELOG.md`、`docs/HANDOFF.md`。

## 2027-01-01 · 合并 origin/main（2.18.1）与本地 2.18.0（DSH 0.4.0-alpha.1 兼容）

**背景**：本地 `main`（`c6da5bb`，2.18.0 + DSH 0.4.0-alpha.1 兼容）与 `origin/main`（`908b755`，2.18.1，基于 `1a9bda9`）分叉：两边各自放宽了 `engines.dsh`，且远端把 `WORKLOG` 历史归档到 `docs/worklog/2026-12/v2.md`、把 Client 菜单拆成多个模块。冲突文件 8 个：`AGENTS.md`、`DEPLOY.md`、`client.js`、`docs/HANDOFF.md`、`docs/WORKLOG.md`、`package.json`、`src/client/model-picker.cjs`、`test/cases/build.mjs`。

**合并结果（不丢功能）**：

- `package.json`：`version` 取远端 `2.18.1`；`engines.dsh` 取两边并集 `^0.3.0-rc.2 || ^0.4.0-alpha.1`（npm semver 下该范围同时接受 0.4.0-alpha.1、0.4.0-rc.1 与后续 0.4.x，是 `^0.4.0-rc.1` 的超集，因此两边验证过的宿主都仍被接受）。
- `test/cases/build.mjs`：`engines.dsh` 断言同步为并集，并保留本地新增的 `dsh.client.inject` 两个包断言（`ui-layout` + `ui-conversation`）。
- `src/client/model-picker.cjs`：取远端拆分后的外壳（设置页改为 `renderSettingsTab`）；本地 2.18.0 的“设置页提示去硬编码 `0.3.0-rc.2`”改动移植到新的 `src/client/tab-settings.cjs`，不丢。
- `client.js`：由 `npm run build:client` 重新生成（242,333 bytes），不手改；`test/cases/client.mjs` 字节一致断言通过。
- `docs/WORKLOG.md`：取远端归档后的结构；本地 2.18.0 DSH 0.4.0-alpha.1 兼容记录（原文）补归档到 `docs/worklog/2026-12/v2.md` 末尾，归档索引同步。
- `docs/HANDOFF.md`：取远端快照表；补回“2.18.0 DSH 0.4.0-alpha.1 兼容性更新”小节与并集范围说明。
- `AGENTS.md` / `DEPLOY.md`：两边的版本/宿主验证表述合并（0.3.x + 0.4.0-alpha.1 + 0.4.0-rc.1 均保留记录）。

**验证**：`npm run build:client` → `client.js` 242,333 bytes；`node --check client.js` 通过；`npm test` → **190 passed / 0 failed**（离线，含 dist 产物检查、Client 字节一致、工具数 9 与 engines/inject 断言）。

**未验证**：真实 DSH 宿主（0.4.0-alpha.1 / 0.4.0-rc.1）本轮未重跑；真实浏览器 UI、`SMOKE_LIVE=1`、`../dist` 未重建。
