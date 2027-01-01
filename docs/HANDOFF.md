# HANDOFF — 当前状态与交接

> 最后更新：2026-12-26。本文件只讲当前可接力的状态；历史见 [WORKLOG.md](./WORKLOG.md)，协作约束见 [AGENTS.md](../AGENTS.md)。

## 1. 快照

| 项 | 值 |
|---|---|
| 插件版本 | `2.18.0`（`package.json`） |
| 目标 DSH | `^0.3.0-rc.2 || ^0.4.0-alpha.1`（本机 0.4.0-alpha.1） |
| 本轮完成 | 2.18.0：DSH 0.4.0-alpha.1 兼容性更新——2.17.2 因 `engines.dsh: ^0.3.0-rc.2` 被 0.4.0-alpha.1 以 `incompatible-version` 跳过；扩展 `engines.dsh: ^0.3.0-rc.2 || ^0.4.0-alpha.1`，`dsh.client.inject` 补 conversation，设置页提示去掉旧版本号并重建 `client.js`；升级指南/schema/接口逐项核对后无需改运行逻辑；本机 0.4.0-alpha.1 中插件已 active（5 工具 + 3 slot 已注册） |
| 离线测试 | **149 passed / 0 failed**（`npm test`；默认不访问外网，仅 127.0.0.1 假服务与临时目录） |
| Client bundle | 已由 `src/client/*.cjs` 生成（2.18.0 重建为 237,196 bytes / 4318 行）；`test/cases/client.mjs` 校验字节一致，hooks 桩渲染覆盖加载/切页/价格表/设置/拉取/锁/钳制与高峰时段编辑页 |
| 真实价格 | 2026-12-14 再次对照实时 `GET /v1/models`（200，19 模型）：本地快照的 19 项 base tiers 与 schedule 全一致。**2.14.0 的推断价没有用真实 Key 在真实扣费下验证**；2.15.0 价格表与 2.16.0 新模型都不改变基准价快照 |
| 真实 DSH settings | **未在运行中的 DSH 设置页点过保存**：用同形状 fake `SettingsForms` 单测 + 读取 DSH 源码；2.17.2 用真实 DSH 0.3.0-rc.4 宿主 + profile 副本验证延迟修复；2.18.0 在运行中的 DSH 0.4.0-alpha.1 用 `plugin_manager` 激活 linked bundle（`include:nuaa-gateway` active），未做真实 Electron 点击或 settings 页保存测试 |
| 浏览器 UI | **未做真实浏览器视觉/焦点/IME/多标签页手测**；hooks 桩渲染测试覆盖新高峰时段编辑页/钟表弹层触发逻辑，但不等于真实浏览器。2.18.0 通过 `cordis_inspect` Client `Slots.listSubTree` 确认三个 slot 在 DSH 0.4.0-alpha.1 中为 active |
| 构建产物 | **dist 仍是 2.12.0 的产物**（`../dist/dsh-plugin-nuaa-gateway` 71 个文件、约 26.89 MB；zip 约 26.24 MB）。**2.13.0～2.18.0 都没有重新构建/打包**：`../dist` 在会话 workspace 之外，需要另行批准后运行 `node scripts/build.mjs`；2.18.0 已重建 `client.js`（237,196 bytes / 4318 行）并通过字节一致测试 |

## 2. 2.16.0～2.18.0 网关拉取模型、设置锁、计价时段规则、maxTokens 硬顶与 DSH 0.4 兼容（可直接接力）

### 2.18.0 DSH 0.4.0-alpha.1 兼容性更新（2026-12-26）

- **背景/拒绝**：本机 DSH Desktop Runtime 已是 0.4.0-alpha.1；profile 中 `@local/dsh-nuaa-gateway@2.17.2` 因 `engines.dsh: ^0.3.0-rc.2` 被 DSH 以 `incompatible-version` 整包跳过（`rows: []`）。
- **升级指南核对**：读取 0.4.0-alpha.1 安装包 `docs/upgrade-guide/README.md` 与 v0.3.0-rc.2→rc.3→rc.4→v0.4.0-alpha.1 指南；与本插件相关的 `cordis-event-options`（已有 `{ prepend: true }`）、`cordis-associate-colon`（无关联点号服务键）、`pi-ai 1.10/1.11` 目录变化（自定义 `nuaa`/`aliyun` 显式模型表）、`compaction-basic` 变更（未配置相关键；阈值默认与自愈 code 不变）均兼容；其余指南项不涉及本插件接口面。
- **变更**：`package.json` → `2.18.0`；`engines.dsh` → `^0.3.0-rc.2 || ^0.4.0-alpha.1`；`dsh.client.inject` 补 `@deepseek-ai/dsh-client-ui-conversation`；`src/client/model-picker.cjs` 去掉设置页旧版本硬编码提示并重建 `client.js`（237,196 bytes）；注释、`test/cases/build.mjs`、`test/cases/models.mjs`、README/DEPLOY/ARCHITECTURE/CHANGELOG/文档同步。Host/Client 运行逻辑、路由、工具 schema、模型目录/容量/7 档思考、本地存储格式未变。
- **验证**：`npm run build:client`、`node --check client.js`、`npm test` → **149 passed / 0 failed**；用 DSH 0.4 的 semver 检查新范围接受 0.3.0-rc.2/rc.4 与 0.4.0-alpha.1、拒绝 0.4.0-alpha.0 与 0.5.0-alpha.1；5 个工具 schema 通过 `dsh-tools.assertObjectJsonSchema`、`cordis.patch.yml` 通过 `dsh-llm-pi-ai.Config`；运行中 DSH 0.4.0-alpha.1：`list_bundles` 显示 2.18.0 且无 `incompatible-version`，`set_bundle` 返回 `application: "applied"`，`list_plugins` 的 `include:nuaa-gateway` 为 `active`（total 269），`cordis_inspect` 可见 5 个 `nuaa_*` 工具，Client `Slots.listSubTree` 显示 `shell.overlay` 的 `nuaa-fallback-ask`/`nuaa-model-picker` 与 `conversation.input.left` 的 `nuaa-campus` 均 active。
- **未验证**：真实浏览器视觉/焦点/IME/多标签页；真实模型请求/`SMOKE_LIVE=1`/真实 `/v1/me`；运行中 settings 页点击保存；0.3.0-rc.2/rc.4 宿主本轮未重跑（范围保留，仅 semver/旧验证记录支持）；`../dist` 未重建；0.4.0-alpha.0 不支持。

### 2.17.2 修复启动期设置写入导致 DSH 无窗口（2026-12-26）

