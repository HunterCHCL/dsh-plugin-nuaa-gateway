# HANDOFF — 当前状态与交接

> 最后更新：2026-12-16。本文件只讲当前可接力的状态；历史见 [WORKLOG.md](./WORKLOG.md)，协作约束见 [AGENTS.md](../AGENTS.md)。

## 1. 快照

| 项 | 值 |
|---|---|
| 插件版本 | `2.15.0`（`package.json`） |
| 目标 DSH | `^0.3.0-rc.2`（本机 0.3.0-rc.2） |
| 本轮完成 | 2.15.0：模型计价页删除本地费用试算，新增可编辑的「已记录的价格」表（`price-book.js`、`model-price-book.cjs`、`GET/POST /api/nuaa-gateway/prices`、可选 `priceStorePath`）；推断表每行可一键记录时段单价，支持新增/删除/编辑模型与不同时段不同价格；基准价快照改为只读参考。保留 2.14.0 用量监测/推断、2.13.0 探测收紧与三标签弹窗 |
| 离线测试 | **118 passed / 0 failed**（`npm test`；默认不访问外网，仅 127.0.0.1 假 `/v1/me` 临时服务） |
| Client bundle | 已由 `src/client/*.cjs` 生成（2592 行 / 144,325 bytes）；`test/cases/client.mjs` 校验字节一致，hooks 桩渲染覆盖新用量图/时段表/欠定提示/刷新、试算区删除、价格表记录/编辑/保存/新增/删除 |
| 真实价格 | 2026-12-14 再次对照实时 `GET /v1/models`（200，19 模型）：本地快照的 19 项 base tiers（输入/输出/缓存读取/缓存写入）与 schedule 全一致。**2.14.0 的推断价没有用真实 Key 在真实扣费下验证**，只验证了合成观测与 127.0.0.1 假 `/v1/me` 配对；2.15.0 的价格表是用户记录（推断/手填），不是账单 |
| 真实 DSH settings | **未在运行中的 DSH 上点过保存**：用同形状 fake `SettingsForms` 单测 + 读取 DSH 0.3.0-rc.2 源码（含 `mutate` 多 op 顺序执行）；`reasoning` 路径在 volatile 的 `providers` 字段之下 |
| 浏览器 UI | **未做真实浏览器视觉/焦点/IME/多标签页手测**；现在有无 DOM 的 hooks 桩渲染测试（含价格表交互），但它不等于真实浏览器；新价格表输入/删除/保存的视觉与窄屏滚动未验收 |
| 构建产物 | **dist 仍是 2.12.0 的产物**（`../dist/dsh-plugin-nuaa-gateway` 71 个文件、约 26.89 MB；zip 约 26.24 MB）。**2.13.0、2.14.0 与 2.15.0 都没有重新构建/打包**：`../dist` 在会话 workspace 之外，需要另行批准后运行 `node scripts/build.mjs` |

