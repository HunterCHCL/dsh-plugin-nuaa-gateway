# AGENTS.md — NUAA 网关插件的协作约定

本仓库是 `@local/dsh-nuaa-gateway` 的 DSH bundle（当前 2.18.1，目标 DSH `^0.3.0-rc.2 || ^0.4.0-alpha.1`，同时覆盖 0.3.x 与 0.4.0-alpha.1+ 含 0.4.0-rc.1）。**开始任何工作前先读本文件，再读 `docs/HANDOFF.md` 和 `docs/WORKLOG.md`。**

## 先读哪些文档

1. `docs/HANDOFF.md` — 当前状态、未验证边界、下一轮该从哪里继续；
2. `docs/WORKLOG.md` — 按时间追加的历史（尤其最后一次改动和验证结果）；
3. `docs/ARCHITECTURE.md` — 模块边界、状态机、DSH 接口契约；
4. `docs/CODE-REVIEW.md` — F-01～F-15 的问题、修复位置、回归测试；
5. `docs/NUAA-API-FINDINGS.md` — NUAA API 实测结论（模型目录、价格、用量计费、思考档位、模型指纹），实现相关功能前先看；
6. 改动使用说明时再看 `README.md` / `DEPLOY.md` / `docs/API-KEY-GUIDE.md` / `docs/MULTIMODAL-NOTICE.md`。

## 常用命令

```powershell
npm test                         # = node test/smoke.mjs；默认离线
npm run build:client             # src/client/*.cjs -> client.js（必须执行）
node scripts/build.mjs --dry-run # 查看构建计划，不写盘
node scripts/build.mjs           # 重新生成 client.js，构建 ../dist + zip
$env:SMOKE_LIVE='1'; npm test    # 额外请求真实 /v1/me 与 /v1/models（需要 NUAA_GATEWAY_KEY；不要打印 Key）
```

当前没有 `js-yaml` / npm 依赖；测试用 `test/support/yaml.mjs` 的小型 YAML 子集解析器解析 `cordis.patch.yml`。不要重新引入“找不到依赖就跳过 YAML 断言”的做法。

## 目录与职责（改代码前定位）

| 路径 | 说明 |
|---|---|
| `index.js` | Host 入口，只 `export { apply, inject }` 和 `__testing`；不要在这里写逻辑 |
| `src/host/plugin.js` | 组装 `llm/stream`、路由、工具 |
| `src/host/fallback.js` | `attemptOnce` / `withFallback` 状态机（含取消、自愈透传、回退投影调用） |
| `src/host/projection.js` | 跨 provider 历史清洗；纯函数 |
| `src/host/failures.js` | `isRetryable` / `isCampusBlock` / `isSelfHealingFailure` / `explainFailure` |
| `src/host/ask.js` + `state.js` + `abort.js` | pending ask Map、sticky、缓存、可取消等待 |
| `src/host/probes.js` / `campus.js` / `quota.js` / `process.js` | DNS/HTTPS、EasyConnect、额度、健康探测 |
| `src/host/models.js` | 19 个 NUAA 模型的规范目录、容量/推理配置、动态目录读写、settings-backed 可见性/逐模型上限/provider 默认思考档位读写与校验 |
| `src/host/gateway-catalog.js` | 显式 `GET /v1/models` 拉取、嵌套 `model_info` 解析、内置+网关新增模型运行期目录、缺失标记与 limits |
| `src/host/model-locks.js` | 逐模型设置锁校验、整表替换与可选 JSON 文件存储 |
| `src/host/pricing.js` | 19 模型 2026-12-14 本地基准价快照与 `estimateNuaaCost` 纯函数（CNY / 百万 tokens） |
| `src/host/price-inference.js` | 时区/时段判定、带非负约束的最小二乘分量单价求解、按日期+时段分桶 |
| `src/host/price-book.js` | 本地记录的各时段价格表校验、整表替换、可选 JSON 文件存储 |
| `src/host/price-schedules.js` | 逐模型计价高峰时段规则校验/签名/覆盖与默认 profile JSON 持久化（`priceScheduleStorePath`） |
| `src/host/usage.js` | 捕获 DSH usage chunk、与 `/v1/me` budget_spent 增量配对、可选 JSON 存储、`monitorUsageStream` |
| `src/host/routes.js` / `src/host/tools/*.js` | 八条 owner-only Fetch 路由（ask/campus/models/models fetch+models locks/usage/prices/schedules）、九个工具（gateway/campus/web 分文件；web 工具走 `/v1/tools/*`）；`src/host/gateway-http.js` 是额度/目录/开放工具共用的有界 HTTP JSON 传输与密钥脱敏 |
| `src/host/testing.js` | `__testing` 聚合导出（保持旧导出名以免测试/工具破坏） |
| `src/client/*.cjs` | Client 源码（CommonJS，供 bundler 使用）；三标签模型菜单与计价页高峰时段编辑页外壳在 `model-picker.cjs`，纯视图拆分到 `tab-models.cjs` / `tab-pricing.cjs` / `tab-settings.cjs` / `schedule-editor.cjs` / `error-labels.cjs`，辅助模块为 `model-settings.cjs`、`model-pricing.cjs`、`model-usage.cjs`、`model-price-book.cjs`、`model-schedule.cjs`、`model-clock.cjs`、`model-preferences.cjs`、`model-styles.cjs`；入口是右键 `campus-chip.cjs` 的校园状态灯；`client.js` 是生成物，**不要手改** |
| `scripts/build-client.mjs` | 零依赖 Client 打包器；`renderClientBundle(root)` 也被测试使用 |
| `test/cases/*.mjs` | 按功能拆分的测试；入口 `test/smoke.mjs`；夹具 `test/fixtures/host.mjs` |
| `cordis.patch.yml` / `package.json` | 路由/模型/插件清单；改版本时同步 `CHANGELOG.md` |