- **用户反馈**：DSH 桌面端启动后进程挂在后台、无法打开窗口。
- **根因/证据**：2.17.1 把 `plugin.apply` 改为 `async` 并在末尾 `await repairNuaaModelMaxTokens(ctx)`；profile 的 `providers.nuaa.models` 存在超限 `maxTokens`（`deepseek-flash=1023999`）时调用 `settings.mutate`。真实 dsh-desktop-host 复现宿主停在 `runProfile` 阶段不发送 `ready`；DSH 源码显示 `settings.mutate → configEditor.edit → hmr.runExclusive`，而启动期 HMR 配置刷新在等 `loader.await()`（等 `apply` 返回），互等死锁。profile 副本二分证明仅 `@local/dsh-nuaa-gateway` 触发；把 `1023999` 钳为 `393216` 或移除该 bundle 即恢复 `ready`。
- **修复**：`plugin.js` 的 `apply` 恢复同步；`models.js` 新增 `STARTUP_REPAIR_DELAY_MS=1000` 与 `scheduleNuaaModelMaxTokenRepair(ctx, {delayMs})`（`setTimeout` + `unref`，返回 disposer；`apply` 通过 `ctx.effect` 注册，卸载时取消）；到期调用原有 `repairNuaaModelMaxTokens`（保留字段/revision/只读跳过语义不变）；`testing.js` 导出新函数/常量；`repairNuaaModelMaxTokens` 注释写明禁止在 `apply` 内等待。
- **防复发**：`AGENTS.md` 新增不变量 20「启动期禁止配置写入（HMR 死锁）」与常见坑条目；`docs/ARCHITECTURE.md` §11/§12 记录死锁链路与约束；`test/cases/models.mjs` 覆盖 `apply` 非 async/零写入、延迟修复、定时器取消与源码静态守卫。
- **验证**：`npm test` → **149 passed / 0 failed**；真实 DSH 0.3.0-rc.4 宿主 + profile 副本：约 2s 内 `ready`，约 1s 后副本 `cordis.patch.yml` 的 `deepseek-flash.maxTokens` 从 `1023999` 变为 `393216`。
- **未验证**：真实 Electron 窗口点击；真实用户 profile（下次启动 DSH 时会触发延迟修复写入）；`SMOKE_LIVE=1`；`../dist` 未重建。

### 2.17.1 max_completion_tokens 硬顶与超限自动修复（2026-12-25）

- **用户反馈**：有时报 `INVALID_REQUEST 400: ... Range of max_completion_tokens should be [1, 393216]`。排查真实会话日志（`CKYF-2027` 与 `JLC-Sourcing-MCP` 的历史会话）都显示 `nuaa/deepseek-flash` 请求 config 为 `maxTokens: 1023999`；profile `providers.nuaa.models` 当前也保存该值。DSH `llm-pi-ai` 会把显式配置的 `maxTokens` 物化为默认 `max_completion_tokens`。
- **根因与实测**：直连网关用本机 Key 探测，`deepseek-flash` 在 `max_completion_tokens=1023999` 时有时 200（工具/系统提示完整请求也通过），但在用户会话中 400 报 `[1,393216]`，说明网关会按路由/后端切换，同一配置会间歇性报错。另测到 `deepseek-v4.1-flash` 最多 272144、`minimax-m4` 最多 262144；未逐一验证 19 个模型的所有路由硬顶。
- **Host**：`constants.js` 新增 `GATEWAY_MAX_COMPLETION_TOKENS=393216` 与 `CLAMPED='__nuaaClamped'`；`models.js` 的 `NUAA_MODEL_LIMITS`、`gateway-catalog.js` 的 limits 收紧到 `min(标称, 393216)`；`models.js` 新增 `clampNuaaRequestMaxTokens`、`repairNuaaModelMaxTokens`（读取 profile、保留其它字段、带 revision 调 `settings.mutate`、冲突/只读不写）；`plugin.js` 在 `apply` 末尾触发修复，并以 `{prepend:true}` 注册 `llm/stream` 监听器，对仍未修复的超限 `maxTokens` 用副本递归一次（带 `__nuaaClamped`，不修改 DSH 冻结请求）。
- **Client**：`model-preferences.cjs` 的 `applyFetchedSettings` 在上下文钳制后再按 `limitOf(model,'maxTokens')` 钳制并去重计数；校验报错改为「不能超过上限」；`model-picker.cjs` 的拉取/设置提示写明 393216 硬顶。`client.js` 重新生成（237,201 bytes）。
- **测试**：`models.mjs` 新增/更新硬顶 limits、拒绝保存 393217、启动修复 1023999/上下文钳制/只读跳过/幂等、`plugin.apply` 自动修复与 `prepend`、超限请求递归钳制与未超限直通；`catalog.mjs`/`client.mjs` 更新拉取钳制期望；`npm test` → **147 passed / 0 failed**。
- **未验证**：真实 DSH 重启后启动自动 `settings.mutate` 是否在 settings 服务就绪时写入 profile 并立即触发 `llm-pi-ai` 重载；真实浏览器设置提示与保存；`SMOKE_LIVE=1` 整包；`../dist` 未重建。真实 profile 的 `maxTokens: 1023999` 仍存在，直到插件被重新加载/DSH 重启执行启动修复或用户手动保存。

### 2.17.0 模型计价高峰时段编辑页（2026-12-17）

- **用户请求（已确认范围）**：把「模型计价」页只读的计价高峰时段识别文字改为点击后进入独立编辑页；页面含周一至周日选择、每天多个起止时段（钟表形式）。调整对象是影响本机推断分桶的模型高峰时段规则，而不是价格表自由文本。
- **Host**：新增 `src/host/price-schedules.js`（校验/规范化/签名/覆盖调度簿/文件存储，默认 `<DSH_PROFILE_DIR>/nuaa-gateway-price-schedules.json`，无环境变量回退 `~/.dsh/...`，`priceScheduleStorePath` 覆盖、`false` 仅内存）；`price-inference.js` 抽出 `periodForSchedule`，`inferPriceBuckets` 接受 `options.schedule`；`usage.js` 记录批次 `scheduleKey`、旧规则观测跳过并报告 `skippedStaleSchedules`、跨规则批次计入 `skippedMixedPeriods`、兼容旧文件缺签名（按基准）；`routes.js` 新增 owner-only `GET/POST /api/nuaa-gateway/schedules`；`plugin.js`/`testing.js`/`test/fixtures/host.mjs`/`cordis.patch.yml` 同步。
- **Client**：新增 `model-schedule.cjs`、`model-clock.cjs`；`model-picker.cjs` 增加入口（顶部所选模型时段按钮 + 基准价快照每行）与独立编辑页（七星期、逐日多时段、24 小时钟面弹层、倍率、复制、行内校验、实时预览、恢复默认、保存后刷新用量与旧规则提示）；Escape 层级与保存中禁用；`model-styles.cjs`/`constants.cjs` 同步；`client.js` 重新生成（236,828 bytes）。
- **契约边界**：规则只影响本机推断与记录说明，不改变网关实际计费，仍以 `/v1/me` 实扣为准；旧规则观测保留在总用量但不在新规则推断中，恢复默认后重新可用。文件不含 prompt/响应/请求头/Key。
- **测试**：新增 `test/cases/price-schedules.mjs` 12 条；`host-surface.mjs` 改八条路由；`client.mjs` 新增 hooks 桩编辑页用例（星期、钟表、校验、保存 payload、刷新用量、恢复默认 `null`、Escape 层级）；`npm test` → **143 passed / 0 failed**。
- **未验证**：真实浏览器/Dsh Desktop 钟表弹层视觉、焦点/IME/窄屏与多标签页；真实 profile 的 `priceScheduleStorePath` 重启持久化；真实网关扣费下按自定义规则推断。hooks 桩不是 DOM/浏览器验收。

