# 更新日志 · Changelog

本插件是「南航网关」的 DSH bundle：19 个 NUAA 模型 + 思考档位 + 询问式回退 + 模型可见性选择器 + 五个诊断/校园工具 + 四个智小航开放工具 + 输入框状态灯。

## 2.18.1 (2026-12-28)

### 兼容性与小修

- **支持 DSH 0.4.0-rc.1（并保留 0.4.0-alpha.1 与 0.3.x）**：`engines.dsh` 为 `^0.3.0-rc.2 || ^0.4.0-alpha.1`（合并本地 2.18.0 的 0.4.0-alpha.1 支持与远端 2.18.1 的 0.4.0-rc.1 支持；npm semver 下该范围同时接受 0.4.0-alpha.1、0.4.0-rc.1 与后续 0.4.x），解除 DSH 0.4.0-rc.1 的 `incompatible-version` 拒绝；对照 DSH 0.4 升级指南核对本插件使用的全部宿主/客户端接口与 `llm-pi-ai` 字段均保持兼容。
- 同步 `nuaa_gateway_health` 工具描述为默认模型 `deepseek-flash`，对齐 `scripts/build.mjs` 中 `vendor/` 注释，补充 `docs/NUAA-API-FINDINGS.md` 智小航四个开放工具的实测记录。
- **合并本地 2.18.0**：`dsh.client.inject` 保留 `@deepseek-ai/dsh-client-ui-conversation`；设置页 provider 级默认思考档位提示去硬编码版本号（现位于 `src/client/tab-settings.cjs`，`client.js` 已重新生成）；`docs/WORKLOG.md` 保留本地 2.18.0 DSH 0.4.0-alpha.1 兼容记录（已补归档到 `docs/worklog/2026-12/v2.md`）。

## 2.18.0 (2026-12-26)

基于 upstream/main `1a9bda9`（保留 2.17.1 max_completion_tokens 硬顶/修复与 2.17.2 启动延迟修复、aliyun provider 与全部上游提交）的维护与功能版本。

### 新增与修复

- **智小航开放工具（四个）**：新增 `src/host/web-tools.js` 与 `src/host/tools/web-tools.js`，接入 `nuaa_web_search`、`nuaa_web_fetch`、`nuaa_web_deep_search`、`nuaa_ai_detect`（`/v1/tools/*`），工具总数 5 → 9；含参数校验、响应规范化/截断渲染、401/403(校内限制 vs 策略)/404/415/429/5xx 分类与错误详情脱敏。AI率检测受校内访问策略影响（实测期间会返回 403 `CAMPUS_ONLY`），不保证总是可用。
- **公共 HTTP 传输**：新增 `src/host/gateway-http.js` 的 `requestGatewayJson()` / `redactSecrets()`：统一壁钟超时、`AbortSignal` 预取消与请求中取消、响应体上限先结算再 `destroy` 并返回 `limit`、`sk-…`/Bearer/原始密钥脱敏；`quota.js` 的 `fetchGatewayAccount`、`gateway-catalog.js` 的 `fetchGatewayModels`（保留 393216 硬顶钳制）与 `web-tools.js` 的 `callGatewayTool` 全部复用。`classifyToolStatus` 的 401 提示使用配置的 `apiKeyEnv` 而非硬编码默认变量；`routes.js` 的 `/models/fetch` catch `message` 透出前经公共脱敏。
- **Client 拆分与生命周期**：`src/client/model-picker.cjs` 拆为外壳编排 + `error-labels.cjs` / `tab-models.cjs` / `tab-pricing.cjs` / `tab-settings.cjs` / `schedule-editor.cjs` 纯视图模块；`scripts/build-client.mjs` 写盘后回读校验与 `renderClientBundle()` 字节一致。`campus-chip.cjs` 的 connect 定时器保存并在卸载时 `clearTimeout`，`refresh()` 异步后检查 `aliveRef`；`fallback-gate.cjs` 的 Escape/answer 顶部 `if (busy) return`（另有 `busyRef` 防同步重复提交），异步后检查 `aliveRef`。
- **EasyConnect 安装器签名校验**：`install.ps1` 新增可选 `-EasyConnectPath`；执行安装器前用 `Get-AuthenticodeSignature` 校验 `Status=Valid` 且签名者为 Sangfor，失败或显式路径不存在时中止（退出码 1）；保留 vendor 原安装器与原有缺省警告分支。
- **默认模型统一**：`src/host/constants.js` 的 `PRIMARY_MODEL`/`FALLBACK_MODEL`、`cordis.patch.yml` 的 `agent-default-model` 与 AGENTS/README/DEPLOY/ARCHITECTURE 文档统一为 `deepseek-flash`；`deepseek-v4.1-flash` 仍保留为可选模型（272144 保守值与 393216 max_completion_tokens 硬顶均保留）。
- **清理与归档**：移除仓库中 0 字节垃圾文件 `__noop`；新增 `.gitignore`；`docs/WORKLOG.md` 原文按月份/大版本归档到 `docs/worklog/2026-12/v2.md`，新 WORKLOG 保留索引与本轮记录。

### 测试与构建

- 新增 `test/cases/gateway-http.mjs`（壁钟滴水超时、预取消/请求中取消、超上限先结算、HTTP 正文/结果脱敏、路由 catch 脱敏）、`test/cases/client-guards.mjs`（状态灯定时器卸载清理/卸载后不写状态、FallbackGate busy/alive 守卫）、`test/cases/web-tools.mjs`（开放工具离线桩测试）；`client.mjs` 增加拆分模块全部进入 bundle 断言，`config.mjs` 断言默认模型 `deepseek-flash`。
- `npm run build:client` → `client.js` 242,338 bytes；`npm test` → **190 passed / 0 failed**（离线，默认跳过真实网关；构建后含 dist 产物检查）。
- 重新构建 2.18.0 发布包（`node scripts/build.mjs`）；`vendor/EasyConnectInstaller.exe` 继续入库、不迁 LFS；旧 zip 保留未删。

### 边界

- 真实网关 `SMOKE_LIVE=1` 与真实浏览器/DSH Electron 窗口未在本次 PR 环节重跑；安装器仅验证了签名查询与失败路径，未实际执行安装。上游 2.17.1/2.17.2 的实测结论保持原样。

## 2.18.0 (2026-12-26)

### 兼容性

- **支持 DSH 0.4.0-alpha.1（同时保留 0.3.x）**：本机 DSH Desktop Runtime 已升级到 `0.4.0-alpha.1`，插件 2.17.2 因 `engines.dsh: ^0.3.0-rc.2` 被 DSH 以 `incompatible-version` 整包跳过。现将 `engines.dsh` 扩展为 `^0.3.0-rc.2 || ^0.4.0-alpha.1`（DSH 使用 npm semver + `includePrerelease: true`；下界为已实机验证的 0.4.0-alpha.1，不支持更早的 0.4.0-alpha.0 与 0.5.x）。
- **升级指南与接口核对**：逐项核对 DSH v0.3.0-rc.2 → rc.3 → rc.4 → v0.4.0-alpha.1 升级指南与本插件接口面：`cordis-event-options`（已用 `{ prepend: true }`）、`cordis-associate-colon`（无关联点号服务键）、`pi-ai 1.10/1.11` 目录变更（自定义 `nuaa`/`aliyun` provider 使用显式模型表；`cordis.patch.yml` 通过 DSH 0.4 `dsh-llm-pi-ai.Config` 校验）、`compaction-basic` 变更（未配置相关键；默认阈值 0.8 / 65536 与自愈 code 不变）；`llm/stream`、`GenerateOptions`/`StreamChunk`/`TokenUsage`、`tools.register` 与 `assertObjectJsonSchema` 子集（5 个工具 schema 全部通过）、`settings.describe/mutate` 与 volatile 路径、`connection.fetch.register` owner-only 路由、`sessionController.selectModel`/`agentDefaultModel`/`credentials.resolve`、`dsh-llm-deepseek` 的 `options.system` 合并、Client slot/模块加载格式均保持兼容；无需改 Host/Client 运行逻辑。
- **清单与文案**：`dsh.client.inject` 补 `@deepseek-ai/dsh-client-ui-conversation`（插件同时注册该包声明的 `conversation.input.left` slot）；`src/client/model-picker.cjs` 设置页 provider 级默认思考档位提示去掉 `0.3.0-rc.2` 硬编码并重新生成 `client.js`（237,196 bytes / 4318 行）；同步 `src/host/models.js`/`cordis.patch.yml`/测试注释与当前版本文档。
- **边界**：不改变 19 模型目录/容量/7 档思考配置、8 条 owner-only 路由、5 个工具 schema、本地存储格式与启动期禁写设置等既有不变量；不因 pi-ai 内置目录变化改动本插件模型表。

### 测试与验证

- 离线：`npm run build:client`、`node --check client.js`、`npm test` → **149 passed / 0 failed**；`test/cases/build.mjs` 更新 `engines.dsh` 断言并新增 `dsh.client.inject` 两个包的断言。
- 实机（运行中的 DSH 0.4.0-alpha.1）：`plugin_manager list_bundles` 显示 `@local/dsh-nuaa-gateway@2.18.0` 且不再报 `incompatible-version`；`set_bundle` → `application: "applied"`；`list_plugins` 中 `include:nuaa-gateway` 为 `active`（total 269）；`cordis_inspect` Host `Tool.listTools` 含 5 个 `nuaa_*` 工具，Client `Slots.listSubTree` 显示 `nuaa-fallback-ask`/`nuaa-model-picker`（`shell.overlay`）与 `nuaa-campus`（`conversation.input.left`）为 active。
- 未验证：真实浏览器视觉/焦点/IME/多标签页；真实模型请求/`SMOKE_LIVE=1`/真实 `/v1/me`；运行中 settings 页保存；0.3.0-rc.2/rc.4 宿主本轮未重跑；`../dist` 未重建（仍 2.12.0 产物）；DSH 0.4.0-alpha.0 不支持。