## 必须保持的不变量

1. **上下文容量与 19 模型目录**：`src/host/models.js` 的 `NUAA_MODELS` 与 `cordis.patch.yml` 的 `providers.nuaa.models` 必须逐项一致（当前 19 个，`test/cases/config.mjs` 逐个比对）。除下面 4 个例外外，每项 `contextWindow = min(目录 context_window, GATEWAY_TOTAL_LIMIT)`、`maxTokens = min(目录 max_tokens, GATEWAY_OUTPUT_TOKEN_CAP)`；`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 的 `contextWindow = 1024000`（目录标称，2026-12-14 用户要求；尚未逐模型实测网关实际合计上限），这 4 个的 `maxTokens` 仍为 131072。默认模型是 `deepseek-flash`（`constants.js` 的 `PRIMARY_MODEL` / `FALLBACK_MODEL` 与 `cordis.patch.yml` 的 `agent-default-model` 保持一致），其默认 `contextWindow = 1024000`、`maxTokens = 131072`；`deepseek-v4.1-flash` 仍保留为可选目录模型，为 `contextWindow: 272144`、`maxTokens: 131072`。`deepseek-v4.1-flash` 的 272144 是已实测的保守值，不要改回 1,000,000。改上限/目录时同时改 `constants.js`（`GATEWAY_LARGE_CONTEXT_LIMIT`）、`models.js`（`NUAA_LARGE_CONTEXT_MODEL_IDS`）、`cordis.patch.yml`、`test/cases/config.mjs` 和文档。上面是安装默认值；用户经「模型设置」写入 profile settings 的逐模型 `contextWindow` / `maxTokens` 可在目录标称上限内覆盖它，测试 `config.mjs` 仍比对默认目录；`maxTokens` 还必须受 `GATEWAY_MAX_COMPLETION_TOKENS`（393216，2026-12-25 用户报错的网关实际硬顶）约束，`NUAA_MODEL_LIMITS` 与网关目录 limits 已收紧。插件启动后由 `scheduleNuaaModelMaxTokenRepair`（延迟定时器）调用 `repairNuaaModelMaxTokens` 自动钳制已保存的超限 `maxTokens`（保留其它字段、带 revision）；`llm/stream` 另有 `__nuaaClamped` 运行时兜底；不要删除，也不得改成在 `plugin.apply()` 内等待写入（见不变量 20）。显式「拉取模型」新增的网关模型只存在运行期 overlay，不修改 `NUAA_MODELS` / `cordis.patch.yml` 默认目录；保存时通过 `settings.mutate` 写入 profile settings。拉取后内置模型的显示名使用网关 `display_name`（重名追加 id），保存时覆盖这些模型的 `name`；未识别自定义模型与其它字段保留。
2. **DSH 自愈失败透传**：`IMAGE_OFFLOAD_REQUIRED` 和 `CONTEXT_WINDOW_EXCEEDED` 必须原样 `yield` finish error（同一 `failure` 对象），不得进入重试/询问/回退。其它 adapter/DSH 自愈 code 出现时先查 DSH 源码再决定是否加入 `SELF_HEALING_CODES`。
3. **零输出边界**：`attemptOnce` 只有在未发出 `text-delta` / `reasoning-delta` / `tool-call-delta` / `block-end` 时才返回 failure；已输出后的异常必须 rethrow，不能拼接第二段回答。
4. **并发 ask**：`state.pendingAsks` 必须是按 id 的 Map；每个 ask 有 3s 未领取计时器。GET 领取所有 pending 条目，但**只有队首**启动 60s 计时，队首 settle 时 `promote()` 下一个——不要退回“所有 ask 同时开始 60s”。页面 GET 返回 `{ asks, ask }`；POST 按 id 精确结算，不匹配返回 409。
5. **凭证**：`cordis.patch.yml` 不放明文 `sk-…`。模型调用走 `llm-pi-ai.apiKeyEnv`；额度查询优先级为 `config.apiKey → ctx.credentials.resolve(apiKeyEnv) → process.env[apiKeyEnv]`；`config.apiKey` 只影响额度查询。
6. **EasyConnect 安全**：`nuaa_campus_connect` 只接受 `timeoutMs`；路径来自插件行配置 `easyConnectPath` 或默认值。任何 spawn 必须经 `startEasyConnect`（挂 `error` 监听、等 `spawn`/`error` 事件），不要新增裸 `spawn(...).unref()`。
7. **取消**：长等待/轮询/DNS 必须观察 `options.signal` 或 `exec.signal`（`abortableDelay` / `abortable`）；`nuaa_gateway_health`、`nuaa_campus_status`、`nuaa_campus_diag`、`nuaa_campus_connect` 的 execute 都要接 `exec` 并向下传 signal；取消后不得继续发起回退或继续轮询。
8. **页面静音**：`sessionStorage` 键必须按 `sessionId` 隔离（`muteKey`）；静默分支发 `fallback-sticky` 以同步 Host 的 per-session sticky。
9. **Client 生成**：改 `src/client/*.cjs` 后运行 `npm run build:client`；`test/cases/client.mjs` 会断言 `client.js` 与 `renderClientBundle()` 字节一致。构建脚本 `build.mjs` 也会在真正构建前重新生成。
10. **测试**：所有 `check(...)` 必须 `await`；默认测试不能访问外网（只能 127.0.0.1 或注入假 DNS/流）；测试失败必须使退出码非零。新增/修复行为要加回归测试。
11. **版本/文档**：改行为后同步更新 `CHANGELOG.md`、`docs/ARCHITECTURE.md`（若结构/契约变了）、`docs/CODE-REVIEW.md`（问题状态）与 `docs/WORKLOG.md`（追加，不覆盖历史）。交接状态变化写 `docs/HANDOFF.md`。
12. **模型可见性**：默认 19 个全部暴露；模型选择器只由 `conversation.input.left` 的校园/额度状态灯右键打开（左键保持原行为：非校内时拉起 EasyConnect，其它状态刷新）；**不要**再往 `conversation.input.model.options` 或输入栏加模型入口。保存只通过 `ctx.settings.mutate` 写 `llm-pi-ai` 的 `providers.nuaa.models`（带 revision；stale 返回 409），**不要 monkeypatch DSH 的 `ctx.llm`/`modelController`**。至少保留一个模型；未知/重复 id 拒绝（显式拉取到当前运行期目录的新模型除外）；保留用户自定义模型和已有条目字段。取消勾选会让该模型从 DSH `models/catalog` 消失，使用它的会话需要切换。新模型目录快照不落盘；重启后需再次「拉取模型」重新发现。
13. **思考档位与默认值**：19 个 NUAA 模型均有 `reasoningEfforts` 七档（`off/minimal/low/medium/high/xhigh/max`，DSH 0.3.0-rc.2 与 0.4.0-alpha.1 的 schema 允许的集合）；`off` 的值保持 `null`，由 `compat.thinkingFormat: deepseek` 发 `thinking.type=disabled`，其它档发 `enabled` + `reasoning_effort`。provider 默认 `reasoning` 初始 `high`，可在「模型设置」页改成七档之一（DSH 只支持 provider 级默认，所有 NUAA 模型共用；显式会话选择覆盖它）。**不要**添加 DSH 不认识的 `none`/`ultra` 键，也不要伪造 per-model default effort 或 monkeypatch DSH。
14. **模型三标签菜单 UI**：`client.js` 仍为生成物；三个 slot 注册（overlay 两个、input.left 一个）。弹窗三页共享状态和保存：模型选择（沿用原筛选/勾选/全选/清空与 revision/STALE；新增「拉取模型」显式合并网关目录，新模型默认不勾选、已有选择/草稿保留）、模型计价（本地用量图表/按日期+时段推断价 + 可编辑的「已记录的价格」表 + 只读基准快照；进入该页读取 `/api/nuaa-gateway/usage`，可刷新；价格表读写走 `/api/nuaa-gateway/prices`）、模型设置（provider 默认思考档位 + 逐模型 `contextWindow`/`maxTokens`，上限来自目录标称，输出必须小于上下文；新增「拉取模型设置」填入网关标称值，未锁定草稿覆盖并提示，`max_tokens >= context_window` 钳制为 `context_window - 1`；每个模型可加设置锁，锁只阻止自动替换/恢复默认、不禁止手动编辑）。弹窗用 `--dsw-*` 主题变量；Escape/Tab/焦点恢复必须有；保存成功发 `nuaa-gateway:models-changed`（目前没有按钮订阅计数，事件保留给外部刷新）；退出/卸载清理监听器和焦点。POST 一次原子写 `models` 与可选 `reasoning`；保存只走 `ctx.settings.mutate` 带 revision。真实 DSH/browser 未手测时不要写成已验证。
15. **本地计价边界**：`src/host/pricing.js` 是 2026-12-14 的基准价快照（CNY / 每 1M tokens），不包含 `/v1/models` 的动态 `discounts` 或实际账单；界面必须保持「估算，以 /v1/me 为准」的措辞。更新价格时同时更新 Host 快照、Client helper 测试、ARCHITECTURE/CHANGELOG/HANDOFF 与快照日期；不要把短样本或 HTTP 200 写成扣费已验证。
16. **本地价格表边界**：`price-book.js` 只保存模型 id、时段名称/说明、四项单价、备注与更新时间（不保存 prompt/响应/Key）；`POST /api/nuaa-gateway/prices` 校验整表后原子替换（已知 NUAA 模型、非空时段、非负数字单价、至少一项单价、唯一记录 ID、最多 500 条）；默认仅内存，只有插件行配置 `priceStorePath` 才写本地 JSON。价格表是用户记录（可由推断表一键记录或手工编辑不同时段的不同价格），不是账单/实扣证据；界面与文档必须写明「以 /v1/me 实扣为准」。
17. **本地用量/推断边界**：`usage.js` 只记录 NUAA provider 流（含 `__nuaaRetry`）的 `usage` StreamChunk，不要把官方回退或 `__nuaaProbe` 记进来；`inputTokens` 是未缓存输入、`cacheReadTokens/cacheWriteTokens` 另计、`outputTokens` 已含 reasoning，不再加 reasoning。观测只保存时间/模型/token 数/额度增量，不保存 prompt/响应/Key；默认仅内存，只有插件行配置 `usageStorePath` 才写本地 JSON。推断必须按模型、按本地日期与 schedule 时段分桶，带非负约束；秩不足返回 `underdetermined` + `needed`（不要输出伪唯一解），混合模型/周期重置/零增量批次丢弃并计数。界面与文档必须写明「推断价不是账单；短期有效；以 /v1/me 实扣为准」，真实扣费验证前不要把推断写成已验证。
18. **网关目录拉取与设置锁边界**：`gateway-catalog.js` 只由显式「拉取模型/拉取模型设置」触发，不在请求时自动同步；读取 `GET /v1/models` 的嵌套 `model_info`，不打印/返回 Key，响应体与超时受限。新增模型只进入当前运行期 overlay，不修改内置 `NUAA_MODELS` / `cordis.patch.yml`；只有当前 catalog 中的新 id 才能保存。显式拉取后内置模型的显示名使用网关 `display_name`（重名追加 id），保存时覆盖这些模型的 `name`；网关未返回的模型保持原名。网关标称 `context_window`/`max_tokens` 不等于实际硬顶；拉取设置填入标称值时必须保留 `maxTokens < contextWindow` 约束与硬顶提示，并把 `maxTokens` 钳制到模型 `limits.maxTokensMax`（含 `GATEWAY_MAX_COMPLETION_TOKENS` 393216）。设置锁只阻止自动/批量替换，不禁止手动编辑；锁与拉取到的模型名称（`names` 映射）存 Host 并默认写入 `<DSH_PROFILE_DIR>/nuaa-gateway-model-locks.json`（`modelLockStorePath` 可覆盖路径，`false` 关闭持久化；无 `DSH_PROFILE_DIR` 时回退 `~/.dsh/nuaa-gateway-model-locks.json`；不含 prompt/响应/Key），启动时读取名称；读取 `/models` 时还可从 DSH settings 已保存的 `providers.nuaa.models[].name` 回填，但不得覆盖锁文件或本次网关名称；不得伪造 DSH 模型 schema 字段。
19. **计价高峰时段规则边界**：`price-schedules.js` 的逐模型自定义规则只影响本机用量推断分桶与记录时段说明，**不改变网关实际计价**，界面/文档必须保留「以 `/v1/me` 实扣为准」。用户规则为 `{factor > 1, slots:[{days,start,end}]}`（每天不重叠、开始 `00:00–23:59`、结束可 `24:00`、不支持跨午夜、空 slots 合法、单模型 ≤64 槽）；非法/未知模型写入不得覆盖旧规则。规则默认持久化到 `<DSH_PROFILE_DIR>/nuaa-gateway-price-schedules.json`（无环境变量回退 `~/.dsh/...`；插件行 `priceScheduleStorePath` 覆盖，`false` 仅内存），只保存规则与时间戳，不含 prompt/响应/请求头/Key；损坏文件/非法单条忽略，写失败保留内存并报告 `lastStoreError`。观测以生效规则的稳定签名 `scheduleKey` 隔离：规则变化后旧规则观测（含缺签名的旧文件按基准规则）不参与新规则推断并计入 `skippedStaleSchedules`；跨规则/跨时段批次计入 `skippedMixedPeriods`；恢复默认规则后旧基准观测重新可用，**不得**把旧观测按新规则重算成账单。UI 必须提供周一至周日选择、每天多个起止时段与钟表形式时间选择、保存后刷新用量；不得把推断价或自定义规则结果写成实际扣费。
20. **启动期禁止配置写入（HMR 死锁）**：`plugin.apply()` 必须保持同步，**严禁在 `apply` 内 `await`（或同步调用后等待）`settings.mutate/update/replace`、`configEditor.edit` 或任何会触发 `hmr.runExclusive` 的操作**。DSH 启动时 HMR 配置刷新操作持有排他队列并等待 `loader.await()`，而 `loader.await()` 等待各插件 `apply` 返回，`apply` 再 `await` 配置写入即死锁，宿主永不发送 `ready`，桌面端表现为后台有进程、无窗口。`repairNuaaModelMaxTokens` 只能经 `scheduleNuaaModelMaxTokenRepair` 延迟到 `apply` 返回之后执行（`ctx.effect` 注册清理、定时器 `unref`）；其它持久化写入只能来自用户触发的路由或已运行时的操作。

## 工作流程（多轮协作）

1. `timeline_pull` / 确认当前任务树；先读 `docs/HANDOFF.md`、`docs/WORKLOG.md`。
2. 修改前在 `docs/WORKLOG.md` 追加一条“开始/计划”记录（或在本轮结束的条目里写清），列出要动的文件与验证方式。
3. 小步改：Host 模块 （`src/host/*`）→ 需要时 `src/client/*` → `npm run build:client` → 在 `test/cases/*` 加回归 → `npm test`。
4. 完成后：`CHANGELOG`（版本号）、`docs/ARCHITECTURE`（若接口/流程变）、`docs/CODE-REVIEW`（F 编号状态）、`docs/HANDOFF`（当前状态/剩余工作）、`docs/WORKLOG`（做了什么、验了什么、没验什么）。`package.json` 的版本与其他文档保持一致。
5. 不把未验证的事情写成已验证：真实网关/`/v1/me` 需 `SMOKE_LIVE=1` + 有 Key；浏览器 UI 无截图就不声称视觉通过。
6. 修改共享文件时注意并发：本仓库中 `client.js` 是生成物，不能与源码并发手动改；其他人/agent 同时改 `src/client` 时最后统一运行 `build:client` 与测试。

## 已知未验证 / 常见坑

- `engines.dsh: ^0.3.0-rc.2 || ^0.4.0-alpha.1`：同时覆盖 0.3.x 与 0.4.0-alpha.1+（含 0.4.0-rc.1）。2.17.2 在 DSH **0.3.0-rc.4** 宿主验证启动修复；2.18.0 在 **0.4.0-alpha.1** 宿主验证 linked bundle 不再被 `incompatible-version` 拒绝（插件行 `active`、5 个 `nuaa_*` 工具与 3 个 Client slot 已注册）；2.18.1 在 **0.4.0-rc.1** 核对接口契约与插件热重载 9 个工具，接口契约亦在 **0.3.0-rc.2** 核对；旧版 0.2.x 未验证。
- 没有 API Key 时不要运行 `SMOKE_LIVE=1`；不要把 Key 写进任何仓库文件或日志。
- 2026-12-14 真实 `/v1/models` 有 19 个模型；新模型出现/下线时按 `src/host/models.js` → `cordis.patch.yml` → `test/cases/config.mjs` → 文档 → `build:client`/构建 的顺序同步。`SMOKE_LIVE=1` 会验证内置 19 个 id 都在目录，但不会自动探测发现新模型。
- 只有 `deepseek-v4.1-flash` 实测过完整合计上下文/关闭思考；4 个 1.02M 模型（`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash`）按用户要求使用目录标称 1024000，尚未逐模型实测网关实际合计上限；其它模型用同一 272144 上限保守封顶，尚未逐模型验证容量上限、全部档位和 off。19 个模型各发过一条 `reasoning_effort=high` 的极小 chat（均 200），但 HTTP 200 不等于档位强弱或稳定。
- 默认压缩阈值计算依赖 `dsh-compaction-basic` 默认 `headroomTokens=65536` / `thresholdRatio=0.8`；若 profile 自定义 `modelPolicies`，以实际配置为准。
- DSH `agent-loop` 的请求通常没有 `options.system`（system 是首条 system-role 消息）；回退通知通过 `options.system` 传给 DeepSeek 官方 adapter 的 `serialize` 合并，这依赖 DSH 当前 adapter 行为（已在 0.3.0-rc.2 核对；0.4.0-alpha.1 的 `dsh-llm-deepseek/src/serialize.ts:151` 仍合并 `options.system`）。
- `nuaa_gateway_health` 的探测只尝试一次，不走本插件重试/回退（这是有意行为）。
- Client UI 文案仍为硬编码中文；三标签模型菜单与计价页高峰时段编辑页的真实浏览器视觉、钟表弹层、焦点恢复、IME、多标签页同步尚未手测。现有无 DOM 的 React hooks 桩渲染测试覆盖加载、切页、校验、保存、拉取模型/设置与设置锁及编辑页触发逻辑，但不等于浏览器验收；FallbackGate 队列也没有组件级 React 测试。2.16.0～2.16.3 的网关拉取、动态新模型、名称更新与 `modelLockStorePath` 名称/锁持久化（含 2.16.3 默认路径与 DSH settings 回填）只有离线 127.0.0.1/临时目录/fixtures 测试，真实网关与真实 profile 未手测；2.17.0 的时段规则/持久化/编辑页同样只有离线测试，真实 profile 重启与真实浏览未手测。
- **不要在 `apply` 里写设置**：2026-12-26 曾因 2.17.1 在 `apply` 末尾 `await repairNuaaModelMaxTokens`（触发 `settings.mutate`）导致 DSH 桌面端启动永久挂起无窗口（HMR `runExclusive` 等 `loader.await()` 等 `apply` 形成死锁）。启动修复已改为 `scheduleNuaaModelMaxTokenRepair` 延迟 1s 执行；改插件启动路径前先读不变量 20，并用真实宿主进程或 `test/cases/models.mjs` 的同步 apply/静态守卫保护。
- DSH SettingsForms 的模型写入只在离线 fixture 和 DSH schema 校验中覆盖；没有在运行中的 DSH 设置页/真实 profile 上点过保存。真实服务里 `settings.mutate` 写 `providers.nuaa.models` 与可选 `providers.nuaa.reasoning` 后用 `settings.describe()` 回读；若以后 DSH API 改名先按 `docs/ARCHITECTURE.md` 第 11 节核对。
- 模型计价页的基准快照是 2026-12-14 的静态快照（不含动态 discounts）；19 项 base tiers 已和实时 `/v1/models` 对照一致。2.14.0 的本地用量推断只用合成观测与 127.0.0.1 假 `/v1/me` 配对验证，没有用真实 Key 在真实扣费下验证（尤其高峰、缓存、共享 Key、失败计费与 6 位小数舍入）。`SMOKE_LIVE=1` 整包仍未跑；真实浏览器也仍未手测。2.15.0 的本地价格表与 2.17.0 的自定义时段规则/编辑页只有离线 Host/Client/文件往返测试与 hooks 桩渲染，真实浏览器编辑交互、钟表弹层与 `priceStorePath`/`priceScheduleStorePath` 持久化未手测。