### 2.16.3 修复重启后模型名回退硬编码（2026-12-17）

- **用户反馈**：重启 DSH 后模型菜单仍显示硬编码名称，而不是之前获取并保存的模型名。
- **根因**：本机 profile 的 `cordis.patch.yml` 没有 `nuaa-gateway` 插件行，也未配置 `modelLockStorePath`；按 2.16.2 实现锁与名称只在内存，且 profile 下不存在锁 JSON 文件，因此重启后无从载入。DSH settings 中已保存了已接入模型的 `name`（如 `deepseek-flash` 的 `DeepSeek flash（最新1214版）`），但插件此前不会从 settings 回填名称。
- **修复**：`model-locks.js` 新增 `defaultModelLockStorePath` 与 `MODEL_LOCK_STORE_FILE_NAME`；`plugin.js` 未配置 `modelLockStorePath` 时默认使用 `<DSH_PROFILE_DIR>/nuaa-gateway-model-locks.json`（无该环境变量回退 `~/.dsh/nuaa-gateway-model-locks.json`），显式路径优先，`false` 关闭持久化。`gateway-catalog.js` 新增 `seedNames`（只补缺失、不覆盖锁文件/网关名称），并按锁文件上限过滤名称/id；`models.js` 在 `readNuaaModelState` / `saveNuaaModelState` 时从 DSH settings 的 `providers.nuaa.models[].name` 回填。`test/fixtures/host.mjs` 默认注入 `modelLockStorePath: false` 避免离线测试触碰真实 profile。
- **测试**：`catalog.mjs` 新增 3 条（默认路径解析、settings 回填/优先级、未配置默认跨实例与 `false` 仅内存）；`npm test` → **130 passed / 0 failed**。
- **未验证/注意**：真实 DSH 重启后的默认锁文件写入与真实浏览器界面仍未手测。用户升级后需重启 DSH 加载新代码；已保存到 DSH settings 的模型名会立即回填，其他模型需再点一次「拉取模型」才会把全部 19 个有效名称写入默认锁 JSON。

### 2.16.2 模型名称持久化到设置锁 JSON（2026-12-17）

- 用户要求：模型名称持久保存，在抓取模型名称后写入之前保存设置锁的 JSON 文件；每次启动从文件读取，不直接使用硬编码值。
- 实现：`modelLockStorePath` 同一个 JSON 增加 `names`（id→显示名）与 `namesUpdatedAt`；`model-locks.js` 增加 `nameMap()`/`replaceNames()`，兼容旧文件（无 `names` 视为空）。`plugin.js` 启动时先创建 lockBook 再把 `nameMap()` 传给 `createGatewayCatalog({names})`；`/models/fetch` 成功后 `locks.replaceNames(catalog.names())` 写回文件；`gateway-catalog.js` 的 `builtinEntry` 使用持久化名称（`nameFromGateway=true`），`models.js` 的 `composeModels` 据此覆盖 `name`。未配置 `modelLockStorePath` 时仍仅当前运行期内存。
- 测试：`catalog.mjs` 覆盖名称写入锁文件、跨 Host 实例从文件读取、`createGatewayCatalog({names})`；`npm test` → **127 passed / 0 failed**。
- 未验证：真实浏览器、真实 DSH 保存后模型选单/目录刷新、真实 profile 的锁文件重启持久化、`SMOKE_LIVE=1` 整包。

### 2.16.1 拉取后更新内置模型显示名（2026-12-17）

- 用户反馈「拉取模型后名称和之前一样」；确认这是 2.16.0 的实现（内置 19 名称保持规范目录，只有新模型用网关 `display_name`）。按用户要求改为：显式拉取后内置模型有效名称使用网关 `display_name`（重名追加 id），`composeModels` 保存时覆盖这些模型的 `name`。网关未返回的模型保持原名；未拉取时保持原行为；未识别自定义模型与其它字段保留。
- 测试：`catalog.mjs` fixture 增加 `deepseek-flash` 名称变化，覆盖解析/目录合并/read/save/Client 合并；`client.mjs` hooks 桩断言拉取后选择列表和设置行显示新名称。`npm test` → **127 passed / 0 failed**。
- 未验证：真实浏览器视觉/焦点、真实 DSH 保存后模型选单/目录刷新、真实 profile 锁持久化、`SMOKE_LIVE=1` 整包。

### 2.16.0 拉取模型/设置与逐模型设置锁（2026-12-17）