## 2.17.2 (2026-12-26)

### 修复

- **DSH 桌面端启动后挂在后台、无窗口**：2.17.1 在 `plugin.apply()`（`async`）末尾 `await repairNuaaModelMaxTokens(ctx)`。当 profile 中 `providers.nuaa.models` 存在超限 `maxTokens`（如 `deepseek-flash` 的 `1023999`）时，修复会调用 `settings.mutate`；DSH 启动期间 `configEditor.edit` 走 `hmr.runExclusive`，而 HMR 配置刷新操作本身在等待 `loader.await()`（等待各插件 `apply` 返回），形成死锁，宿主永不发送 `ready`，Electron 主窗口一直隐藏。修复：`apply` 恢复同步；新增 `scheduleNuaaModelMaxTokenRepair(ctx, { delayMs })`，在 `STARTUP_REPAIR_DELAY_MS = 1000` 后定时执行修复（`unref`，经 `ctx.effect` 注册可取消清理），保留原有钳制、保留字段、revision、只读跳过语义与 `llm/stream` 运行时兜底。
- **防复发文档/守卫**：`AGENTS.md` 新增「启动期禁止配置写入（HMR 死锁）」条款；`docs/ARCHITECTURE.md` 记录死锁链路与约束；`src/host/models.js` 的 `repairNuaaModelMaxTokens` 注释写明禁止在 `apply` 内等待；`test/cases/models.mjs` 新增 `apply` 同步 + 延迟修复、定时器取消、源码静态守卫回归测试；`npm test` → **149 passed / 0 failed**。

### 测试与边界

- 离线测试（新增 2 条，修改 1 条）：`apply` 不是 async 且返回 `undefined`、apply 期间 `settings.mutate` 调用数为 0、延迟到期后修复一次并把 `1023999` 钳为 `393216`；取消定时器后不写入；静态检查 `plugin.js` 不含 `async function apply`、`await repairNuaaModelMaxTokens`、`settings.mutate(`。
- 端到端（2026-12-26，本机 DSH 0.3.0-rc.4 宿主 + profile 副本，未触碰用户真实配置）：宿主约 2 秒内发送 `ready`；延迟修复约 1 秒后把副本 `cordis.patch.yml` 的 `deepseek-flash.maxTokens` 从 `1023999` 钳制为 `393216`，宿主保持正常。
- 未验证：真实 Electron 窗口与真实用户 profile（未在真实 profile 上触发修复，需用户下次启动 DSH 时由延迟修复写入）；`SMOKE_LIVE=1` 整包；`../dist` 未重建（仍是 2.12.0 产物）。

## 2.17.1 (2026-12-25)

### 修复

- **max_completion_tokens 偶尔报 400 `Range of max_completion_tokens should be [1, 393216]`**：会话日志与 profile 显示失败请求的 `nuaa/deepseek-flash` 配置为 `maxTokens: 1023999`（由「拉取模型设置」填入目录标称 1024000 后钳制为上下文 - 1），DSH 把它作为默认 `max_completion_tokens` 发送；网关部分工具/回退路由只接受 `[1, 393216]`。直连网关探测中同一模型 `max_completion_tokens=1023999` 有时 200（路由不同），所以表现为「有时报错」。
- **硬顶与启动自动修复**：`src/host/constants.js` 新增 `GATEWAY_MAX_COMPLETION_TOKENS = 393216`；`NUAA_MODEL_LIMITS`、`gateway-catalog.js` 的网关模型 `limits.maxTokensMax`、后端 `validateModelSettings` 与 Client `applyFetchedSettings` 都把 `maxTokens` 限制在标称值、`GATEWAY_MAX_COMPLETION_TOKENS` 与 `contextWindow - 1` 的较小值。插件启动时调用 `repairNuaaModelMaxTokens`，通过 `settings.mutate`（带 revision）把 profile 中已保存的超限 `maxTokens` 自动钳制，保留名称/兼容字段/自定义模型；只读或冲突时不写入。`llm/stream` 监听器前置（`{prepend:true}`）并增加 `__nuaaClamped` 运行时兜底：仍未修复的超限请求会用 `maxTokens` 副本递归进入一次 waterfall，不修改 DSH 冻结的原始请求。
- **Client 提示同步**：模型设置校验错误改为「不能超过上限」；「拉取模型设置」会同时按上下文与网关硬顶钳制，并在提示中说明 `max_completion_tokens` 部分路由上限 393216。`client.js` 重新生成（237,201 bytes）。

### 测试与边界

- 新增/更新回归：`models.mjs` 增加硬顶 limits 与拒绝保存 393217、启动修复 1023999/上下文钳制/只读跳过/幂等、`plugin.apply` 自动修复与 `prepend` 监听、`llm/stream` 超限副本递归钳制与未超限直通；`catalog.mjs`/`client.mjs` 更新拉取设置的 393216 钳制；`npm test` → **147 passed / 0 failed**（离线）。
- 真实网关探测（2026-12-25，只读/极小 chat，未打印 Key）：`deepseek-v4.1-flash` 报告 `max_completion_tokens` 最多 272144；`minimax-m4` 报告最多 262144；`deepseek-flash` 在 `max_completion_tokens=1023999` 的探测中有 200 也有用户会话中的 393216 上限报错，证实网关路由间行为不一致。未逐一验证所有 19 个模型的最低硬顶。
- 未验证：真实 DSH 重启后 `plugin.apply` 的自动 `settings.mutate` 是否在 settings 服务就绪时写入 profile 并立即触发 `llm-pi-ai` 重载；真实浏览器下的设置提示与保存；本轮未跑 `SMOKE_LIVE=1` 整包，未重新构建 `../dist`。

## 2.17.0 (2026-12-17)

### 新功能

- **模型计价页高峰时段编辑页**：原先只读的「高峰时段」文字改为可点击入口（顶部所选模型时段按钮与基准价快照每行时段文字）。点击后在弹窗内打开独立编辑页：周一至周日多选、每天可添加多个起止时段、24 小时钟表式时间选择器（含键盘输入与 `24:00` 当天结束）、单一高峰倍率（须大于 1，默认 2）、复制某天时段到其他已选星期、实时预览、恢复默认时段。保存成功返回计价页并刷新用量；保存中禁止关闭、切页与其它保存操作；Escape 按「关闭钟表选择器 → 返回计价页 → 关闭弹窗」逐层返回。
- **本机推断使用自定义高峰规则**：`src/host/price-schedules.js` 按模型保存自定义覆盖（否则用 2026-12-14 基准快照的 `schedule`），展开为按星期与本地 `Asia/Shanghai` 时间的时段窗口供 `price-inference.js` 分桶；空时段表示该模型全天无高峰。规则只影响本机推断分桶与记录时段的说明，**不改变网关实际计费，最终以 `/v1/me` 实扣为准**。
- **规则变更后的历史观测**：新观测记录生效规则的稳定签名；规则变化后旧规则观测保留在总用量与存储中但不参与新规则推断，报告通过 `skippedStaleSchedules` 提示；恢复基准规则后旧基准观测重新可用。跨规则变更的待配对批次按混合时段丢弃。旧文件缺 `scheduleKey` 的观测按基准规则处理。
- **路由与持久化**：新增 owner-only `GET/POST /api/nuaa-gateway/schedules`（整模型替换或 `schedule:null` 恢复默认，非法 400 不改旧值）。自定义规则默认写入 `<DSH_PROFILE_DIR>/nuaa-gateway-price-schedules.json`（无该变量回退 `~/.dsh/nuaa-gateway-price-schedules.json`）；插件行 `priceScheduleStorePath` 可覆盖路径，`false` 关闭持久化仅内存。只保存模型 id、倍率、星期/起止时间与时间戳，不含 prompt/响应/请求头/Key；损坏文件或非法单条覆盖忽略，写盘失败保留内存规则并报告 `lastStoreError`。
- **Client 模块**：新增 `src/client/model-schedule.cjs`（草稿/校验/摘要/HTTP）与 `src/client/model-clock.cjs`（钟表选择器与纯渲染 helper）；`model-picker.cjs`、`constants.cjs`、`model-styles.cjs` 接入入口、独立编辑页、钟表弹层与窄屏样式；`client.js` 重新生成（236,828 bytes）。

### 测试与边界

- 新增 `test/cases/price-schedules.mjs` 12 条：规则校验/规范化、覆盖与签名、调度簿与恢复默认、文件/默认路径/损坏/写失败、路由 200/400、`priceScheduleStorePath` 跨实例与 `false`、自定义规则分桶、旧规则观测跳过与恢复、缺签名旧观测/旧混合批次计数、Client 草稿/钟表 helper/HTTP helper。
- `host-surface.mjs` 改为八条路由；`client.mjs` 新增 hooks 桩用例覆盖入口、星期选择、空时段报错、钟表选择回写、倍率校验、保存 payload、刷新用量、自定义标记、恢复默认提交 `null` 与 Escape 层级。`npm test` → **143 passed / 0 failed**；`npm run build:client` 与 `node --check client.js` 通过。
- 未验证：真实浏览器/Dsh Desktop 的钟表弹层视觉、焦点/IME/窄屏与多标签页；真实 DSH profile 的 `priceScheduleStorePath` 重启持久化与真实网关扣费下按自定义时段推断（推断价不是账单）。不得把离线 hooks/合成观测写成真实扣费或浏览器验收。

## 2.16.3 (2026-12-17)

### 修复