## 2. 2.15.0 本地记录价格表（可直接接力）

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
npm run build:client                     # 生成 client.js（2592 行，约 144,325 bytes）
npm test                                  # 118 passed / 0 failed，exit 0（默认离线）
node --check client.js
node scripts/build.mjs --dry-run
node scripts/build.mjs                    # 2.15.0 未跑：dist 仍是 2.12.0 的 71 文件/26.89 MB 产物
$env:SMOKE_LIVE='1'; npm test             # 本轮未跑；需 NUAA_GATEWAY_KEY 在启动环境
```

- 2026-12-14 真实请求：`GET /v1/models` 200、19 个模型；本地 `publicNuaaPricing()` 的 19 项 base tiers 与 schedule 逐字段比对无差异。
- 同一日上一轮已实测 19 个模型各一条 high-thinking tiny chat 均 200/reasoning_tokens>0；这只是接口接受，不是档位强弱证据。
- `npm test` 覆盖的 2.14.0 新增项（13 条）：Client 用量 helper；时区/时段/跨 UTC 日界；NNLS 四分量/未观测列 `null`/共线欠定/噪声 inconsistent；按日期+时段分桶与跨时段排除；meter 基线/配对/混合模型丢弃/周期重置/零增量重试丢弃；`monitorUsageStream` 透传且只记最后 usage；JSON 文件往返/损坏忽略/新 meter 载入；127.0.0.1 端到端 usage chunk → meter → `/api/nuaa-gateway/usage`。`client.mjs` hooks 桩渲染扩展用量图（3 根柱）/时段表/倍率/欠定提示/刷新。

## 4. 未验证边界（下一轮不要当已验证）

1. **真实浏览器/Dsh Desktop**：没有手测三标签视觉、激活下划线、价格表 sticky、试算器输入、设置网格窄屏布局、点击/Escape/Tab 焦点、IME、关闭返回焦点、多标签页刷新。hooks 桩不是 DOM 测试。
2. **真实 DSH settings 服务**：没在运行中的 profile 点过保存，没有验证写入 `providers.nuaa.models` + `providers.nuaa.reasoning` 后 DSH 目录/模型选单/默认档位立即刷新或重启后持久化；DSH schema/source 已核对。
3. **计价**：只验证了基准价快照与实时 pricing_profile 的字段一致和纯公式；未验证实际 `/v1/me` 扣费是否与本地估算一致（尤其是动态 discounts、缓存命中/写入、高峰时段），不要把本地估算说成账单。
4. **2.14.0 推断价**：没有用真实 Key 在真实扣费下验证推断；验证的是合成观测的数学解、127.0.0.1 假 `/v1/me` 配对、时区/时段、欠定/噪声状态与 UI hooks 渲染。真实环境可能受共享 Key、失败请求计费、6 位小数舍入、跨时段批次、周期重置与动态折扣影响；UI 已显式警告，不要写成已验证实扣。
5. **2.14.0 本地持久化**：`usageStorePath` 文件往返/损坏忽略用临时目录单测，但没有在真实 DSH profile 上验证长时间运行、文件权限/并发写与重启载入。
6. **每模型思考档位**：DSH 无 per-model 字段，没做；设置页只提供 provider 级默认。其它模型的 7 档/off 行为、逐模型真实上下文硬顶仍未测；4 个 1.02M 例外按目录标称和用户要求。
7. **2.13.0 的探测耗时只由离线用例覆盖**：`raceTimeout`、TIMEOUT 不重试、瞬时错误重试一次、DNS 超时不挂起、DNS 与探测并发（阈值断言）都是策略/上限测试；**没有在真实黑洞、慢 DNS、慢 EasyConnect 上量过墙钟秒数**，也没有真实浏览器观感验收。
8. 旧有未验证项仍在：`SMOKE_LIVE=1` 整包未跑、旧 DSH 0.2.x、真实 Windows EasyConnect 成功/手动取消、真实 DNS 故障等。

## 5. 建议下一轮接手

0. 在真实浏览器验证 2.15.0 的可编辑价格表：从推断表记录时段价格、编辑/新增/删除行、保存、重新打开仍在（含配置 `priceStorePath` 后的重启持久化），并检查 `GET/POST /prices` 的非法请求 400 与文件内容不含 Key。

1. 在真实 DSH 中重载/重启解析后的 2.14.0 bundle，右键状态灯：切三页、看新用量图/时段表/刷新、改一个模型上下文、改 provider 默认档位、保存、重新打开确认持久化，再检查 DSH 模型选单/目录是否更新；记录截图与结果到 WORKLOG。**注意 profile 的链接已在本机上一轮指回当前目录，但不要假设其它机器如此。**
2. 在真实 profile 上测 STALE（两个标签页先后保存 409 重载）、只读、读取失败、保存失败等 UI。
3. 若要验证 2.14.0 推断价：在真实网关/真实 `/v1/me` 下制造不同缓存命中比例、不同高峰/平时时段的小请求，对照推断 `prices` 与 `/v1/models` base×schedule，再把真实结果补到 WORKLOG；不要把合成/假服务结果当实扣验证。
4. 若要继续计价：先实测 discounts 当前倍率/高峰/cache/失败计费，再决定是否把动态倍率加入快照；不要把当前静态快照说成实扣。
5. 若 DSH 后续支持 per-model reasoning default，先读它新版 source/README 再扩展；当前不要伪造字段。
6. 有 Key 环境运行 `$env:SMOKE_LIVE='1'; npm test`；更新文档时遵循 AGENTS.md 的 invariants 与“未验证不写成已验证”。

## 6. 关键「不要做」

- 不要手改 `client.js`；改 `src/client/*.cjs` 后 `npm run build:client`，测试会验字节一致。
- 不要把默认补丁的 4 个 1.02M 例外/默认模型 272144 / maxTokens 131072 改掉；运行时「模型设置」覆盖是 profile settings，不应改回补丁。
- 不要伪造 per-model default reasoning、不要加 `none/ultra` 键、不要 monkeypatch DSH 的 `ctx.llm`/`modelController`；不要用空选择、丢自定义字段/custom model 或整份替换 providers。
- 不要把本地价格估算写成实际账单；必须保留“不含动态折扣、以 /v1/me 为准”的边界。
- 不要把共享 Key 的其它消费、失败请求、混合模型批次或零增量写成单价观测/账单；推断必须带非负约束、按时段分桶并在秩不足时返回 `underdetermined`；默认不落盘，只有显式 `usageStorePath` 才写不含 prompt/响应/Key 的本地 JSON。
- 不要把未手测的浏览器/真实 settings 说成通过；不要把真实 Key 写进仓库/日志。

## 7. 文件导航

- 协作约定：`AGENTS.md`
- 历史与分析：`docs/WORKLOG.md`、`docs/NUAA-API-FINDINGS.md`、`docs/CODE-REVIEW.md`
- 结构与 DSH 契约：`docs/ARCHITECTURE.md`（§3.4 模型设置/HTTP、§3.5 本地计价、§3.6 本地用量/单价推断、§8.4 三标签 ModelDialog、§11 契约、§12 不变量）
- Host：`src/host/models.js`、`src/host/pricing.js`、`src/host/price-inference.js`、`src/host/usage.js`、`src/host/routes.js`、`src/host/testing.js`
- Client：`src/client/model-picker.cjs`、`model-settings.cjs`、`model-pricing.cjs`、`model-usage.cjs`、`model-preferences.cjs`、`model-styles.cjs`、`campus-chip.cjs`、`plugin.cjs`
- 测试：`test/cases/models.mjs`、`usage.mjs`、`client.mjs`、`config.mjs`、`host-surface.mjs`、`build.mjs`、`live.mjs`