- **用户请求**：模型选择页增加「拉取模型」、模型设置页增加「拉取模型设置」，从网关拉取当前模型与上下文长度；不影响原功能，方便自定义上下文长度；每个模型增加「设置锁」，锁定后设置不被自动替换。
- **已确认决策**：拉取模型合并网关新模型并允许接入（新模型默认不勾选；已保存的自动勾选；网关未返回的保留并标记）；拉取设置填网关标称值，未锁定草稿直接覆盖并提示，`max_tokens >= context_window` 钳制为 `context_window - 1`；锁只防自动替换、不禁止手动编辑；锁存 Host，可选 `modelLockStorePath` JSON，未配置仅内存；内置 19 默认目录与计价页不变。
- **Host**：新增 `src/host/gateway-catalog.js`（`gatewayModelsUrl` / `parseGatewayModels` / `fetchGatewayModels` / `createGatewayCatalog`）与 `src/host/model-locks.js`（`createModelLockBook` / `createFileModelLockStore`）。`models.js` 的 `readNuaaModelState` / `saveNuaaModelState` / `validateModelSettings` / `composeModels` 接受可选 catalog；新模型只有当前运行期 catalog 中的 id 可保存，保存字段仍是 DSH schema 允许的 6 项。`routes.js` 新增 `POST /api/nuaa-gateway/models/fetch` 与 `GET/POST /api/nuaa-gateway/models/locks`，现有 `/models` 响应附加 `locks` 快照；`plugin.js` 读取 `modelLockStorePath` 并装配 catalog/lockBook；`cordis.patch.yml` 注释说明。
- **Client**：`model-settings.cjs` 增加 `fetchGatewayCatalog` / `readModelLocks` / `writeModelLocks`；`model-preferences.cjs` 增加 `mergeCatalogState` / `applyFetchedSettings` / `toggleLockId` / 锁快照 helper；`model-picker.cjs` 增加「拉取模型」「拉取模型设置」按钮、每行「锁定/已锁定」按钮、提示与锁元数据；`model-styles.cjs` 增加中性提示、网关新增/未返回标记、锁按钮与元数据样式。
- **测试**：新增 `test/cases/catalog.mjs` 8 条；`host-surface.mjs` 改七条路由；`client.mjs` 增加拉取/锁 hooks 桩渲染用例；`npm test` → **127 passed / 0 failed**；`node --check client.js` 通过；`client.js` 与源码字节一致（168,042 bytes）。
- **验证/未验证**：已用本机已存 Key 对真实 `GET /v1/models` 做一次只读拉取（200，19 个模型，嵌套 `model_info` 解析成功；未打印 Key；本次无新增模型）。**未验证**：真实浏览器视觉/焦点/IME/多标签页；真实 DSH settings 保存/重载与 DSH 目录刷新；真实 DSH 里的拉取/锁按钮；真实 profile 的 `modelLockStorePath` 重启持久化；`SMOKE_LIVE=1` 整包。目录快照不落盘，重启后需再点「拉取模型」重新发现已保存的新模型。

### 2.15.0 删除试算并新增可编辑价格表（2026-12-16）

- **用户请求**：将用量（模型计价）页的价格试算删除，新增记录价格功能方便把已获取的时段价格记录下来，并允许编辑价格表（不同时段不同价格）。
- **Host**：新增 `src/host/price-book.js`（`createPriceBook` / `createFilePriceStore` / `PRICE_BOOK_*`）——整表校验后原子替换；每条记录 `{id, model, slot, window, note, inputPrice, cacheReadPrice, cacheWritePrice, outputPrice, updatedAt}`，单价 `null` 或非负有限数字；最多 500 条；model 必须是 19 项目录 id；slot 非空 ≤80；window ≤160；note ≤200；至少一项单价；id 缺省生成且唯一。错误码 `INVALID_ENTRIES / INVALID_ENTRY / UNKNOWN_MODEL / INVALID_SLOT / INVALID_PRICE / EMPTY_PRICES / DUPLICATE_ID`。默认仅内存；插件行 `priceStorePath` 开启本地 JSON（原子 rename、version=1、损坏忽略、不含 prompt/响应/Key；`lastStoreError` 报告写失败）。
- **路由**：`GET /api/nuaa-gateway/prices` 返回 `{ok,currency,unitTokens,persistent,lastStoreError,updatedAt,note,entries}`；`POST {entries:[...]}` 成功 200 返回快照，非法 400 `{ok:false,error,message,index?,field?}` 且不改变旧表；owner-only，沿用 DSH 权限。`routes.js` 注册五条路由；`plugin.js` 创建价格表并传入 `registerRoutes`；`cordis.patch.yml` 注释 `priceStorePath`；`testing.js` 导出价格表测试缝。
- **Client**：新增 `src/client/model-price-book.cjs`（草稿字符串、`parsePriceInput` 空→null、`validatePriceDrafts` 行内错误、`bucketHasRecordablePrice`、`recordBucketPrice` 同 model+slot 更新否则新增，带 date/推断/样本 note 与 schedule window、`readPriceBook` / `writePriceBook`、错误文案）；`constants.cjs` 加 `PRICE_BOOK_PATH`。`model-pricing.cjs` 删试算 helper 只留 `DEFAULT_PRICE_MODEL/priceDigit/scheduleLabel`。`model-picker.cjs` 计价页：删除本地费用试算卡；推断表每行加「记录价格」按钮（欠定无唯一价禁用，保存中禁用）；新增「已记录的价格」区，含已记录条数/持久化状态/最后保存时间/存储错误/成功提示，可新增/删除行，编辑模型 select、时段、时段说明、四项单价与备注，行内校验错误，非法时保存禁用；独立「保存价格表」整表 POST，与模型页脚主保存互锁；只读「基准价快照（只读参考）」保留；`model-styles.cjs` 增价格表输入/错误行样式、删试算卡样式。
- **测试**：新增 `test/cases/price-book.mjs` 7 条；`host-surface.mjs` 改五条路由；`models.mjs` 更新 Client 计价 helper 断言；`client.mjs` hooks 桩更新覆盖试算区不存在、价格表读取、记录推断价（欠定禁用）、编辑并保存、新增/删除行。`npm test` → **118 passed / 0 failed**，`npm run build:client` → `client.js` 2592 行 / 144,325 bytes。
- **未验证**：真实浏览器/Dsh Desktop 的新表交互/视觉/焦点/IME/窄屏横向滚动与多标签页、真实 profile 的 `priceStorePath` 持久化、`SMOKE_LIVE=1`；hooks 桩不是 DOM 测试。价格表是用户记录，不是账单或实扣证据。
- **契约限制**：价格表记录不是推导航/账单；界面/文档必须保留「以 /v1/me 实扣为准」。默认仅内存，只有 `priceStorePath` 才写本地 JSON，且不保存 prompt/响应/Key。

## 2. 历史变更（2.12.0～2.14.0，可直接接力）

> 注：下面 2.14.0/2.13.0 描述为历史记录；其中计价页「本地费用试算」已在 2.15.0 删除，价格表见上一节。

### 2.14.0 本地用量监测与真实单价推断（2026-12-15）