- **重启 DSH 后模型名回退到硬编码名称**：此前 `modelLockStorePath` 未在 profile 插件行配置时锁与名称只在内存，重启不会保留。现在默认写入 `<DSH_PROFILE_DIR>/nuaa-gateway-model-locks.json`（无该环境变量时回退 `~/.dsh/nuaa-gateway-model-locks.json`）；显式 `modelLockStorePath` 仍优先，设为 `false` 可关闭持久化、仅保留内存。
- **从 DSH settings 回填已保存名称**：`readNuaaModelState` / `saveNuaaModelState` 读取 profile 中 `providers.nuaa.models[].name`，通过 `seedNames` 以不覆盖锁文件/本次网关名称的方式注入目录；升级后即使尚未重新拉取，已保存到 DSH settings 的模型名也会显示。重新点一次「拉取模型」后会把全部有效名称写入默认锁 JSON。
- **名称写入健壮性**：目录持久化名称按锁文件校验上限（id ≤200、名称 ≤300）过滤，避免超长名称导致整张 `names` 映射写入失败。
- 测试：新增默认路径（`DSH_PROFILE_DIR` 优先、`~/.dsh` 回退）、DSH settings 名称回填且不覆盖锁文件、未配置时默认跨实例持久化与 `modelLockStorePath: false` 仅内存 3 条；`npm test` → **130 passed / 0 failed**。
- 未验证：真实 DSH 重启后的默认锁文件路径与真实浏览器界面仍未手测；本次修复后需重启 DSH 加载新代码，并点一次「拉取模型」写入完整名称映射。

## 2.16.2 (2026-12-17)

### 变更

- **模型名称持久化到设置锁 JSON**：沿用 `modelLockStorePath` 的同一个本地 JSON 文件，新增 `names`（模型 id → 显示名）与 `namesUpdatedAt`；`model-locks.js` 的 `createModelLockBook` 增加 `nameMap()` / `replaceNames()`，兼容旧文件（无 `names` 时按空映射处理）。`plugin.js` 启动时先读锁文件，把 `nameMap()` 传入 `createGatewayCatalog({names})`；`/api/nuaa-gateway/models/fetch` 成功后把 `catalog.names()` 写入该文件。
- **启动即用持久化名称**：`gateway-catalog.js` 的 `builtinEntry` 在内置目录上使用持久化名称（`nameFromGateway=true`），不再直接显示硬编码名称；未拉取且文件无名称时才回退规范名称。`models.js` 的 `composeModels` 对 `nameFromGateway` 的模型在保存时覆盖 `name`。`modelLockStorePath` 未配置时仍仅在当前运行期内存。
- 测试：`catalog.mjs` 的锁存储/HTTP 用例覆盖写名称、跨实例读名称；`createGatewayCatalog({names})` 启动名称断言。`npm test` → **127 passed / 0 failed**。
- 未验证：真实浏览器、真实 DSH 保存后模型选单/目录刷新、真实 profile 的锁文件重启持久化、`SMOKE_LIVE=1` 整包。

## 2.16.1 (2026-12-17)

### 变更

- **拉取模型后更新内置模型显示名**：`gateway-catalog.js` 的内置条目改为使用网关 `model_info.display_name`（重名时追加 id 区分）；`composeModels` 保存时对本次已从网关拉取的模型覆盖 `name`，其它字段与未识别的自定义模型继续保留。这样点「拉取模型」后选择页/设置页立即显示网关名称，保存后 DSH 模型目录也使用新名称；网关未返回的模型保持原名，未拉取时行为不变。
- 测试：`catalog.mjs` fixture 增加 `deepseek-flash` 的显示名变化，覆盖解析/目录合并/read/save/Client 合并；`client.mjs` hooks 桩渲染断言拉取后列表与设置行显示新名称。`npm test` → **127 passed / 0 failed**。
- 未验证边界同 2.16.0：真实浏览器视觉/焦点、真实 DSH 保存后模型选单/目录刷新、真实 profile 的 `modelLockStorePath` 重启持久化、`SMOKE_LIVE=1` 整包。

## 2.16.0 (2026-12-17)

### 新功能

- **模型选择页「拉取模型」**：显式请求网关 `GET /v1/models`，读取嵌套 `model_info`（`display_name` / `vendor` / `context_window` / `max_tokens` / `input_modalities`），把网关新增模型合并进选择列表。内置 19 个模型、默认选择与未保存草稿保留；新模型默认不勾选（已在 DSH settings 中的自动勾选）；网关未返回的模型保留并标记「网关未返回」；保存仍走 `ctx.settings.mutate`。新增模型使用 7 档思考、文本/图片模态与保守默认容量，可在设置页改为网关标称值。
- **模型设置页「拉取模型设置」**：把网关 `context_window` / `max_tokens` 标称值填入已接入且未锁定的模型输入框；未锁定草稿直接覆盖并提示；`max_tokens >= context_window` 时自动钳制为 `context_window - 1` 并计数提示；未保存前不写 DSH。界面明确提示标称值不等于实际硬顶（默认模型 `deepseek-v4.1-flash` 实测合计硬顶 272,144）。
- **逐模型「设置锁」**：每个已接入模型的设置行可锁定/解锁；锁定后「拉取模型设置」「恢复全部默认」与该行「恢复默认」不会覆盖其上下文/最大输出，但仍可手动编辑。锁存 Host，可选插件行配置 `modelLockStorePath` 写入本地 JSON（原子 rename、损坏忽略、不含 prompt/响应/Key）；未配置时仅当前 DSH 运行期内存。设置页显示已锁定数量、是否持久化与存储错误。
- **新增 Host 模块/路由**：`src/host/gateway-catalog.js`（/v1/models 拉取、嵌套 model_info 解析、内置+新增运行期目录、缺失标记与 limits）、`src/host/model-locks.js`（锁校验/整表替换/可选 JSON 存储）；新增 `POST /api/nuaa-gateway/models/fetch` 与 `GET/POST /api/nuaa-gateway/models/locks`；现有 `GET/POST /api/nuaa-gateway/models` 响应附加 `locks` 快照。所有路由仍为 DSH owner-only，不返回 Key。
- **Client**：`model-settings.cjs` 增加 fetch/locks HTTP helper；`model-preferences.cjs` 增加目录合并、标称设置应用与锁集合纯函数；`model-picker.cjs` 增加两个拉取按钮、锁按钮、加载/提示/元数据与提示文案；`model-styles.cjs` 增加中性提示、网关新增/缺失标记与锁按钮样式。

### 契约与未验证边界

- 内置 19 个模型的名称、默认容量、4 个 1.02M 例外、默认模型 `272144 / 131072` 与 `cordis.patch.yml` 均未改变；模型计价页/基准价快照仍为内置 19 项，本次未扩展新模型计价。
- 目录快照只在当前插件运行期保留；重启后已保存的新模型仍在 DSH settings 中，需再点一次「拉取模型」重新发现并自动勾选（锁文件配置后仍持久化）。已用本机已存 Key 对真实 `GET /v1/models` 做只读拉取验证（200，19 个模型，嵌套 `model_info` 解析成功；未打印 Key；本次无新增模型）。真实浏览器视觉/焦点/IME、真实 DSH settings 保存/重载、真实 DSH 内的拉取/锁操作与 `modelLockStorePath` 重启持久化未手测前不写成已验证。
- `dist/` 未重新构建/打包；`client.js` 已由 `renderClientBundle` 重新生成（本机 `npm run build:client` 写 `client.js` 时遇到 EPERM，改用同一生成函数经文件工具写入，字节一致测试通过）。

### 测试

- 新增 `test/cases/catalog.mjs` 8 条：嵌套 model_info 解析；127.0.0.1 假 /v1/models 传输与 401/483/坏 JSON/无 Key；目录合并/缺失/再次拉取；动态目录 read/save 新模型与自定义模型保留；锁 JSON 校验/往返/写失败；/models/fetch、/models/locks、/models 响应带锁与 `modelLockStorePath` 跨实例；Client 合并/应用/锁定/钳制 helper；Client fetch/locks HTTP helper。
- `host-surface.mjs` 更新为七条路由（`/models/fetch` 仅 POST）；`client.mjs` 新增 hooks 桩渲染用例覆盖拉取模型、拉取模型设置、锁定、钳制、恢复默认跳过锁定与保存 payload。`npm test` → **127 passed / 0 failed**；`node --check client.js` 通过；`client.js` 与源码字节一致。
- `client.js` 重新生成（168,042 bytes）；版本 2.16.0。

## 2.15.0 (2026-12-16)

### 新功能

- **模型计价页：删除本地费用试算，新增「已记录的价格」价格表**（入口与三标签不变）：
  - 移除原「本地费用试算」卡及 `model-pricing.cjs` 的试算解析/公式 helper；基准价快照保留为只读参考。
  - 推断单价表每个时段行新增「记录价格」按钮：把该时段推断出的未缓存输入/缓存读取/缓存写入/输出单价记录为价格表一行（含模型、时段、时段说明、备注/样本日期）；同一模型 + 同一时段再次记录会更新已有行。欠定/没有唯一价格的时段按钮禁用。
  - 新增可编辑价格表：可新增/删除记录，编辑模型、时段名称、时段说明/时间窗、四项单价（留空表示未记录）与备注，点「保存价格表」整表原子保存。同一模型可保存多个不同时段的不同价格。校验非空时段、非负数字单价、至少一项单价、已知 NUAA 模型与唯一记录 ID；行内显示错误，非法时保存禁用。
- **新 Host 路由与持久化**：`GET/POST /api/nuaa-gateway/prices`（owner-only）。新增 `src/host/price-book.js`；`POST {entries:[...]}` 校验整表后原子替换；默认仅内存，插件行可选 `priceStorePath` 写本地 JSON（原子 rename、损坏/版本不符忽略，不含 prompt/响应/Key）。`cordis.patch.yml` 注释说明 `priceStorePath`。
- **Client**：新增 `src/client/model-price-book.cjs`（草稿/校验/记录推断价/读写 helper 与 fetch 包装）；`model-picker.cjs` 计价页加入价格表区与记录按钮，价格表有独立的「新增记录 / 保存价格表」；`model-styles.cjs` 增加价格表输入、行内错误等样式。