- **用量捕获**：`plugin.js` 只给 NUAA provider 的流包 `monitorUsageStream`；第一次尝试和带 `__nuaaRetry` 的重试都在源头包一次，官方回退流与 `__nuaaProbe` 不记录。`usage.js` 捕获 `{type:'usage', usage}` 的最后一个样本（`inputTokens` 未缓存输入、`cacheReadTokens`/`cacheWriteTokens` 另计、`outputTokens` 已含 reasoning）。
- **额度配对**：meter 在请求开始时（基线缺失或超过 30s）、请求结束后 250ms 异步读取 `/v1/me`；把 `budget_spent` 增量与按模型累计的 token 向量配对成观测。仅同一批次单一模型、未跨日期/时段分界、增量 > 0 才记录；混合模型、周期重置、零增量（重试后）都丢弃并计入 `monitor.dropped`；无待配对用量的正增量记入 `unattributedCost`。
- **单价推断**：`price-inference.js` 按模型 + `Asia/Shanghai` 日期 + 模型 schedule 时段分桶（当前只有 `deepseek-v4.1-flash` 有工作日 09:00–12:00、14:00–18:00 ×2；其它为「全天」）。每条观测 `cost = Σ(tokens×price)/1e6`，列归一化后用带非负约束的最小二乘枚举活动列子集；没出现过的分量保持 `null`；活动列秩不足 → `underdetermined` + `needed`（不给伪唯一价）；有边界 0 价 → `boundary`；残差 > `3e-6` CNY → `inconsistent`（仍返回拟合价 + 残差警告）。
- **HTTP**：`GET /api/nuaa-gateway/usage` owner-only，返回 `{ok, generatedAt, currency, unitTokens, timeZone, note, monitor, items}`；`items` 每项包含 `totals/observations/buckets`，`buckets` 含 `prices/activeColumns/rank/needed/samples/rmseCny/maxResidualCny/status`；GET 只返回当前报告，额度读取由 meter 在请求后异步做。默认仅内存（14 天/2000 条）；插件行 `usageStorePath` 可选 JSON 持久化（不含 prompt/响应/Key）。
- **Client**：`model-usage.cjs` helper；`model-picker.cjs` 计价页顶部「查看模型 + 刷新用量」，进入该页读取 usage，显示监测来源/基线/错误/未归属/跳过计数、累计用量/平均有效价、有效价 SVG 柱状图（高峰着色）、`按时段推断的真实单价` 表（4 个分量 + 相对基准倍率 + 样本 + RMSE/状态）以及空态/短期有效说明；原「本地费用试算」与 2026-12-14 基准价快照保留在下方；试算与快照不联网。
- **测试**：新增 `test/cases/usage.mjs` 13 条（含 127.0.0.1 假 `/v1/me` 端到端、文件存储、包装透传）；`host-surface.mjs` 改四条路由；`client.mjs` hooks 桩新增图表/时段表/欠定/刷新断言；`npm test` → **111 passed / 0 failed**。

### 2.13.0 探测耗时收紧（2026-12-15）

- 不可达（路径被黑洞）时一次校园探测从最坏 12.5s 降到约 3s：HTTPS 单次探测 6s→3s（`PROBE_TIMEOUT_MS`），**完整超时不再重试**（只有快速瞬时错误才 500ms 后重试一次）；DNS 查询加 `DNS_QUERY_TIMEOUT_MS=3000` 上限（`abort.js` 的 `raceTimeout`）。
- 并发化：`resolveCampus` 同时启动 A/AAAA（仍按 A 在前报告地址），`campusState` 让 DNS 与 HTTPS 探测并发（等较慢者而不是相加），`campusStatus` 用 `Promise.all` 并发额度与探测。
- `launchCampusClient` 只等探测、不等额度查询：状态灯左键 `POST {action:'connect'}` 的响应里不再有 `quota` 字段（`campus-chip.cjs` 只读 `already/started/error/alreadyRunning`，不受影响；启动后 1.5s 重新轮询）。
- 测试缝：`resolvePaths`/`resolveCampus`/`campusState` 接受可选 `deps`（假 DNS / `timeoutMs` / `probe`），`campusStatus`/`launchCampusClient` 接受 `deps.probe`/`deps.running`；生产默认不变。
- 未改：取消语义（`exec.signal` 全链路）、DSH 自愈透传、零输出边界、EasyConnect 安全 spawn、DSH owner-only 路由、`src/client/*` 与 `client.js`（生成物字节一致）。

### 三个标签页

- 入口完全不变：`conversation.input.left/nuaa-campus` 的**右键** → `nuaa-gateway:open-models` → shell.overlay 的 `ModelPickerMount`。左键行为、DSH 模型选单入口（不再有）和三个 slot 的注册都未改。
- 打开后 `DIALOG_TABS` = `models/模型选择`、`pricing/模型计价`、`settings/模型设置`。`role=tablist/tab/tabpanel`，选中 `aria-selected`，左右/Home/End 切页（`tabRefs` 移焦点）。三页共用 React 状态，一次 POST 一起保存；顶部关闭、Escape、Tab 焦点陷阱、遮罩、返回焦点都保留。
- **模型选择页**：原筛选（名称/ID/vendor）、厂商分组 checkbox、全选、清空、已接入 x/19、取消/保存；至少保留一个。`toggleModelId` 仍保持 canonical 顺序。
- **模型计价页**：19 项基准价表（CNY / 每 1M tokens：输入、输出、缓存读取、缓存写入）+ `deepseek-v4.1-flash` 时段说明；本地试算（默认 1M 未缓存输入 + 1M 输出；可改未缓存输入/缓存读取/缓存写入/输出（含思考）/计费倍率），实时显示 `¥` 6 位小数。没有请求外网、不可写 settings。
- **模型设置页**：顶部 provider 级「默认思考档位」select（7 档）；按已接入模型列 `contextWindow` / `maxTokens` 数字输入、搜索、逐行「恢复默认」、页脚「恢复全部默认」。校验：正整数、不超 `limits`、`maxTokens < contextWindow`；行内中文错误、非法时保存禁用。只列已接入的规范模型；未接入的先回第 1 页勾选。
- 页脚：模型选择页是「全选 / 清空 / 已接入 x/y」；设置页是「恢复全部默认 / 已接入 x/y」；计价页是「本地试算 · 实际以 /v1/me 为准」；右侧始终「取消 / 保存」（保存中禁用）。保存成功 `notifyModelsChanged()` 后关闭；STALE 用响应状态重载（`applyServerState`、草稿重置）并提示；其它错误显示在弹窗内的提示行。

### Host 新逻辑