### 契约与未验证边界

- 价格表是**本机用户记录**（从推断表记录或手工填写），不是账单；界面和文档保留「以 `/v1/me` 实扣为准」。
- 未在真实浏览器/真实 DSH profile 中手测新表的编辑交互、`priceStorePath` 持久化或多标签页并发；当前只有离线 Host/Client/路由/文件往返测试与 hooks 桩渲染。
- `dist/` 没有重新构建/打包（仍是旧版本产物）；`npm run build:client` 已重新生成 `client.js`。

### 测试

- 新增 `test/cases/price-book.mjs`（7 条）：Host 校验/原子拒绝、文件存储往返/损坏忽略、HTTP GET/POST、插件 `priceStorePath` 跨实例、Client 校验/记录/读写 helper。
- `client.mjs` hooks 桩更新：断言试算区已删除、价格表读取/记录/编辑/保存/新增/删除；`host-surface.mjs` 改为五条路由；`models.mjs` 更新 Client 计价 helper 断言。`npm test` → **118 passed / 0 failed**。

## 2.14.0 (2026-12-15)

### 新功能

- **模型计价页改为本地用量驱动的真实单价推断**（入口与三标签不变）：
  - `llm/stream` 只包装 NUAA provider 流（含内部重试，不含官方回退/健康探测），捕获 DSH `usage` StreamChunk：未缓存输入 `inputTokens`、缓存命中读取 `cacheReadTokens`、缓存写入 `cacheWriteTokens`、输出 `outputTokens`（已含 reasoning，不再加）。
  - 请求前后异步读取 `/v1/me` 的 `budget_spent`，把相邻两次读取之间的 token 向量与额度增量配对成一条本地观测；同一批次混合不同模型、跨越本地日期/时段分界、`budget_reset_at` 变化或 spent 回退、额度增量为 0（重试后）都会丢弃并计入 `monitor.dropped`，不产生错配/零价观测；无本地待配对用量的正增量记入 `unattributedCost`。
  - 新增 `src/host/price-inference.js`：每条观测是 `cost = (input×p_in + cacheRead×p_cr + cacheWrite×p_cw + output×p_out) / 1e6`；按**模型**、`Asia/Shanghai` **本地日期**与模型 `pricing_profile.schedule` 的**时段**（高峰/平时/全天）分桶，列归一化后用带非负约束的最小二乘反推各分量单价（CNY / 1M tokens）。只把实际出现过的 token 分量作为活动列；活动列秩不足返回 `underdetermined` 与还差的独立方向数，不输出伪唯一价；给出 `samples/rank/rmseCny/maxResidualCny/status`（`ok` / `boundary` / `inconsistent`），并显示相对基准价的倍率。
  - 计价页新增「本地监测推断」：所选模型的累计请求/tokens/额度增量/平均有效价、最近观测的**有效价 SVG 柱状图**（高峰着色）、按「日期 · 时段」的推断真实单价表、样本/残差/状态、空态与刷新按钮，并明确说明推断不是账单、短期有效、`/v1/me` 只有 6 位小数、共享 Key/失败计费/动态折扣的污染风险；保留原来的本地费用试算与 2026-12-14 基准价快照。
- **新 Host 路由** `GET /api/nuaa-gateway/usage`（owner-only，只读）：返回 `{ok, generatedAt, currency, unitTokens, timeZone, note, monitor, items}`；`monitor` 暴露基线、待确认请求、错误、`unattributedCost`、`dropped` 与是否持久化；`items` 按模型给出 `totals/observations/buckets`。GET 本身不发起额度请求，配对由 meter 在请求后异步完成。
- **可选本地持久化**：插件行新增可选 `usageStorePath`，把观测（时间、模型 id、各类 token 数、额度增量，不含 prompt/响应/Key）以 JSON 原子写入；默认仅内存保留最近 14 天/最多 2000 条。文件损坏/版本不符会被忽略，写失败不阻断模型流。
- **新增 Client helper** `src/client/model-usage.cjs`：有效价、格式、状态文案、SVG 柱高归一化与 usage 路由读取；新样式、新 `USAGE_PATH` 常量。

### 契约与未验证边界

- 真实单价只能由**同模型、同时段、短期内的不同 token 比例样本**反推；样本共线/过少时无唯一解。观测成本来自 `/v1/me` 的 6 位小数账户总额，共享同一 Key 的其它客户端、失败请求计费、网关舍入、失败重试计费与动态折扣都会造成偏差；`budget_reset_at` 重置会丢弃待配对批次。文本明确要求「以 /v1/me 实扣为准」，不把推断价写成已验证账单。
- 本版没有用真实 Key 跑真实扣费下的推断验证，也没有在真实浏览器里看新图表/表格局；真实视觉、焦点、窄屏与多标签页仍未手测。`SMOKE_LIVE=1` 整包仍未跑。
- `dist/` 没有重新构建/打包（仍是旧版本产物）；本版只更新仓库源码与生成后的 `client.js`。

### 测试

- 离线 `npm test` → **111 passed / 0 failed**（新增 13 条，v2.13.0 为 98）：Client 用量 helper；时区/时段/跨 UTC 日界；四分量 NNLS 与未观测列 `null`；共线 `underdetermined`/单列；噪声 `inconsistent`；按日期+时段分桶与跨时段排除；meter 基线/配对/混合模型丢弃/周期重置/零增量重试丢弃；`monitorUsageStream` 透传且只记最后 usage；JSON 文件存储往返/损坏忽略/新 meter 载入；127.0.0.1 假 `/v1/me` 下 usage chunk → meter → `GET /api/nuaa-gateway/usage` 端到端配对。`client.mjs` 的 hooks 桩渲染扩展到用量图（3 根柱）、时段表、基准倍率、欠定提示与刷新按钮。
- `npm run build:client`（沙箱 EPERM 时经更宽权限重试）→ `client.js` 2160 行 / 121,344 bytes；`node --check` 通过。`host-surface.mjs` 更新为四条路由（usage 仅 GET）。

## 2.13.0 (2026-12-15)

### 变更

- **探测耗时收紧（校园状态灯与 EasyConnect 启动路径）**：不可达（路径被黑洞）时一次校园探测从最坏 12.5s 降到约 3s。
  - HTTPS 单次探测超时 6s → 3s（`PROBE_TIMEOUT_MS`）；**完整超时后不再重试**，只有快速瞬时错误（DNS/TLS/连接重置等）才按 500ms 间隔重试一次（`PROBE_ATTEMPTS` 仍为 2）。黑洞路径重试没有收益，只会把等待翻倍。
  - DNS 查询新增 `DNS_QUERY_TIMEOUT_MS = 3000` 上限（`abort.js` 的 `raceTimeout`），黑洞解析不再让调用方无限挂起。
  - `resolveCampus` 的 A/AAAA 查询并发启动（仍按 A 在前报告地址），`campusState` 让 DNS 与 HTTPS 探测并发：等待时间是最慢者的耗时，而不是两者之和。
  - `campusStatus` 用 `Promise.all` 并发额度查询与校园探测；`launchCampusClient`（状态灯左键 `POST {action:'connect'}`）只等探测，不再等额度查询，因此「左键 → EasyConnect 窗口」不再被无关的 `/v1/me` 拖住；连接响应不再包含 `quota` 字段（状态灯在启动后立即重新轮询，额度照常刷新）。
- 边界：`nuaa_campus_diag` 的每条 DNS 查询同样受 3s 上限；`resolvePaths`/`resolveCampus`/`campusState`/`campusStatus`/`launchCampusClient` 新增可选测试缝（`deps.timeoutMs/probe/running`），生产默认值不变。取消语义、DSH 自愈透传、零输出边界、EasyConnect 安全 spawn、DSH owner-only 路由都没有改动。

### 测试

- 离线 `npm test` → **98 passed / 0 failed**（新增 9 条）：`raceTimeout` 正常完成与超时、TIMEOUT 后只探测一次（不重试）、瞬时错误重试一次并在第二次成功、DNS 超时不会挂起、A/AAAA 并发且地址顺序不变、DNS 与探测并发（总耗时接近较慢者）、`campusStatus` 的探针 + 额度结构（离线 `NO_KEY`）、`launchCampusClient` 客户端缺失分支且响应不含额度字段。
- 未改动 `src/client/*`，`client.js` 与源码的字节一致性由原有用例继续覆盖；`node --check` 通过。

### 未验证

- 真实网络中的秒数改善没有实测：离线用例只验证「超时上限 + 重试策略 + 并发」这些确定性行为，没有测出真实黑洞/慢 DNS 的墙钟秒数。
- 校园状态灯的前端 12s 上限、30s 轮询、15s 探测缓存与 60s 额度缓存都没有调整；真实浏览器观感仍未手测。
## 2.12.0 (2026-12-14)

### 新功能

- **模型菜单扩展为三个标签页**（入口不变：右键输入框下方的校内/校外状态灯；左键行为不变）：
  1. **模型选择**：沿用原有筛选、分组、全选、清空、按 revision 保存和 STALE 重读；保存的请求现在同时携带其它两页的草稿，三个页面一次保存。
  2. **模型计价**：展示 19 个模型的 2026-12-14 本地基准价快照（CNY / 每百万 tokens，列输入、输出、缓存读取、缓存写入）和 deepseek-v4.1-flash 的高峰时段说明；可在本地输入未缓存输入/缓存读取/缓存写入/输出 tokens 与计费倍率，实时试算人民币费用。快照不含动态折扣与高峰倍率，界面明确标为估算、最终以 `/v1/me` 实扣为准。
  3. **模型设置**：provider 级「默认思考档位」（七档，写 `llm-pi-ai.providers.nuaa.reasoning`）与逐模型 `contextWindow` / `maxTokens` 可编辑，带逐字段校验、行内错误、搜索、恢复单模型/全部目录默认；只列出已接入模型。保存走同一个 `settings.mutate` 原子操作，保留既有手工字段与自定义模型。