- `src/host/pricing.js`（新增，100 行）：`NUAA_PRICING_CAPTURED_AT='2026-12-14'`、`publicNuaaPricing()`、`nuaaPricingFor(id)`、`estimateNuaaCost(id, usage, multiplier=1)`、`NUAA_PRICING_CURRENCY='CNY'`、`NUAA_PRICING_UNIT_TOKENS=1000000`。快照含输入/输出/缓存读/缓存写与 deepseek-v4.1-flash 高峰 schedule。`estimateNuaaCost` 公式：`(input×inputPrice + cacheRead×cacheReadPrice + cacheWrite×cacheWritePrice + output×outputPrice) × multiplier ÷ 1e6`；输出 tokens 已包含 reasoning tokens。
- `src/host/models.js`（400 行）：新增 `NUAA_MODEL_LIMITS`（每模型 contextWindowMax=min(标称,1024000)、maxTokensMax=min(标称,1024000)）；`publicNuaaModels()` 给每项附 `limits`；`readNuaaModelState` 多返回 `reasoning`、`settings`（19 个规范 id 的当前有效容量）、`pricing`；`saveNuaaModelState(ctx,{enabled,reasoning?,settings?},expectedRevision)` 统一校验/保存；`saveNuaaModelSelection` 成为 selection-only wrapper。
- 保存：`settings.mutate(ns, ops, revision)` 一个调用、带同一 revision：先 `[...settingsPath,'models']=nextModels`，若提供 reasoning 再 `[...settingsPath,'reasoning']=reasoning`。已验证 DSH 0.3.0-rc.2 的 `mutate` 顺序执行多个 path op；`composeModels` 仍保留现有字段/自定义模型，只覆盖给定模型的 `contextWindow/maxTokens`。
- 校验错误码：`INVALID_SETTINGS`、`UNKNOWN_MODEL`、`MODEL_NOT_ENABLED`、`INVALID_CONTEXT_WINDOW`、`INVALID_MAX_TOKENS`、`CONTEXT_WINDOW_TOO_LARGE`、`MAX_TOKENS_TOO_LARGE`、`MAX_TOKENS_EXCEEDS_CONTEXT`、`INVALID_REASONING`。空选择仍 `EMPTY_SELECTION`；stale/冲突仍 `STALE`/409。
- 路由 `/api/nuaa-gateway/models` 仍 GET/POST（owner-only），POST 请求体变成 `{enabled, revision, reasoning?, settings?}`；HTTP 状态沿用 200/400/409/503/500。GET 的模型每项有 `limits`，响应有 `reasoning/settings/pricing`。
- `src/host/testing.js` 导出新 pricing/limit/state 函数与常量；`routes.js` 改调 `saveNuaaModelState`。

### Client 新文件/改动

- 新增 `src/client/model-pricing.cjs`（106 行）：`parseTokenCount`、`parseMultiplier`、`parsePriceDraft`、`estimatePrice`、`formatCost`、`priceDigit`、`scheduleLabel`、`DEFAULT_PRICE_DRAFT`；无缓存写入价却填非零缓存写入 token 会报错。
- 新增 `src/client/model-preferences.cjs`（91 行）：`REASONING_LEVELS/LABELS`、`settingsDraft`、`resetSettingsDraft`、`validateSettingsDraft`（正整数、limits、maxTokens<context）。
- `src/client/model-settings.cjs`（151 行）：新增 `writeModelConfig({enabled,reasoning,settings}, revision)`；`writeModelState(enabled,revision)` 仍是 selection-only wrapper（POST 只含 enabled/revision）。保留原有分组/筛选/toggle/焦点返回/事件 helper。
- `src/client/model-picker.cjs`（702 行）：三标签组件（`DIALOG_TABS`）、使用 helper；`createModelPicker` 返回 `{ModelPickerMount, ModelDialog}`（后者只给测试）。
- `src/client/model-styles.cjs`（114 行）：三标签、价格表、试算卡、设置网格、窄屏适配。
- `client.js` 重新生成（1692 行）；**不要手改**。

### 契约限制（必须对用户如实说明）

- **「每个模型分别设默认思考档位」在 DSH 0.3.0-rc.2 不可实现为正式配置**：`llm-pi-ai` 的 model schema 只有 `name/contextWindow/maxTokens/input/reasoningEfforts/compat`；provider 的 `reasoning` 经 adapter `modelInfo.defaultEffort` 成为每模型的默认，会话显式选择会覆盖。因此设置页把它标成 **provider 级（所有 NUAA 模型共用）**，没有添加不生效的字段或 monkeypatch DSH。用户请求里“各模型默认参数”的思考强度只能按此能力范围交付；上下文/最大输出是逐模型的。
- **本地计价只是基准价**：快照不含 `discounts.default.current.composite_factor` 动态倍率（2026-12-14 晚间多个模型的 current factor 并非 1），不含实际账户折扣；高峰 2× 仅作为时段说明，不自动套入试算。文案必须保持“估算，以 /v1/me 为准”。缓存命中/写入的实际扣费也未逐模型验证。
- `reasoning` 写入的是 provider 级字段；会话显式选择的档位仍保留。默认模型与新会话是否立刻读取新默认按 DSH settings 的 volatile 语义，但没有在真实运行中手测。

## 3. 验证状态（可复现）

```powershell
npm run build:client                     # 生成 client.js（2.18.0 成功写出 237,196 bytes / 4318 行）
npm test                                  # 149 passed / 0 failed，exit 0（默认离线）
node --check client.js
node scripts/build.mjs --dry-run
node scripts/build.mjs                    # 2.13.0～2.18.0 未跑：dist 仍是 2.12.0 的 71 文件/26.89 MB 产物
$env:SMOKE_LIVE='1'; npm test             # 本轮未跑；需 NUAA_GATEWAY_KEY 在启动环境
```

- 2026-12-26 DSH 0.4.0-alpha.1（2.18.0）：`npm run build:client` → `client.js` 237,196 bytes / 4318 行；`node --check client.js` 通过；`npm test` → 149 passed / 0 failed；DSH 0.4 semver 范围检查（接受 0.3.0-rc.2/rc.4 与 0.4.0-alpha.1，拒绝 0.4.0-alpha.0 与 0.5.0-alpha.1）；5 工具 schema 与 `cordis.patch.yml` 通过 DSH 0.4 校验；运行中 `list_bundles` 无 `incompatible-version`、`set_bundle` applied、`include:nuaa-gateway` active（total 269）、5 个 `nuaa_*` 工具与 3 个 Client slot active。
- 2026-12-14 真实请求：`GET /v1/models` 200、19 个模型；本地 `publicNuaaPricing()` 的 19 项 base tiers 与 schedule 逐字段比对无差异。
- 同一日上一轮已实测 19 个模型各一条 high-thinking tiny chat 均 200/reasoning_tokens>0；这只是接口接受，不是档位强弱证据。
- `npm test` 覆盖的 2.14.0 新增项（13 条）：Client 用量 helper；时区/时段/跨 UTC 日界；NNLS 四分量/未观测列 `null`/共线欠定/噪声 inconsistent；按日期+时段分桶与跨时段排除；meter 基线/配对/混合模型丢弃/周期重置/零增量重试丢弃；`monitorUsageStream` 透传且只记最后 usage；JSON 文件往返/损坏忽略/新 meter 载入；127.0.0.1 端到端 usage chunk → meter → `/api/nuaa-gateway/usage`。`client.mjs` hooks 桩渲染扩展用量图（3 根柱）/时段表/倍率/欠定提示/刷新。
- `npm test` 覆盖的 2.16.0～2.16.3 新增项（12 条：`catalog.mjs` 11 条 + `client.mjs` 1 条）：嵌套 model_info 解析；假 `/v1/models` 传输/401/483/坏 JSON/无 Key；目录合并/缺失/再次拉取；动态目录 read/save 新模型与自定义模型保留；锁 JSON 校验/往返/写失败；默认锁路径、DSH settings 名称回填与优先级、未配置默认跨实例/`false` 仅内存；/models/fetch、/models/locks、/models 响应带锁与 `modelLockStorePath` 跨实例；Client 合并/应用/锁定/钳制 helper；Client fetch/locks HTTP helper；hooks 桩渲染覆盖拉取模型、拉取模型设置、锁定、钳制、恢复默认跳过锁定与保存 payload。
- `npm test` 覆盖的 2.17.0 新增项（`price-schedules.mjs` 12 条 + `client.mjs` 1 条 + 路由注册）：规则校验/规范化/重叠/24:00/空规则；有效规则与签名；调度簿覆盖/恢复与非法不覆盖；文件默认路径/往返/损坏/写失败/不含 Key；`/schedules` GET/POST/400；`priceScheduleStorePath` 跨实例与 `false`；自定义规则推断分桶；meter 旧规则观测跳过与恢复；Client 草稿/钟表 helper/HTTP；计价页独立编辑页（七星期、钟表、校验、保存、恢复默认 `null`、刷新用量、Escape 层级）。

## 4. 未验证边界（下一轮不要当已验证）

1. **真实浏览器/Dsh Desktop**：没有手测三标签视觉、激活下划线、价格表 sticky、试算器输入、设置网格窄屏布局、点击/Escape/Tab 焦点、IME、关闭返回焦点、多标签页刷新。hooks 桩不是 DOM 测试。
2. **真实 DSH settings 服务**：没在运行中的 profile 点过保存，没有验证写入 `providers.nuaa.models` + `providers.nuaa.reasoning` 后 DSH 目录/模型选单/默认档位立即刷新或重启后持久化；DSH schema/source 已核对。
3. **计价**：只验证了基准价快照与实时 pricing_profile 的字段一致和纯公式；未验证实际 `/v1/me` 扣费是否与本地估算一致（尤其是动态 discounts、缓存命中/写入、高峰时段），不要把本地估算说成账单。
4. **2.14.0 推断价**：没有用真实 Key 在真实扣费下验证推断；验证的是合成观测的数学解、127.0.0.1 假 `/v1/me` 配对、时区/时段、欠定/噪声状态与 UI hooks 渲染。真实环境可能受共享 Key、失败请求计费、6 位小数舍入、跨时段批次、周期重置与动态折扣影响；UI 已显式警告，不要写成已验证实扣。
5. **2.14.0 本地持久化**：`usageStorePath` 文件往返/损坏忽略用临时目录单测，但没有在真实 DSH profile 上验证长时间运行、文件权限/并发写与重启载入。
6. **每模型思考档位**：DSH 无 per-model 字段，没做；设置页只提供 provider 级默认。其它模型的 7 档/off 行为、逐模型真实上下文硬顶仍未测；4 个 1.02M 例外按目录标称和用户要求。
7. **2.13.0 的探测耗时只由离线用例覆盖**：`raceTimeout`、TIMEOUT 不重试、瞬时错误重试一次、DNS 超时不挂起、DNS 与探测并发（阈值断言）都是策略/上限测试；**没有在真实黑洞、慢 DNS、慢 EasyConnect 上量过墙钟秒数**，也没有真实浏览器观感验收。
8. **2.16.0～2.16.3 网关拉取/设置锁/名称更新/持久化**：用 127.0.0.1 假 `/v1/models`、临时目录锁文件、fixtures 与 hooks 桩渲染验证；已用本机已存 Key 对真实 `GET /v1/models` 做只读拉取（200，19 个模型，嵌套 `model_info` 解析成功；未打印 Key；本次无新增模型）。没有在真实 DSH profile 验证默认锁文件路径重启持久化或 settings 名称回填、没有在真实浏览器点过拉取/锁按钮、没有在真实 DSH 验证新模型写入后模型选单/目录刷新。目录快照仅当前运行期；重启后已保存的新模型仍在 DSH settings，但需再点「拉取模型」重新发现并自动勾选。
9. 旧有未验证项仍在：`SMOKE_LIVE=1` 整包未跑、旧 DSH 0.2.x、真实 Windows EasyConnect 成功/手动取消、真实 DNS 故障等。
10. **2.17.0 高峰时段编辑页**：用临时目录/假观测/fixtures 与 hooks 桩渲染验证规则校验、路由、持久化、旧规则跳过与 UI 触发；**没有在真实浏览器/Dsh Desktop 验证钟表弹层视觉、键盘/焦点、IME、窄屏与多标签页**，也没有在真实 profile 验证 `priceScheduleStorePath` 重启持久化或真实扣费下按自定义时段推断。hooks 桩不是 DOM 测试。
11. **2.17.1/2.17.2 maxTokens 硬顶与启动修复**：硬顶用真实会话报错、直连网关小请求、离线 fixtures/hooks 验证；2.17.2 用真实 DSH 0.3.0-rc.4 宿主 + profile 副本验证延迟修复（约 2s ready、约 1s 后 `1023999 → 393216`），**没有在真实 Electron 窗口或真实用户 profile 上验证**，也没有在真实浏览器手测设置提示。`maxTokens=393216` 只在 `deepseek-flash` 的部分路由上被验证可接受；其它模型的全部路由硬顶仍未逐一验证。
12. **2.18.0 DSH 0.4.0-alpha.1 兼容性**：已做升级指南/源码核对、5 工具 schema 与 `cordis.patch.yml` 的 DSH 0.4 校验、运行中 DSH 0.4.0-alpha.1 的 bundle 激活/插件行/工具/Client slot 实机验证；**未做真实浏览器视觉/焦点/IME/多标签页手测，未发真实模型请求/未跑 `SMOKE_LIVE=1`，未在运行中 settings 页保存，未重跑 0.3.0-rc.2/rc.4 宿主，未重建 `../dist`，不支持 0.4.0-alpha.0**。

## 5. 建议下一轮接手

0. **2.18.0 后续：真实浏览器/真实 profile 手测 DSH 0.4.0-alpha.1**：本轮已确认运行 DSH 0.4.0-alpha.1 中 `include:nuaa-gateway` 为 `active`、5 个 `nuaa_*` 工具与 3 个 Client slot 注册；下一步在真实浏览器右键状态灯检查三标签弹窗、设置页新提示、计价时段编辑页、拉取模型/设置/锁保存与多标签页/焦点/IME，并在 0.3.0-rc.2/rc.4 宿主（若仍需支持）复测；记录截图与结果到 WORKLOG。