- **逐模型上限**：数值限制为安全正整数，上下文不超过目录标称 `context_window` 与 `GATEWAY_LARGE_CONTEXT_LIMIT` 的较小值，最大输出不超过目录标称 `max_tokens` / 1,024,000，且必须严格小于上下文；写入时不改变补丁默认值，也不覆盖 DSH 其它 provider。
- **模型状态响应扩展**：`GET /api/nuaa-gateway/models` 现返回 `reasoning`、`settings`（19 项当前值）、`pricing` 快照与每模型的 `limits`；POST 接受 `{enabled, revision, reasoning?, settings?}`，未提供的字段保持原值。
- **新增模块**：`src/host/pricing.js`（本地价格快照 + `estimateNuaaCost` 纯函数）、`src/client/model-pricing.cjs`（价格展示/试算 helper）、`src/client/model-preferences.cjs`（设置草稿/校验 helper）。

### 契约与限制

- DSH 0.3.0-rc.2 的 `llm-pi-ai` 模型条目只接受 `name/contextWindow/maxTokens/input/reasoningEfforts/compat`；默认思考档位只有 **provider 级 `reasoning`**（模型 metadata 的 `defaultEffort` 也来自它）。因此本版第三页的默认思考档位是**所有 NUAA 模型共用**的，不能在 DSH 当前 schema 中为单个模型另设 default effort；没有添加 DSH 不认识、也不会生效的 per-model reasoning 字段，没有 monkeypatch DSH。会话里显式选择的推理等级仍会覆盖该默认值。
- 本地计价只用 2026-12-14 的基准价快照，**不**读取实时 `discounts`；当时 `/v1/models` 中有部分模型的 `discounts.default.current.composite_factor` 并非 1，且动态折扣/高峰实际扣费未逐模型实测。价格快照与当前实时 `pricing_profile` 的 19 项 base tiers 已逐字段比对一致；算出的金额仅用于比较/试算。
- 模型设置只列当前已接入的规范模型；未接入模型需先在「模型选择」页勾选。实际保存仍通过 DSH 官方 SettingsForms，不直接改 profile 文件。

### 测试

- 离线 `npm test` → **89 passed / 0 failed**。新增覆盖：19 项价格快照/公式/时段说明、状态中的 reasoning/settings/limits、逐模型范围与默认思考档位保存、保留字段/自定义模型与 provider-row path、全部非法值（未知/未接入/非整数/越界/输出≥上下文/无效 reasoning）、扩展 HTTP 路由、Client 计价与草稿校验。
- `test/cases/client.mjs` 增加极简 React hooks 桩渲染：加载 → 方向键切到模型计价 → 改 tokens 后金额重算 → 切到模型设置 → 改默认思考档位/上下文与输出 → 触发非法校验 → 修正并保存，断言一次 POST 的 payload 与关闭行为。不是浏览器/DOM 测试。
- Host 价格快照在 2026-12-14 再次对照实时 `GET /v1/models` 的 19 个 `pricing_profile.tiers`，无字段差异。

### 未验证

- 真实浏览器/Dsh Desktop 的视觉布局、鼠标交互、焦点恢复、IME、多标签页刷新仍未手测；仅新增了无 DOM 的 hooks 桩渲染测试。
- 仍未在运行中的 DSH settings 服务/真实 profile 上点过保存，也未让真实 settings 写入验证 `providers.nuaa.models` 与 `providers.nuaa.reasoning` 两条路径的目录刷新/持久化。`settings.mutate` 多 op 与 `reasoning` 可写性按 DSH 0.3.0-rc.2 源码核对。
- 其它模型的全部 7 档/off 效果、逐模型真实上下文硬顶、动态折扣与缓存计费仍未验证。

### 构建

- `node scripts/build.mjs` → `@local/dsh-plugin-nuaa-gateway@2.12.0`：**71 个文件，约 26.89 MB**；zip `D:\CODING\WorkSpaces\dist\dsh-plugin-nuaa-gateway-2.12.0.zip`（约 26.24 MB，pwsh Compress-Archive）。旧版本 zip 仍在 dist，构建脚本只提示不删除。

## 2.11.0 (2026-12-14)

### 变更

- **4 个 DeepSeek 模型的 `contextWindow` 放宽到 1.02M**：按用户 2026-12-14 的要求，把 `deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 的 `contextWindow` 从 272144 改为目录标称的 **1024000**。`maxTokens` 未变，仍是 `min(目录 max_tokens, 131072)`；默认模型 `deepseek-v4.1-flash` 仍为 272144 / 131072，其它模型仍按 `min(目录 context_window, 272144)` 保守封顶。
- 新增 `GATEWAY_LARGE_CONTEXT_LIMIT = 1024000` 与 `NUAA_LARGE_CONTEXT_MODEL_IDS`（`src/host/models.js`，测试经 `__testing` 读取）。这四个模型的网关实际合计硬顶**没有逐模型实测**；当前按用户要求/目录标称使用，若请求报 `CONTEXT_WINDOW_EXCEEDED` 要再评估。

### 测试

- `test/cases/models.mjs` / `test/cases/config.mjs` 更新：4 个例外为 1024000，`maxTokens` 仍 131072，默认模型仍 272144；`npm test` → **82 passed / 0 failed**（离线）。

## 2.10.0 (2026-12-14)

### 变更

- **模型选择器入口收敛到校园状态灯右键**：移除 DSH 模型选单底部的「NUAA 模型 · 管理…」项（`conversation.input.model.options` slot）与输入框工具行的「NUAA 模型 x/19」按钮（`conversation.input.left/nuaa-model-button`）。现在只有**右键** `conversation.input.left/nuaa-campus` 状态灯打开选择器；左键仍是原行为（非校内时拉起 EasyConnect，其它状态刷新）。状态灯 `title` 末尾增加「右键管理 NUAA 模型」。
- Client 源码：`plugin.cjs` 注册槽位由 5 个降为 3 个（`shell.overlay/nuaa-fallback-ask`、`shell.overlay/nuaa-model-picker`、`conversation.input.left/nuaa-campus`）；`campus-chip.cjs` 加 `ref` 与 `onContextMenu`（`preventDefault` + `stopPropagation` → `openModelPicker(buttonRef.current)`）；`model-picker.cjs` 删除 `ModelMenuOption` 与未用的 `chevron()`，只导出 `ModelPickerMount`；`model-styles.cjs` 只保留 `modalCss`。
- 删除文件：`src/client/model-button.cjs`。

### 验证

- `npm run build:client` 重新生成 `client.js`（991 行）；`npm test` → **81 passed / 0 failed**。新增一条组件级回归（`test/cases/client.mjs`）：右键 `nuaa-campus` 的 `onContextMenu` 会 `preventDefault` 并派发 `nuaa-gateway:open-models`，左键 `onClick` 不派发该事件；slot 断言更新为三个。
- **未在真实浏览器手测**：右键菜单实际弹出、布局与视觉、焦点返回；也未在运行中的 DSH 里重新加载 bundle 验收。

## 2.9.1 (2026-12-14)

### 修复

- **DSH 0.3.0-rc.2 不接受 JSON Schema 的 type 数组，插件一加载就报 `JsonSchemaError`，整包无法激活**（`unsupported JSON schema: schema.properties.httpStatus.type must be a single type string (type arrays are not supported)`）。DSH 的 JSON Schema 子集只接受单个 `type` 或 `oneOf`；把 `nuaa_campus_status` / `nuaa_campus_connect` 的 `httpStatus` 与 `nuaa_campus_diag` 的 `resolve4` / `resolve6` / `lookup` / `lookupFamily4` 这些可空字段从 `type: ['integer', 'null']` / `type: ['array', 'null']` 改成 `oneOf: [{ type: 'integer' }, { type: 'null' }]`（数组项为 `{ type: 'array', items: { type: 'string' } }`）。
- 新增回归：扫描五个工具的全部 `parameters` / `output.schema`，不允许出现 type 数组；并断言三个工具的 nullable 字段使用 `oneOf`。
- 在运行中的 DSH 0.3.0-rc.2 上用 `plugin_manager set_bundle` 重新启用 → `application: applied`，`include:nuaa-gateway` 的 `fiberPhase: active`，五个 `nuaa_*` 工具已注册。
- 另（非仓库内容，仅本机 desktop profile）：`@local/dsh-nuaa-gateway` 的 link 原先指向已不存在的 `D:/CODING/WorkSpaces/default/plugins/dsh-plugin-nuaa-gateway`；已把 `package.json` / `pnpm-lock.yaml` 的 link 指回当前插件目录 `D:/CODING/WorkSpaces/dsh-plugin-nuaa-gateway` 并用 DSH 自带 pnpm 重装。

### 验证

- `npm test` → **80 passed / 0 failed**（新增 1 条 schema 回归）。
- 运行中 DSH：插件 `fiberPhase: active`；`cordis_inspect` 的 `Tool.listTools` 列出 5 个 `nuaa_*` 工具。

## 2.9.0 (2026-12-14)

### 新功能

- **19 个 NUAA 模型全部接入**：按 2026-12-14 实时 `GET /v1/models` 更新 `cordis.patch.yml` 的 `providers.nuaa.models`：DeepSeek 5 个、GLM 4 个、Kimi 3 个、MiniMax 2 个、MiMo 2 个、混元 1 个、StepFun 2 个，含 `deepseek/…` 前缀别名。默认模型仍是 `nuaa/deepseek-v4.1-flash`；每个模型的 `contextWindow = min(目录 context_window, 272144)`、`maxTokens = min(目录 max_tokens, 131072)`。DSH 0.3.0-rc.2 只支持 text/image 输入，因此 `audio`/`video`/`file` 能力没有写入配置。
- **模型可见性选择器**：composer 输入框工具行新增「NUAA 模型」按钮，**左键或右键**都会打开选择器；DSH 模型选单底部也有「NUAA 模型 · 管理…」入口。弹窗沿用 DSH 的 `--dsw-*` 主题变量、面板圆角/阴影/焦点环与 checkbox 样式，支持筛选、全选、清空、取消和保存；默认全部 19 个模型都勾选。保存走 DSH 官方 `ctx.settings.mutate`（`llm-pi-ai` 的 `providers.nuaa.models`，带 revision guard），不是改动 DSH 内部方法。隐藏的模型会从 NUAA 的模型目录/模型选单移除；已在使用它的会话需要切回其它模型。至少保留一个模型；不同页面并发保存会返回 `STALE` 并重新载入。
- **思考档位**：`nuaa` 的 19 个模型都声明 `reasoningEfforts: off/minimal/low/medium/high/xhigh/max`，provider 默认 `reasoning: high`。`compat.thinkingFormat: deepseek` 下，`off` 发 `thinking.type=disabled`；其它档位发 `thinking.type=enabled` + `reasoning_effort=<同名 wire 值>`。网关还接受 `none`/`ultra`，但 DSH 0.3.0-rc.2 没有对应档位键，因此不暴露。
- **可选 live 测试**：`SMOKE_LIVE=1` 时除 `/v1/me` 外还会拉真实 `/v1/models`，断言 19 个内置 id 全部在列（不要求目录只能有这 19 个）。
- 保留此前的开发用探测脚本（`scripts/nuaa-api-probe.mjs` 等）；它们不包含在默认离线测试里，也不会打印 Key。

### 新增文件（按功能拆分）

- Host：`src/host/models.js`（规范模型目录、settings 读写与 revision 处理）；`routes.js` 注册 `/api/nuaa-gateway/models`。
- Client：`src/client/model-settings.cjs`（分组/筛选/切换与 HTTP、事件 helper）、`model-styles.cjs`、`model-button.cjs`、`model-picker.cjs`。
- 测试：`test/cases/models.mjs`；`test/cases/config.mjs`、`host-surface.mjs`、`client.mjs`、`live.mjs` 同步扩充。

### 验证

- 离线 `npm test`：**79 passed / 0 failed**；默认不访问外网。新增测试覆盖 19 模型目录、容量上限、7 档配置、settings 读取/写入/冲突/错误、自定义字段保留、GET/POST 路由、Client 分组/筛选/事件 helper。
- 实时探测（2026-12-14）：`GET /v1/models` 返回 19 个模型；逐模型发一条 `max_completion_tokens: 32`、`thinking.type=enabled`、`reasoning_effort=high` 的极小 chat，19/19 HTTP 200 且 `reasoning_tokens > 0`（部分 `finish_reason=length` 是 32 token 上限所致，不是接口拒绝）。HTTP 200 只证明“被接受”；档位强弱顺序、所有模型的全部档位与 `off` 的逐模型效果尚未完整验证。上一轮已在 `deepseek-v4.1-flash` 上验证 `thinking.type=disabled` 使 reasoning_tokens 为 0。
- 仅以 DSH 0.3.0-rc.2 安装包源码和 `dsh-llm-pi-ai` 的 `Config` schema 校验为据；**没有**在真实浏览器里点击/验收新弹窗、焦点、多会话同步，也没有在真实 DSH 设置服务上执行一次写入（settings 路径用同形状的离线 fixture 覆盖）。详见 `docs/HANDOFF.md`。



这一版处理 [docs/CODE-REVIEW.md](docs/CODE-REVIEW.md) 的 F-01～F-15，并把 Host / Client 大文件按功能拆分，补齐多轮交接文档。

### 修复（按评审编号）

- **F-01**：`contextWindow` 从 1,000,000 改为网关有效总容量 **272144**（`maxTokens` 仍 131072）。DSH 默认压缩阈值从约 80 万降到约 7.5 万 token，输入超过约 14.1 万就撞网关硬顶的窗口问题消失。
- **F-02**：`CONTEXT_WINDOW_EXCEEDED` 现在和 `IMAGE_OFFLOAD_REQUIRED` 一样原样上抛 finish，DSH 的 `compaction-basic` 能触发溢出压缩重试，不再被当普通失败问到官方回退。
- **F-03**：`src/host/process.js` 的 `startEasyConnect()` 为每个 detached spawn 挂 `error` 监听，并等 `spawn`/`error` 事件；启动失败返回 `spawn-failed`，不再触发未捕获 error 崩掉 Host。
- **F-04**：`pendingAsk` 单槽位改为 `state.pendingAsks` Map（按 ask id）；每个 ask 独立 3s/60s 计时器；GET 返回 `{ asks, ask }`；POST 按 id 精确结算。页面按队列逐个显示。
- **F-05**：测试入口拆成 `test/cases/*.mjs`；所有 `check` 都 await；默认测试不再访问真实 DNS/网关；`483` 路径注入假探测与零延迟；`js-yaml` 缺失静默跳过改为自带 YAML 子集解析，失败会正确设置非零退出码。
- **F-06**：`nuaa_campus_connect` 删除模型可传的 `path` 参数，只保留 `timeoutMs`；EasyConnect 位置改由插件行配置 `config.easyConnectPath`（用户设置）或默认路径决定。
- **F-07**：失败文案的“尝试 N 次”改用实际尝试次数（AUTH 一次显示 1 次，三次重试显示 3 次）。
- **F-08**：回退投影保留 assistant 的 `source.provider/model`，只去掉 `replayState`；仍会移除 reasoning 块并修补孤儿 tool 结果。
- **F-09**：`nuaa_campus_connect` 的工具描述、`timeoutMs` 说明与实际一致：默认 0（立即返回），范围 0–180000。
- **F-10**：`withFallback` 的重试/询问/回退等待，以及 `nuaa_campus_connect` 的轮询，都会观察 `AbortSignal`；取消返回 `aborted`/`error:'aborted'`，不再继续花官方额度或后台等到超时。
- **F-11**：Client 端“30 分钟内不再问”改为按 sessionId 的 sessionStorage 键（`nuaa-gateway.mutedUntil:<sessionId>`）；静默分支发 `fallback-sticky` 同步 Host。弹窗按 Host 返回的 asks 队列依次处理。
- **F-12**：重写 README/DEPLOY，修正 API 指南的鉴权与 384000 参数，修正多模态通知示例，同步 locale 为五个工具、vendor 说明；补充 AGENTS/HANDOFF/WORKLOG。
- **F-13**：`formatResetClock` 用 Date 解析真实偏移并用 Asia/Shanghai 展示（支持 +00/+08:00/Z）；`fetchGatewayAccount` 保留 baseURL 的 protocol/port，支持本地 http 端点，并加响应大小上限/错误事件；额度缓存作用域改 Key 的 SHA-256。
- **F-14**：`resolvePaths` 的 `agree` 只比较三条 IPv4 集合，另报 `resolve6/lookupV6/hasIPv6`；null 数组进入 schema；hosts 建议改用观测到的 resolve4 地址并提示离开 VPN 后删除。
- **F-15**：`nuaa_gateway_route` 服务缺席时返回 `ok:false`；会话切换显式 await 保存默认值并按实际返回 `scope:'session+default'` 或 `session`；非法 action 明确拒绝。

### 其它修复与调整

- `isRetryable` 对无数值 code 的失败按 status 判断：400/401 等 4xx 不再重试，429/5xx 与未知形状重试。
- `attemptOnce` 对“已输出后流自然结束但没有 finish”的情况合成 TRANSPORT error finish，避免把半截成功交给上层；回退已输出后失败不再误记 ok。
- Provider 的 `source.provider/model` 类型契约测试、campus_diag null schema 回归、额度本地 HTTP 服务测试、每个会话静音键单测等新增。
- 新增 `package.json` 的 `scripts`（test/build/build:client）与 `engines.dsh: ^0.3.0-rc.2`。
- 独立复核后补修：pending ask 改为“GET 领取全部但只有队首启动 60s，settle 后 promote 下一个”；`nuaa_gateway_health`/`nuaa_campus_status`/`nuaa_campus_diag` 也观察 `exec.signal`，DNS 用可取消 race，`probeEndpoint` 进行中 abort 统一为 `ABORTED`，connect 每次 awaited 探测后复检；`resolvePaths` 的 family:4 lookup 用 `all:true` 支持多条 A 记录；新增 483 确认校外/重试耗尽、回退已输出失败记 failed、工具取消短路等测试（71 项）。
- 构建脚本的 zip 步骤加 `createZip()` 回退：依次尝试 `powershell.exe Compress-Archive`、`pwsh Compress-Archive`、`tar.exe -a`，修复本机 Windows PowerShell 5.1 Archive 模块不可用导致构建失败的问题。

### 重构

- `index.js` 从约 1519 行缩为 9 行入口；Host 实现拆到 `src/host/*.js`（constants/state/failures/abort/projection/ask/probes/process/quota/campus/health/fallback/tools/routes/testing）。
- Client 拆到 `src/client/*.cjs`（constants/utils/fallback-gate/campus-chip/plugin）；`scripts/build-client.mjs` 零依赖打包成 `client.js`（生成物，不要手改）。
- 测试入口 `test/smoke.mjs` 缩为编排器；按功能拆到 `test/cases/*.mjs`，夹具 `test/fixtures/host.mjs`、支持 `test/support/*.mjs`。
- `scripts/build.mjs` 在真正构建前重新生成 `client.js`；dry-run 只提示。
- 文档新增 `AGENTS.md`（协作约定/不变量）、`docs/HANDOFF.md`（交接快照）、`docs/WORKLOG.md`（工作日志）。

### 测试

- `npm test` 离线套件全绿（数量见运行输出）；`SMOKE_LIVE=1` 需自备 Key 才会触达真实 `/v1/me`。
- 未在真实浏览器里做视觉/焦点验收；未调用需要 API Key 的真实模型。详见 `docs/HANDOFF.md` 的未验证边界。

## 2.7.5 (2026-12-14)

### 修复

- **网络不通时，状态灯卡在「正在检测」，`nuaa_campus_status` 直接报 `value.httpStatus must be an integer`。**
  现场：校 VPN 断开（`以太网 2` 退成 `169.254.x` APIPA、校内 IP `10.0.241.133:443` 不可达）后，
  探测每次超时返回 `httpStatus: null`；但 `nuaa_campus_status` / `nuaa_campus_connect` 的输出
  schema 把 `httpStatus` 声明为 `{ type: 'integer' }`，`null` 不合法 → 整条命令校验失败，
  前端拿不到结果，只能一直显示「探测中」。

  修法：两处 schema 改为 `{ type: ['integer', 'null'] }`。探测超时/失败是**正常**的
  「不可达」结论，不该让工具本身报错。这正是 2.6.0 加 483 识别时漏掉的一条路径。

### 说明

- 根本原因是**校 VPN 断了**，不是插件配置问题。重连 EasyConnect 后三路解析一致、网关 1769ms 正常。
- hosts 里那条 `10.0.241.133 token.nuaa.edu.cn` 的 pin 在 VPN 断开时会指向不可达地址，
  反而会放大「卡住」的时长；VPN 稳定连接时它是净收益，断开时记得也可以临时注释掉。

## 2.7.4 (2026-12-12)

### 修复

- **在 Models 页保存的 Key，状态灯却一直显示「未配置 Key」。**
  现场：`设置 → 模型` 里给 `nuaa` 路由填好 `NUAA_GATEWAY_KEY` 后，模型调用正常（路由能跑），
  但输入框那颗胶囊悬停仍是「未配置 Key」，额度读不出来。

  根因：插件侧查询额度时用的是 `gatewayKey(config)`，它**只读 `process.env`**。而在本产品里，
  从设置页保存的 Key 落在凭证服务（`ctx.credentials`，即 `~/.dsh/.credentials.yaml`），
  **不会**写进启动环境。`llm-pi-ai` 自己的 `resolveApiKey` 是先查凭证服务、查不到才退回
  启动环境（见其 `resolveApiKey`），插件绕开了这一步，于是「模型能用、额度不能用」。

  修法：新增 `resolveGatewayKey(ctx, config)`，按与适配器相同的优先级解析：
  `config.apiKey` → `ctx.credentials.resolve(apiKeyEnv)` → `process.env[apiKeyEnv]`。
  凭证服务缺席或抛错时静默退回环境变量，不影响没有该服务的组合。
  两个侧查询调用点（`fetchGatewayAccount`、`quotaStatus`）以及 `campusStatus` /
  `launchCampusClient` 相应改为接收 `ctx`；`gatewayKey` 保留原语义，继续供纯函数测试使用。

### 测试

- 新增第 5 节三项回归（通过 40 项）：① 凭证服务里的钥匙优先于环境变量；
  ② 凭证服务缺席 / 抛错 / 返回空串时退回环境变量；③ `apiKey` 仍压过凭证服务。

### 已知限制

- **进程环境变量的变化无法被感知**：如果钥匙是 `setx` 写进用户环境变量的，
  必须重启 DSH（或重新登录）才会进到进程里；凭证服务里的值则是每个请求现取，改完立即生效。

## 2.7.3 (2026-12-03)

### 修复

- **`maxTokens` 超出网关上界**。`nuaa` 路由的模型原先声明 `maxTokens: 384000`，长上下文会话必被网关拒绝：

  ```
  INVALID_REQUEST: Prefill server error ... max_completion_tokens is too large: 384000.
  This model supports at most 272144
  ```

  根因：`token.nuaa.edu.cn` 的 272144 是**输入 + 输出合计**的上限，不是两个独立预算。
  候选上限 262144 实测仍不够——输入到 20000 时合计 272149 已越界。
  现取 **131072**，给输入留出 141072 余量；实测输入 20000 / 50000 / 100000 三档
  配合 `max_completion_tokens: 131072` 全部 HTTP 200。

  `compat.maxTokensField` 由 `max_tokens` 改为 `max_completion_tokens`，与网关实际
  拒绝的字段名保持一致，出错时能直接对上。

### 测试

- 第 7 节断言从「等于 384000」改为「等于 131072 且小于网关合计上限 272144」，
  避免以后把上限改回去而测试仍然通过。

### 已知限制

- 网关会返回 `504 Gateway Time-out`（2026-12-03T08:27 观测到一次，连续 4 次尝试后回退）。
  这是上游瞬时故障，与本插件配置无关；出现时重试即可。
- 回退目标 `deepseek-official` 若账户余额为 0，会以 `declined` 结束，无法兜住网关抖动。
  需要可靠兜底时，把默认模型指向 `aliyun` 路由（免费额度，实测可用）。

## 2.7.2 (2026-11-29)

### 修复

- **回退投影制造「孤儿 tool 结果」，让安全网本身变成故障源——子智能体全军覆没**。
  现场：studymate 会话里 `resource-scout` / `curriculum-designer` 等子智能体在
  NUAA 断流（`TRANSPORT: Stream ended without finish_reason`）或网关 502 之后，
  回退到 `deepseek-official/deepseek-flash` 全部失败：

  ```
  INVALID_REQUEST: DeepSeek Messages tool result has no matching call
  ```

  根因有两处，都在「为换供应商而重写历史」的投影里：

  1. `fallbackOptionsFor` 会把内容清空后的 `assistant` 消息整条删掉（`undefined`），
     却原样保留它声明过的 `tool` 结果。provider 见到没有 call 的 result，直接拒绝
     整个请求。
  2. `textOnlyMessages` 更是显式跳过所有 `assistant`，只留 `user` / `tool` —— 必然
     让每个 tool 结果都变成孤儿。而且它在 `isHistoryRejection` 后作为最后手段执行，
     等于「第一次失败后再保证失败一次」。

  修法：
  - 新增 `declaredToolCallIds()` / `keepsToolResult()`，投影后按「还活着的 call」
    过滤 tool 结果；`fallbackOptionsFor` 现在保证不留孤儿。
  - `textOnlyMessages` 不再保留 `tool` 角色，而是把工具输出折叠成 `user` 文本
    （`[tool result]` 前缀）——信息不丢，角色合法。
  - 顺带覆盖一种现场情况：会话被中途打断时，历史里本来就可能存在没有 call 的
    tool 结果，现在也会被剔除而不是把请求带崩。

### 测试

- 新增第 13 节三项回归（通过 37 项）：① `fallbackOptionsFor` 保留 tool 必须
  有对应 call；② assistant 被删后的孤儿 tool 必须剔除；③ `textOnlyMessages`
  不得产生 `tool`/`assistant` 角色，且工具文本要折叠而不是丢弃。

### 已知限制

- 回退到 `deepseek-official` 仍可能因为**网关侧 502** 或**会话额度用满**而失败，
  那是上游问题，不是本插件能兜住的。失败时会明确写出两条路径各自的错误码。

## 2.7.1 (2026-11-28)

### 修复

- **`IMAGE_OFFLOAD_REQUIRED` 被网关当成普通失败吞掉，长会话里图片一多就必挂**。
  现场报错：`NUAA 网关失败（IMAGE_OFFLOAD_REQUIRED: pi-ai request images exceed the
  route image budget; 10 more oldest occurrence(s) must be offloaded. · 尝试 2 次）`。

  链路是这样的：pi-ai 适配器发现请求里的图片超过路由预算，抛
  `IMAGE_OFFLOAD_REQUIRED` 并带 `offloadImages: 10`；DSH 的
  `compaction-image-offload` 监听 `agent/request-error`，本来就该按这个数把最旧的
  10 张标成 `offloaded`（写一条 `image/offload` 事件）然后**原样重试同一轮**。

  但网关的 `withFallback` 在 `llm/stream` 外面又包了一层：它只认 `TRANSPORT` /
  `SERVER` / `RATE_LIMIT` 这几类可重试码，`IMAGE_OFFLOAD_REQUIRED` 不在表里 →
  立刻 `break` → 直接弹「改用官方？」→ 用户一取消，整轮变成
  `NUAA_FALLBACK_DECLINED`。于是**一个本来能自愈的请求变成了死局**，而且
  `offloadImages` 这个字段在弹窗路径上整个丢了，上层永远拿不到。

  修法：在回退逻辑之前把这类失败**原样上抛**，`code` 和 `offloadImages` 都不动：

  ```js
  if (failure.code === 'IMAGE_OFFLOAD_REQUIRED') {
    yield { type: 'finish', reason: { kind: 'error', failure } };
    return;
  }
  ```

  注意这不是"换个错误码"，是**不要拦**：卸载 + 重试的决定权在 DSH 的
  `compaction-image-offload`，网关没有资格替它做决定。

### 测试

- 新增两项回归（`test/smoke.mjs` 第 12 节，通过 34 项）：
  ① `IMAGE_OFFLOAD_REQUIRED` 必须原样上抛，且 `offloadImages` 不能丢；
  ② `AUTH` 这类普通失败**不能**被这条分支误伤，仍要走回退。

## 2.7.0 (2026-11-24)

### 修复

- **`deepseek-v4.1-flash` 的图片输入被关掉了**：`cordis.patch.yml` 里只写了
  `input: [text]`，于是 DSH 认为这个模型不收图 —— 粘贴截图、拖图片进输入框都没用。
  网关自己的 `/v1/models` 报告的是 `input_modalities: ["image","text"]`，实测也通
  （带图请求的 `usage.prompt_tokens_details.image_tokens` 为 407，回答能描述画面内容）。
  现在补成 `input: [text, image]`。
- **`maxTokens` 从 262144 抬到 384000**：对齐网关对外声明的 `max_tokens`。
  视觉任务尤其吃 `max_tokens` —— 推理 token 在 `max_tokens` 里扣，给 800 时会被
  reasoning 吃干净、`content` 返回空串。

### 文档

- `docs/API-KEY-GUIDE.md` 的模型参数表同步为 `max_tokens = 384000`，并新增一段说明
  v4.1-flash 支持图片输入（`input_modalities`、`image_tokens` 两处证据）。
- **新增 `docs/MULTIMODAL-NOTICE.md`**：可以直接转发给同学的通知稿。开头一段纯文本可整段
  复制到群里，后面补三条证据、DSH 与其他客户端的接法、以及五个踩过的坑。
  起因是不少人以为网关只有文本模型，还在手动把截图转成文字。

## 2.6.0 (2026-11-22)

### 修复

- **483 不再立刻弹窗**：识别「网关报 483，但校内探测说可达」这种组合——也就是刚连上 EasyConnect、
  系统解析器还在返回公网地址的窗口期。此时按 **1.5s / 3s / 6s** 继续重试，而不是马上让你选
  「改用官方 / 取消」。
  实测：连续两次 483 后成功 → 4.8s、3 次调用、直接出答案；一直 483 → 14.1s、正常以错误收尾，不死循环。
- 483 的提示文案改为指向「解析窗口会自愈」+ `nuaa_campus_diag`，而不是让你去连校园网。

### 文档

- DEPLOY 新增 8.1 节：解释解析分裂、给出**钉 hosts** 与**删除 hosts**的完整命令，
  并说明删除时必须用 `-Encoding ASCII`（默认编码会把 hosts 写成 UTF-16 导致整体失效）。

### 修正一处此前的错误判断

上一版我把会话缓存里的 `provider` 字段当成「这一轮全程跑在 workbuddy」的证据，据此否定了 483。
该字段记录的是**当前选择**，用户取消弹窗后切走，缓存里自然只剩新值——用事后状态否定事前失败，
推理方向是反的。实测确认 483 真实存在：同一域名、同一把 key、同一秒，`curl`(family:4) 得 200
而 Node `fetch`(lookup) 得 483。

## 2.5.0 (2026-11-22)

### 新增

- **`nuaa_campus_diag` 工具**：诊断「明明连着校园网/开了 EasyConnect，模型调用却报 483」。
  它把三条解析路径摆在一起对比：`dns.resolve4`（直连 DNS 服务器）、`dns.lookup({all:true})`
  （system resolver，Node fetch 用的就是这个）、`dns.lookup({family:4})`。
  实测已复现过三者不一致：`resolve4 → 10.0.241.133`（校内）而
  `lookup → 218.94.136.180`（公网，走 WLAN 被 483）。
- **483 的提示改成指向根因**：不再只说「去连校园网」，而是提示解析可能分裂，并指到 `nuaa_campus_diag`。

### 修复

- **测试框架静默吞掉异步失败**：`check()` 原来是同步实现，传入 async 函数时 try/catch 捕不到
  rejection，断言失败既不计入失败数、也不打印（还会输出 `[object Promise]`）。
  现在统一 `await`，并补了反向验证（故意插一个必败断言 → 套件确实变红）。

### 说明

这轮的教训：上一版我把「会话缓存的 provider 字段」当成「这一轮从头就跑在 workbuddy」的证据，
据此否定了 483 的真实性。那个字段记录的是**当前选择**，用户取消弹窗后切走，缓存里自然只剩新值。
用事后状态去否定事前失败，推理方向是反的。

## 2.4.0 (2026-11-22)

### 新增

- **`scripts/build.mjs`**：dist 打包变成可复现的脚本。
  `node scripts/build.mjs` 重建目录与 zip，`--dry-run` 只报告、`--no-zip` 只出目录。
  它会先把 `vendor/` 里的安装器抢救出来、清空重铺、再放回，所以重建不会丢那 26 MB。
- **`package.json` 增加 `dsh.artifact.dir`**：产物目录名显式声明，不再靠猜。
- **3 条新冒烟测试**（共 25 项）：产物名必须来自 `artifact.dir`、`dist/` 不许有野生产物、
  构建脚本必须保留 vendor。并对前两条做过反向验证——故意造出旧 bug 时测试确实会红。

### 修复

- **构建脚本第一次跑就翻车**：用 `package.name.split('/').pop()` 猜产物名，得到
  `dsh-nuaa-gateway`，与实际目录 `dsh-plugin-nuaa-gateway` 不符，于是另建了一个目录，
  还把 26 MB 的 `EasyConnectInstaller.exe` 孤立在旧目录里，打出的 zip 只有 0.05 MB。
  老目录和旧 zip 未被覆盖（写到了另一个路径），所以数据没丢。
  根因是「猜名字」，修法是让名字成为显式配置 + 加测试守住。

## 2.3.0 (2026-11-22)

### 新增

- **`test/smoke.mjs`**：可重复运行的冒烟测试，24 项。离线覆盖额度格式化、483 识别、重试判定、
  钥匙解析、路由与工具注册面、补丁与清单；`SMOKE_LIVE=1` 时额外打一次真实 `/v1/me`。
  跑法：`node test/smoke.mjs`。
- **`__testing` 导出**：把 `quotaView`、`groupDigits`、`campusHint`、`isCampusBlock`、`isRetryable`、
  `gatewayKey`、`gatewayBase` 暴露给测试，避免为了测纯函数去起网络。
- **`vendor/README.md`**：说明这个目录为什么在源码树里是空的、分发版里放什么。

### 修复

- `package.json` 的 `files` 列了 `vendor`，但源码树里没有这个路径——冒烟测试直接抓出来了。
  现在补了 `vendor/README.md`，清单与磁盘一致。

### 文档

- 新增本文件；README 补「状态灯」的部件说明（圆点 / 迷你条 / 百分比 / 状态字）。

## 2.2.0 (2026-11-21)

### 新增

- **状态灯直接显示余量**：`● ████░░ 76% 校内`。迷你条宽度 = 24h 周期余量百分比，
  颜色随余量变化（紫=充足，≤30% 黄，≤10% 红）；末尾淡显状态文字。
  额度读不到时自动退回「圆点 + 状态文字」，不会出现空条。

### 修复

- 无数据时会渲染出两个 `…`（状态字被重复追加）。

## 2.1.0 (2026-11-21)

### 新增

- **`GET /v1/me` 额度查询**：状态灯悬停多一行
  `周期 814/1000（81.4%） · 临时 16,804 · 13:42 重置`。
  接口里 1 个单位 = 网页上的 100 算力值，与本机账户页完全对得上。
- 插件行配置 `apiKey` / `apiKeyEnv` / `baseURL`，用于这次侧查询。

### 修复

- **额度缓存会串号**：原先只按时间判断，换 Key 后会返回上一个账号的余额。
  现在缓存按「Key 长度 + 后四位 + baseURL」区分。
- 额度失败时不再直接甩 `NO_KEY`，映射成中文（未配置 Key / 超时 / 返回格式异常 / 网关返回 401）。

## 2.0.0 (2026-11-21)

### 新增

- **EasyConnect 随包分发**：`vendor/EasyConnectInstaller.exe`（26 MB，官方 7.6.7.0）。
  `install.ps1` 检测本机是否安装，缺了就用它装：先试 `/S` 静默，60 秒复核，失败退回交互向导；
  需要管理员权限时弹 UAC；装失败只警告，不阻断插件安装。
- **输入框状态灯**：`conversation.input.left` 槽位，绿=校内 / 黄=校外 / 红=不可达 / 灰=探测中，
  黄红时点一下直接拉起 EasyConnect。
- Host 路由 `GET|POST /api/nuaa-gateway/campus`，15 秒缓存，避免页面轮询打穿网关。

### 修复

- **`install.ps1` 缺少 BOM**：Windows PowerShell 5.1 按 ANSI 读取无 BOM 的 UTF-8，
  中文会让解析器报「字符串缺少终止符」。改为 UTF-8 with BOM。

## 1.9.0 (2026-11-21)

### 新增

- `docs/API-KEY-GUIDE.md`：给同学的领 Key 指南（领用、验证、接进 DSH、接别的客户端、报错对照、`/v1/me` 字段表）。

### 修复

- `dist/` 是半旧快照：`cordis.patch.yml` 还是旧写法、README 说「两个诊断工具」（实际四个）。
- `package.json` 的 `files` 列了源码里不存在的 `DEPLOY.md` / `install.ps1`。

## 1.8.0 (2026-11-20)

### 变更

- 删除旧的 `@local/dsh-nuaa-route`（两包拆分时代的遗留）：profile 的 `package.json`、
  `pnpm-lock.yaml`、`cordis.patch.yml` 都不再引用它，留着只会多一层同时覆盖 `llm-pi-ai` 的补丁。
- `/ShortCutAutoLogin` 参数改为**空参数启动**：7.6.7.9 的 `EasyConnect.exe` / `SangforCSClient.exe`
  里都没有这个开关，学校快捷方式的 Arguments 也是空的。
- **凭证只留一处**：`cordis.patch.yml` 里两处（模型调用、额度查询）都读环境变量
  `NUAA_GATEWAY_KEY`，文件本身不再含明文令牌，目录可以直接分享。

## 1.7.0 (2026-11-11)

### 新增

- 识别校外拦截 483，直接给中文结论而不是甩一段 HTML。
- `nuaa_campus_status` / `nuaa_campus_connect` 两个校内连通性工具。

## 更早

`1.0.0`–`1.6.x`：路由 + 询问式回退 + 体检工具的最初实现，后来合并了 route / gateway 两个包。