1. 在真实浏览器/真实 DSH 验证 2.17.0 高峰时段编辑页：打开「模型计价」→ 点击时段入口 → 检查周一至周日、每天多个起止时段、24 小时钟面弹层、倍率/复制/行内校验与窄屏；保存后确认入口显示自定义、`GET /api/nuaa-gateway/usage` 的旧规则观测不参与推断且 `skippedStaleSchedules` 提示正确；恢复默认提交 `schedule:null` 后旧基准观测重新可用；检查 profile 下 `nuaa-gateway-price-schedules.json` 重启载入与 `priceScheduleStorePath:false` 仅内存。记录截图与结果到 WORKLOG。

2. 在真实浏览器/真实 DSH 验证 2.16.3：重启后打开右键状态灯 → 模型选择页，确认已保存到 DSH settings 的名称立即显示；点一次「拉取模型」后确认 profile 目录出现 `nuaa-gateway-model-locks.json` 且含 `names`；再重启一次确认全部拉取名称仍显示、锁/名称不回落硬编码；并验证 `modelLockStorePath: false` 仅内存。记录截图与结果到 WORKLOG。

3. 在真实浏览器验证 2.15.0 的可编辑价格表：从推断表记录时段价格、编辑/新增/删除行、保存、重新打开仍在（含配置 `priceStorePath` 后的重启持久化），并检查 `GET/POST /prices` 的非法请求 400 与文件内容不含 Key。

4. 在真实 DSH 中重载/重启解析后的 2.16.0 bundle，右键状态灯：切三页、看新用量图/时段表/刷新、改一个模型上下文、改 provider 默认档位、保存、重新打开确认持久化，再检查 DSH 模型选单/目录是否更新；记录截图与结果到 WORKLOG。**注意 profile 的链接已在本机上一轮指回当前目录，但不要假设其它机器如此。**
5. 在真实 profile 上测 STALE（两个标签页先后保存 409 重载）、只读、读取失败、保存失败等 UI。
6. 若要验证 2.14.0 推断价：在真实网关/真实 `/v1/me` 下制造不同缓存命中比例、不同高峰/平时时段的小请求，对照推断 `prices` 与 `/v1/models` base×schedule，再把真实结果补到 WORKLOG；不要把合成/假服务结果当实扣验证。
7. 若要继续计价：先实测 discounts 当前倍率/高峰/cache/失败计费，再决定是否把动态倍率加入快照；不要把当前静态快照说成实扣。
8. 若 DSH 后续支持 per-model reasoning default，先读它新版 source/README 再扩展；当前不要伪造字段。
9. 有 Key 环境运行 `$env:SMOKE_LIVE='1'; npm test`；更新文档时遵循 AGENTS.md 的 invariants 与“未验证不写成已验证”。

## 6. 关键「不要做」

- **不要在 `plugin.apply()` 内等待 settings 写入**：`settings.mutate → configEditor.edit → hmr.runExclusive` 会与启动期 HMR 配置刷新的 `loader.await()`（等 `apply` 返回）死锁，宿主永不 `ready`、桌面端无窗口；启动修复必须走 `scheduleNuaaModelMaxTokenRepair` 延迟执行（AGENTS 不变量 20）。
- 不要手改 `client.js`；改 `src/client/*.cjs` 后 `npm run build:client`，测试会验字节一致。
- 不要把默认补丁的 4 个 1.02M 例外/默认模型 272144 / maxTokens 131072 改掉；运行时「模型设置」覆盖是 profile settings，不应改回补丁。
- 不要伪造 per-model default reasoning、不要加 `none/ultra` 键、不要 monkeypatch DSH 的 `ctx.llm`/`modelController`；不要用空选择、丢自定义字段/custom model 或整份替换 providers。
- 不要把本地价格估算写成实际账单；必须保留“不含动态折扣、以 /v1/me 为准”的边界。
- 不要把共享 Key 的其它消费、失败请求、混合模型批次或零增量写成单价观测/账单；推断必须带非负约束、按时段分桶并在秩不足时返回 `underdetermined`；默认不落盘，只有显式 `usageStorePath` 才写不含 prompt/响应/Key 的本地 JSON。
- 不要把未手测的浏览器/真实 settings 说成通过；不要把真实 Key 写进仓库/日志。
- 不要把网关标称 `context_window`/`max_tokens` 写成实际硬顶；拉取设置必须保留 `maxTokens < contextWindow` 约束与默认模型 272144 的提示。
- 不要把设置锁写进 DSH 模型条目（schema 无该字段）；锁只存 Host 可选 JSON/内存，且只阻止自动替换、不禁止手动编辑。
- 不要把高峰时段规则说成改变网关实际计价；它只影响本机推断分桶与记录说明。不得把旧规则观测按新规则重算（用 `scheduleKey` 隔离并计数），不得把自定义规则写进 `pricing.js` 基准快照或伪造为网关折扣；`24:00` 只可作结束、不支持跨午夜；规则文件不含 prompt/响应/Key。
- 不要把 `engines.dsh` 缩回只匹配 0.3.x；当前用 `^0.3.0-rc.2 || ^0.4.0-alpha.1` 同时保留 0.3.x 与 0.4.0-alpha.1+。不要因 pi-ai 目录变化改动本插件自定义 19 模型表/容量/7 档思考配置。

## 7. 文件导航

- 协作约定：`AGENTS.md`
- 历史与分析：`docs/WORKLOG.md`、`docs/NUAA-API-FINDINGS.md`、`docs/CODE-REVIEW.md`
- 结构与 DSH 契约：`docs/ARCHITECTURE.md`（§3.4 模型设置/HTTP、§3.5 本地计价、§3.6 本地用量/单价推断、§3.8 网关目录拉取与设置锁、§3.9 自定义高峰时段、§8.4 三标签 ModelDialog 与时段编辑页、§11 契约、§12 不变量）
- Host：`src/host/models.js`、`src/host/gateway-catalog.js`、`src/host/model-locks.js`、`src/host/pricing.js`、`src/host/price-inference.js`、`src/host/price-schedules.js`、`src/host/usage.js`、`src/host/routes.js`、`src/host/testing.js`
- Client：`src/client/model-picker.cjs`、`model-settings.cjs`、`model-pricing.cjs`、`model-usage.cjs`、`model-schedule.cjs`、`model-clock.cjs`、`model-preferences.cjs`、`model-styles.cjs`、`campus-chip.cjs`、`plugin.cjs`
- 测试：`test/cases/models.mjs`、`catalog.mjs`、`usage.mjs`、`client.mjs`、`config.mjs`、`host-surface.mjs`、`build.mjs`、`live.mjs`
