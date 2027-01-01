# NUAA 网关插件 · 架构与技术细节

- 对象：`@local/dsh-nuaa-gateway` v2.18.0
- 对照环境：本机 DSH Desktop Runtime **0.4.0-alpha.1**（2.18.0 兼容性核对与 linked bundle 实机加载验证；0.3.0-rc.4 上的 2.17.2 启动修复验证保留）；接口契约按 **0.4.0-alpha.1** 安装包核对并保留 **0.3.0-rc.2** 兼容范围（安装包 `D:/CODING/DeepSeek Harness/resources/app.asar/dsh`）
- 更新日期：2026-12-26
- 相关文档：[CODE-REVIEW.md](./CODE-REVIEW.md)（F-01～F-15 修复记录）、[HANDOFF.md](./HANDOFF.md)（当前状态/下一步）、[WORKLOG.md](./WORKLOG.md)、[AGENTS.md](../AGENTS.md)

> 验证边界：本文基于完整静态阅读 + DSH 0.3.0-rc.2 与 0.4.0-alpha.1 安装包源码对照 + 离线测试（`npm test`，149 项）与本地 127.0.0.1 额度/网关目录测试。2.16.0～2.16.3 的网关拉取、动态新模型、名称更新与设置锁用 127.0.0.1 假 `/v1/models`、临时目录锁文件、fixtures 与 hooks 桩渲染验证；另用本机已存 Key 对真实 `/v1/models` 做了一次只读拉取（200，19 个模型，嵌套 `model_info` 解析成功，未打印 Key；本次无新增模型），**没有在运行中的 DSH/浏览器里点过拉取/锁保存**。2.17.1 的 `393216` 硬顶与超限钳制用离线 fixtures、直连网关小请求与用户真实会话报错定位验证；2.17.2 将启动修复改为 `apply` 返回后的延迟定时器（修复了 `apply` 内 `await settings.mutate` 与 DSH HMR 启动锁死锁导致桌面端无窗口的问题），并用真实 DSH 0.3.0-rc.4 宿主进程 + profile 副本验证：约 2s 内 `ready`，约 1s 后延迟修复把副本配置中的 `1023999` 钳为 `393216`；**未在真实 Electron 窗口/真实用户 profile 上点击验证**。2026-12-14 用真实 Key 拉过 `/v1/models`（19 个）并对每个模型发过一条高思考等级的小请求（19/19 HTTP 200、均有 reasoning_tokens）；本地价格快照的 19 项 base tiers 已再次和实时 `pricing_profile` 逐字段比对一致。2.14.0 的本地用量观测/单价推断只用合成观测与 127.0.0.1 假 `/v1/me` 验证，**没有用真实 Key 观察真实扣费下的推断结果**。2.15.0 新增的本地价格表、2.17.0 新增的自定义高峰时段规则与编辑页只用离线 Host/Client/路由/临时文件往返与 hooks 桩渲染验证，**没有在真实浏览器或真实 DSH profile 上验证编辑交互、钟表弹层视觉/焦点与 `priceScheduleStorePath` 持久化**。`client.mjs` 有无 DOM 的 React hooks 桩渲染测试；**没有**在真实浏览器里做视觉/焦点验收、没有在真实 DSH 设置服务上执行模型设置保存、没有跑完整 `/v1/me` live 测试。2.18.0 按 0.4.0-alpha.1 升级指南与源码逐项核对兼容性，5 个工具 schema 与 `cordis.patch.yml` 通过 DSH 0.4 对应 schema/校验；在运行中的 DSH 0.4.0-alpha.1 上 `include:nuaa-gateway` 为 `active`，5 个 `nuaa_*` 工具与 3 个 Client slot（`nuaa-fallback-ask`/`nuaa-model-picker`/`nuaa-campus`）已注册，**未做真实浏览器视觉/交互手测**。详见 HANDOFF。

## 1. 一句话概括

这是一个 DSH **bundle**：

1. `cordis.patch.yml` 声明 `nuaa` provider 的 **19 个模型**（带 7 档思考等级）、`aliyun` provider、新会话默认模型；`src/host/models.js` 持有同一份规范目录和按 DSH settings 保存的模型暴露开关、逐模型容量设置与 provider 默认思考档位；`src/host/pricing.js` 持有本地基准价快照；
2. `index.js` 是 9 行的 Host 入口，真正的 Host 逻辑拆在 `src/host/*`：在 `llm/stream` 上做零输出重试 + 询问式回退，并捕获每次 NUAA 请求的 `usage` chunk 与 `/v1/me` 额度增量做本地价格推断（可按模型覆盖高峰时段规则）；注册 5 个诊断工具与 **8 条** owner-only 的本地 HTTP 路由（ask / campus / models / models fetch+models locks / usage / prices / schedules）；
3. Client 源码拆在 `src/client/*.cjs`，由 `scripts/build-client.mjs` 打包成单个 `client.js`（DSH 的 Client 入口）：回退弹窗 + 输入框校园状态灯（**右键**打开含模型选择 / 模型计价 / 模型设置的三标签弹窗）；模型选择页可显式拉取网关模型，模型设置页可拉取标称设置与逐模型加锁。

```text
DSH Agent Loop
   └─ ctx.llm.stream(options)
        └─ llm/stream waterfall
             ├─ [src/host/plugin.js → fallback.js]  只拦 provider === 'nuaa'
             │      ├─ 尝试 1: next()（可能是 preparedCall）并包一层 monitorUsageStream
             │      ├─ 重试: ctx.llm.stream({...options, __nuaaRetry:true})
             │      ├─ 483 特殊重试（confirmOffCampus 判校内可达时）
             │      ├─ 自愈 code 原样上抛 (IMAGE_OFFLOAD_REQUIRED / CONTEXT_WINDOW_EXCEEDED)
             │      ├─ GET/POST /api/nuaa-gateway/ask ←→ client.js FallbackGate（asks 队列）
             │      └─ 回退: ctx.llm.stream(fallbackOptions) → deepseek-official/deepseek-flash（不记入 NUAA 用量）
             └─ pi-ai adapter → https://token.nuaa.edu.cn/v1

Host 其它挂载点（src/host/routes.js、tools/index.js、models.js）
   ├─ /api/nuaa-gateway/ask、/api/nuaa-gateway/campus、/api/nuaa-gateway/models、/api/nuaa-gateway/models/fetch、/api/nuaa-gateway/models/locks、/api/nuaa-gateway/usage、/api/nuaa-gateway/prices、/api/nuaa-gateway/schedules
   ├─ nuaa_gateway_health / nuaa_gateway_route / nuaa_campus_status /
   │  nuaa_campus_diag / nuaa_campus_connect
   ├─ models.js ⇄ DSH settings：读/写 llm-pi-ai 的 providers.nuaa.models 与可选的 providers.nuaa.reasoning
   ├─ gateway-catalog.js ⇄ GET /v1/models：显式拉取、嵌套 model_info 解析、内置+新增运行期目录
   ├─ model-locks.js → 逐模型设置锁（可选 JSON 文件）
   ├─ pricing.js → 本地 CNY 基准价快照（由 GET /models 一并返回）
   ├─ usage.js + price-inference.js → 本地观测、/v1/me 配对与按模型/时段 NNLS 单价推断
   ├─ price-schedules.js → 逐模型高峰时段覆盖/签名/存储（默认 profile JSON）
   └─ price-book.js → 用户记录/编辑的各时段单价表（可选 JSON 文件）

DSH Web Client（client.js ← src/client/*.cjs 的生成物）
   ├─ shell.overlay → FallbackGate（每 1.5s 轮询，队列）
   ├─ shell.overlay → ModelPickerMount（三标签 NUAA 模型弹窗）
   └─ conversation.input.left → CampusChip（每 30s 轮询 / 点击启动 EasyConnect / 右键打开 ModelPicker）
```

## 2. 文件结构（按功能拆分）

| 路径 | 行数 | 职责 |
|---|---:|---|
| `index.js` | 8 | Host 入口，只 re-export `apply`/`inject`/`__testing` |
| `src/host/constants.js` | 71 | 网关、模型、重试/询问/缓存常量、`SELF_HEALING_CODES`、`GATEWAY_TOTAL_LIMIT`、`GATEWAY_OUTPUT_TOKEN_CAP`、目录拉取超时/响应体上限 |
| `src/host/state.js` | 48 | 模块级状态：`pendingAsks` Map、`stickyFallback` Map、缓存、`lastFallback`、`resetState` |
| `src/host/failures.js` | 67 | `failureDetail`、`isCampusBlock`、`isRetryable`、`isSelfHealingFailure`、`explainFailure` |
| `src/host/abort.js` | 78 | `abortedChunk`、`abortableDelay`、`isAborted` |
| `src/host/projection.js` | 127 | `fallbackOptionsFor`、tool 结果修补、`textOnlyMessages`、切换通知 |
| `src/host/ask.js` | 102 | `requestFallbackDecision`（Map 条目 + 3s/60s 计时）、`pendingAskViews`、`settleAsk` |
| `src/host/probes.js` | 228 | `resolvePaths`、`diagnosticAdvice`、`probeEndpoint`、`campusState`、`confirmOffCampus` |
| `src/host/process.js` | 70 | `clientRunning`、`startEasyConnect`（安全 spawn） |
| `src/host/quota.js` | 217 | Key 解析、`gatewayAccountUrl`、`fetchGatewayAccount`、`formatResetClock`、`quotaView`、`quotaStatus` |
| `src/host/campus.js` | 77 | `easyConnectPath`、`campusHint`、`campusStatus`、`launchCampusClient` |
| `src/host/health.js` | 97 | `routingFacts`、`probeGateway` |
| `src/host/models.js` | 405 | 19 个 NUAA 模型的规范目录/配置、动态目录合并读写、DSH settings 读写、逐模型上限与 provider 默认档位校验、revision/STALE 处理、`NUAA_MODELS`/`nuaaModelConfig` |
| `src/host/gateway-catalog.js` | 333 | 显式 `/v1/models` 拉取、嵌套 `model_info` 解析、内置+新增运行期目录、持久化名称注入、缺失标记、默认容量与 limits |
| `src/host/model-locks.js` | 172 | 逐模型设置锁校验、整表替换、持久化模型名称（names）与可选 JSON 文件存储 |
| `src/host/pricing.js` | 100 | 2026-12-14 本地基准价快照、`publicNuaaPricing`、`nuaaPricingFor`、`estimateNuaaCost` |
| `src/host/fallback.js` | 234 | `attemptOnce`、`withFallback` 状态机 |
| `src/host/tools/gateway-tools.js` | 177 | `nuaa_gateway_health`、`nuaa_gateway_route` 的定义 |
| `src/host/tools/campus-tools.js` | 285 | `nuaa_campus_status/diag/connect` 的定义 |
| `src/host/tools/index.js` | 9 | 工具注册汇总 |
| `src/host/price-inference.js` | 439 | 时区/时段判定（支持显式覆盖规则）、带非负约束的四分量单价求解、按日期+时段分桶推断 |
| `src/host/price-schedules.js` | 337 | 逐模型高峰时段规则校验/规范化/签名、覆盖调度簿与可选 JSON 持久化 |
| `src/host/price-book.js` | 249 | 本机记录的各时段价格表：整表校验/原子替换、可选 JSON 文件存储 |
| `src/host/usage.js` | 600 | 捕获 usage chunk、累计 token、配对 `/v1/me` budget_spent 增量、记录规则签名与跳过旧规则观测、可选 JSON 文件存储、报告 |
| `src/host/routes.js` | 207 | 八条 `connection.fetch` 路由（ask/campus/models/models fetch+models locks/usage/prices/schedules） |
| `src/host/plugin.js` | 72 | `llm/stream` 钩子（含用量监测包装）+ 价格表/时段规则/目录/设置锁装配 + 路由 + 工具 |
| `src/host/testing.js` | 179 | `__testing` 聚合导出（保持旧名字，附模型目录/settings/pricing/usage/目录/锁/时段测试缝） |
| `src/client/constants.cjs` | 31 | ASK/CAMPUS/MODELS/MODELS_FETCH/MODEL_LOCKS/USAGE/PRICE_BOOK/PRICE_SCHEDULES 路径、轮询间隔、`MUTE_KEY_PREFIX`、模型选择器事件名 |
| `src/client/utils.cjs` | 67 | `muteKey`/`mutedUntil`/`muteFor`（按会话）、颜色/标签辅助 |
| `src/client/fallback-gate.cjs` | 192 | 多 ask 队列的 FallbackGate 组件 + CSS |
| `src/client/campus-chip.cjs` | 162 | CampusChip 组件（点击刷新/拉起 EasyConnect，右键打开三标签模型菜单） |
| `src/client/model-settings.cjs` | 218 | 模型分组/筛选/toggle 纯函数、HTTP 配置保存、网关拉取/锁读写、打开/关闭事件、返回焦点记录 |
| `src/client/model-pricing.cjs` | 32 | 价格数字格式化、模型时段标签、默认价格模型常量 |
| `src/client/model-usage.cjs` | 183 | 本地用量 helper：有效价、格式化、状态文案、SVG 柱高归一化、读 usage 路由 |
| `src/client/model-price-book.cjs` | 248 | 已记录价格表草稿/校验、记录推断价、读写 prices 路由与错误文案 |
| `src/client/model-schedule.cjs` | 377 | 高峰时段草稿/校验/摘要/等价判断与 schedules 路由 helper |
| `src/client/model-clock.cjs` | 239 | 24 小时钟表选择器纯 helper 与无 hooks 渲染函数 |
| `src/client/model-preferences.cjs` | 245 | 模型设置草稿、范围/交叉校验、恢复默认、目录合并/标称设置应用/锁集合 helper |
| `src/client/model-styles.cjs` | 220 | 用 DSH `--dsw-*` 令牌的弹窗 CSS（标签、推断图/表、可编辑价格表、设置网格、时段编辑页/钟表弹层、拉取提示/标记/锁按钮） |
| `src/client/model-picker.cjs` | 1973 | 三标签模型弹窗（选择/计价/设置 + 计价页的高峰时段独立编辑页，含拉取模型/拉取模型设置、逐模型设置锁、本地用量图表、时段推断表与可编辑记录价格表）、shell.overlay 挂载 |
| `src/client/plugin.cjs` | 34 | `buildClientPlugin`：三个 slot 注册 |
| `client.js` | 4318 | 由 `scripts/build-client.mjs` 生成的客户端 bundle（2.18.0 重新生成，237,196 bytes）；**不要手改** |
| `scripts/build-client.mjs` | — | 零依赖 Client 打包器；导出 `renderClientBundle(root)` |
| `scripts/build.mjs` | — | 构建前生成 client.js，复制 `files` 到 `../dist/<artifact.dir>`，打 zip |
| `cordis.patch.yml` | — | nuaa（19 模型 + 7 档推理）/aliyun provider、默认模型、插件行 |
| `test/smoke.mjs + test/cases/*.mjs` | — | 按功能拆分的离线测试；夹具 `test/fixtures/host.mjs`；`test/support.mjs`、`yaml.mjs` |
| `AGENTS.md、docs/HANDOFF.md、docs/WORKLOG.md` | — | 多轮/会话交接文档 |
| `docs/CODE-REVIEW.md、docs/ARCHITECTURE.md` | — | 审查修复记录、本文 |
| `locale/*.json、icon.svg、vendor/、install.ps1 等` | — | 见原有说明；locale 已同步五个工具与模型选择器 |

## 3. Bundle 补丁：路由和模型能力

### 3.1 `llm-pi-ai` provider

`cordis.patch.yml` 为 `nuaa` 设置：

| 字段 | 值 |
|---|---|
| `api` / `baseURL` | `openai-completions` / `https://token.nuaa.edu.cn/v1` |
| `apiKeyEnv` | `NUAA_GATEWAY_KEY`（DSH `credential-ref`，不是明文） |
| `compat.thinkingFormat` | `deepseek`（`off` 发 `thinking.type=disabled`；其它档位发 `thinking.type=enabled` + `reasoning_effort`） |
| `compat.maxTokensField` | `max_completion_tokens`（网关不认 `max_tokens`） |
| `reasoning` | 初始 **`high`**（provider 默认推理等级，可在三标签「模型设置」中改为七档之一；每会话显式选择会覆盖它） |
| `models` | **19 项**：DeepSeek 5（含两个 `deepseek/` 前缀别名）、GLM 4、Kimi 3、MiniMax 2、MiMo 2、混元 1、StepFun 2；`id`/`name` 唯一，`deepseek-v4.1-flash` 排第一并保留为可选模型；新会话默认模型为 `deepseek-flash` |
| 每项容量 | 4 个 1.02M 例外（见下）`contextWindow = 1024000`；其它模型 `contextWindow = min(目录 context_window, 272144)`；`maxTokens = min(目录 max_tokens, 131072)` |
| 每项模态 | `input: [text]` 或 `[text, image]`；DSH 0.3.0-rc.2 与 0.4.0-alpha.1 的 `llm-pi-ai` 只接受 text/image，音频/视频/文件模态不写入 |
| 每项推理 | `reasoningEfforts: { off: null, minimal: minimal, low: low, medium: medium, high: high, xhigh: xhigh, max: max }` |

**为什么用 272144 / 131072 封顶**：`deepseek-v4.1-flash` 实测网关把「输入 tokens + max_tokens」合并限制在 **272144**。DSH 0.3.x 的 `dsh-compaction-basic` 用 `W=contextWindow`、`O=请求预留输出（默认 131072）`、`B=headroomTokens（默认 65536）` 计算 `threshold = floor(min(0.8W, W-O-B))`。默认模型写 1,000,000 会得到 800,000 的压缩阈值，而输入约超过 141072 就会被网关拒绝；写 272144 得到 75,536，会在拒绝前主动压缩。

**1.02M 例外（2026-12-14 用户要求）**：`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 的 `contextWindow` 改为目录标称的 `1024000`（`NUAA_LARGE_CONTEXT_MODEL_IDS` + `GATEWAY_LARGE_CONTEXT_LIMIT`）。这四个模型的实际网关合计硬顶尚未逐模型实测；`maxTokens` 仍按 `GATEWAY_OUTPUT_TOKEN_CAP` 封顶（131072），没有跟随 contextWindow 放宽。

**其它模型**：`contextWindow` 不能突破目录标称值，例如 `kimi-k2.7-code-highspeed` 的上下文为 256000；`maxTokens` 同样不突破标称值（如 `step-5-preview` 为 64000）。除上述 4 个例外外，其它模型的网关合计上限尚未逐模型测量，因此仍用同一 272144 上限保守封顶。`test/cases/config.mjs` 断言 `cordis.patch.yml` 与 `src/host/models.js` 的 19 项完全一致，并断言 4 个例外为 1024000、默认模型仍为 272144；相关常量来自 `constants.js` 的 `GATEWAY_TOTAL_LIMIT` / `GATEWAY_LARGE_CONTEXT_LIMIT` / `GATEWAY_OUTPUT_TOKEN_CAP`，改它们必须同步 `cordis.patch.yml`、`src/host/models.js`、测试和文档。

**maxTokens 硬顶与自动修复（2026-12-25）**：网关某些工具请求/路由只接受 `max_completion_tokens` 在 `[1, 393216]`；实测 `nuaa/deepseek-flash` 在 profile 中保存 `maxTokens: 1023999` 时会出现 `INVALID_REQUEST 400 ... Range of max_completion_tokens should be [1, 393216]`。`constants.js` 新增 `GATEWAY_MAX_COMPLETION_TOKENS = 393216`：`NUAA_MODEL_LIMITS`、网关目录 overlay 的 `limits`、后端校验、Client 校验与「拉取模型设置」都取标称值和该硬顶的较小值；插件启动时通过 `repairNuaaModelMaxTokens` 用 `settings.mutate` 把 profile 中已保存的超限 `maxTokens` 钳制到 `min(393216, contextWindow - 1)`（保留其它字段，带 revision，冲突/只读不写）。`llm/stream` 监听器还以前置方式对仍未修复的超限 `maxTokens` 做一次运行时副本钳制（递归进入 waterfall 带 `__nuaaClamped` 标记，不修改 DSH 冻结的原始请求）。默认目录的 `maxTokens` 仍为 131072，不因硬顶放宽。

**思考档位到网关的映射**：DSH 0.3.0-rc.2 与 0.4.0-alpha.1 的 `THINKING_LEVELS` 只有 `off/minimal/low/medium/high/xhigh/max`。pi-ai 的 `thinkingFormat: deepseek` 在 `off` 时发送 `thinking.type=disabled`；选择其它档位时发送 `thinking.type=enabled` + `reasoning_effort=<该档位 wire 值>`。网关接受 `none`/`ultra`，但 DSH 没有对应键，未暴露；`none` 的关闭语义由 `off` 的 disabled 代替。HTTP 200 只能证明接口接受字段，不能证明各档位的强弱/顺序。

同一个 `providers` 里还有 `aliyun`（14 个百炼模型）。与 NUAA 无直接关系，但属于本 bundle 补丁会实际注册的内容。

### 3.2 默认模型 / 插件行

- `agent-default-model`：`nuaa / deepseek-flash`（`constants.js` 的 `PRIMARY_MODEL` / `FALLBACK_MODEL` 同为 `deepseek-flash`）。profile 自己的 `cordis.patch.yml` 最后应用，若 profile 也设了默认模型会覆盖这里。
- `insert nuaa-gateway`：`config.apiKeyEnv: NUAA_GATEWAY_KEY`，注释提示可选 `easyConnectPath`（用户配置；模型工具不能传路径）。
- bundle 一旦被禁用/卸载/运行中热重载，`nuaa` 路由会消失，正在跑的会话可能报 `NO_ADAPTER`。README/DEPLOY 已提醒重启而非热重载。

### 3.3 凭证

1. **模型调用**：`llm-pi-ai` 按 provider `apiKeyEnv` 通过 DSH `credentials.resolve` 解析，再退回进程环境。
2. **插件额度查询**（`quota.js`）：`config.apiKey` → `ctx.get('credentials').resolve(apiKeyEnv)` → `process.env[apiKeyEnv]` → 空串。`config.apiKey` 只影响额度，不会给模型调用鉴权。
3. `gatewayBase` 去尾斜杠；`gatewayAccountUrl` 保留 protocol/port/path；仅允许 http/https。
4. 额度缓存 scope = Key 的 SHA-256 + `|` + baseURL；默认密钥变量 `NUAA_GATEWAY_KEY`。

### 3.4 模型可见性、逐模型设置与 HTTP

`src/host/models.js` 是模型目录与设置逻辑的唯一 Host 实现：

- `NUAA_MODELS`：19 项 `{ id, name, vendor, contextWindow, maxTokens, input, reasoningEfforts }`；`NUAA_MODEL_IDS` 另导出 canonical 顺序。`nuaaModelConfig(model)` 只产 llm-pi-ai 的 6 个字段（`id/name/contextWindow/maxTokens/input/reasoningEfforts`），测试用它逐项比对补丁。
- `NUAA_MODEL_LIMITS`：每模型 `{ contextWindowMax, maxTokensMax }`，来自目录标称值、1,024,000 总上限与 `GATEWAY_MAX_COMPLETION_TOKENS`（393216）的较小值；供 UI/后端校验，不改默认目录。`publicNuaaModels()` 给公开目录项附 `limits`。`repairNuaaModelMaxTokens(ctx)` 在 `plugin.apply` 时修复已保存的超限 `maxTokens`，`clampNuaaRequestMaxTokens(options)` 供 `llm/stream` 对未修复请求做运行时钳制。
- `readNuaaModelState(ctx, catalog?)` → `{ ok, provider, models, enabled, revision, writable, reasoning, settings, pricing }`（路由响应另带 `locks`）。无 catalog 时 `models` 为 19 项规范目录；有 catalog 时为内置 19 + 运行期网关新增模型（含 `source/gateway/gatewayMissing/limits`）。`enabled` 是当前 `providers.nuaa.models` 中出现的模型 id（目录顺序）；`settings` 对目录中每个模型给出当前有效 `{contextWindow,maxTokens}`（已接入取条目实际值，缺失/非法时退回目录默认）；`reasoning` 读取 provider 的 `reasoning`，缺省时按 pi-ai 对支持 `off` 模型的行为报告 `off`；`pricing` 是 detached 本地快照。
- `saveNuaaModelState(ctx, {enabled, reasoning?, settings?}, expectedRevision, catalog?)`：校验非空、无重复、全为内置或当前 catalog 中已发现的新 id；`reasoning` 若提供必须是七档之一；`settings` 是可选的部分映射，只可指向已接入的规范模型，字段只允许 `contextWindow/maxTokens`，须为不小于 1 的安全整数且不超模型 `limits`，同时必须满足 `maxTokens < contextWindow`。非法返回 `INVALID_SETTINGS / UNKNOWN_MODEL / MODEL_NOT_ENABLED / INVALID_CONTEXT_WINDOW / INVALID_MAX_TOKENS / CONTEXT_WINDOW_TOO_LARGE / MAX_TOKENS_TOO_LARGE / MAX_TOKENS_EXCEEDS_CONTEXT / INVALID_REASONING`。
- 保存流程：读取 settings descriptor；若 revision 不一致返回 `{ok:false,error:"STALE",...当前状态}`；`composeModels` 生成新的 models 数组；`settings.mutate(ns, ops, revision)` 一次提交 `[...path,"models"]=nextModels` 与（若提供）`[...path,"reasoning"]=reasoning` 两条 op，然后重新读状态返回 `saved`。已核对 DSH 0.3.0-rc.2 与 0.4.0-alpha.1 的 `mutate` 原生按顺序执行多个 path op、共享同一个 revision 校验。
- `saveNuaaModelSelection(ctx, enabled, expectedRevision)` 保留为 selection-only 兼容 wrapper（调用 `saveNuaaModelState({enabled})`）。只传 `enabled` 时仍只产生一条 models op。
- 位置解析：优先 `ctx.llm.listConfigurableProviders()` 找到 `provider === "nuaa"` 的 `settingsNs` / `settingsPath`（对 provider-row 条目 path 为 `[]`），再 `ctx.get("settings").describe()` 取对应 descriptor；找不到目录时回退扫描各 descriptor 的 `value.providers.nuaa`。
- `composeModels`：**已勾选的模型**优先沿用当前条目（保留 `compat/input/reasoningEfforts...` 等用户修改过的字段），缺失的规范字段由 `nuaaModelConfig` 补齐；若本次已从网关拉取（目录条目带 `gateway` 元数据），保存时用网关 `display_name`（去重后的有效名称）覆盖该模型的 `name`；若设置映射给出容量字段则覆盖该模型的 `contextWindow`/`maxTokens`；**非规范的自定义模型**（用户自己在 Models 设置里加的）原样保留；未勾选的目录模型不写入。禁用后再启用仍会恢复目录默认配置（此前对隐藏模型的手工容量调整不会保留）。网关新增模型写入的字段仍只有 DSH schema 的 `id/name/contextWindow/maxTokens/input/reasoningEfforts`。
- `settings.mutate` 冲突归一为 `STALE`，其它写失败为 `SAVE_FAILED`。若没有 `settings` 服务或找不到 nuaa，GET/POST 都返回明确错误（不伪造成功）。
- 写 settings 是 DSH 官方的 `SettingsForms` seam：它负责分层、验证、持久化与 `loader/volatile-update` 触发的 llm-pi-ai 目录刷新；本插件**不** monkeypatch `ctx.llm`/`modelController`，也不写 profile 内存。
- 默认思考档位：`llm-pi-ai` 的 model profile schema **没有** per-model reasoning 字段；provider `reasoning` 通过 adapter 的 `modelInfo.defaultEffort` 成为每模型的默认，会话显式选择的 effort 会覆盖它。因此设置页把 `reasoning` 标为 provider 级、全部 NUAA 模型共用；没有伪造不生效的 per-model 字段。DSH `settings.mutate` 的 `reasoning` 路径在 volatile 的 `providers` 字段之下，按 schema/源码核对可写。
- 取消暴露的规范模型会从 `providers.nuaa.models` 移除，因此 DSH 的 `models/catalog` 与模型选单都不再有它；已经使用该模型的会话下一次请求会报 `UNKNOWN_MODEL`，需要切回保留的模型或在选择器中重新勾选。

### 3.5 本地模型计价

- `src/host/pricing.js` 的 `publicNuaaPricing()` 返回 `{ capturedAt:"2026-12-14", currency:"CNY", unitTokens:1000000, basis:"base", note, items[19] }`；每项含 `inputPrice/outputPrice/cacheReadPrice/cacheWritePrice` 与 `schedule`（当前仅 `deepseek-v4.1-flash` 有工作日 09:00–12:00、14:00–18:00 ×2）。
- 这些是 2026-12-14 `GET /v1/models` 的 `pricing_profile.tiers` 基准价，经实时响应重新比对 19/19 无差异；**不包含** `discounts.default.current.composite_factor` 等动态倍率（2026-12-14 晚间实测多个模型的 current factor 不是 1），也不代表账户实扣。文档/UI 必须继续说明以 `/v1/me` 为准。
- Host `estimateNuaaCost(id, usage, multiplier=1)` 保留为纯估算函数；Client 原「本地费用试算」卡及 `model-pricing.cjs` 的 `estimatePrice/parsePriceDraft/parseTokenCount/parseMultiplier/formatCost` 已在 2.15.0 按用户要求删除。基线价快照仍只读展示；读/写记录价格表见 §3.7。

对应的 HTTP 路由是 `/api/nuaa-gateway/models`（GET 读状态；POST `{enabled:[...], revision, reasoning?, settings?}` 保存）。HTTP 与 settings 的用户/信任边界沿用 connection 的 owner-only exact route；Route 不把 `settings.describe()` 的其它字段或任何凭证放到响应里。

### 3.6 本地用量观测与真实单价推断

- **用量来源**：DSH `StreamChunk` 的 `{type:'usage', usage: TokenUsage}`。`TokenUsage` 的计数互斥：`inputTokens` 是未缓存输入，`cacheReadTokens` / `cacheWriteTokens` 另计，`outputTokens` 已含 `reasoningTokens`（已对照 `dsh-llm/src/types.ts` 与 pi-ai `parseChunkUsage`）。`monitorUsageStream` 只包装 NUAA provider 的流（包括 `__nuaaRetry` 重试流），在 `finish` 或流结束时把**最后一个** usage chunk 记入 meter；官方回退流不经过该包装，不会被误记为 NUAA 用量。`__nuaaProbe` 健康探测也不记录。
- **额度配对**：`src/host/usage.js` 的 meter 在插件加载与请求开始时如基线缺失/超过 30s 会异步读取 `/v1/me`；请求结束后 250ms（可重试）再读；`budget_spent` 增量与自上次读取以来按模型累计的 token 向量合并成一条观测。只有同一批次只有一个模型、没有跨日期/时段分界、增量 > 0 时才形成观测；混合模型、`/v1/me` 周期重置（`budget_reset_at` 变化或 spent 回退）、零增量（重试仍为 0）都会丢弃并计入 `monitor.dropped`，不会写成零价/错配观测。`monitor.unattributedCost` 记录没有本地待配对用量时的正增量（可能来自共享 Key 的其它客户端）。
- **观测记录**：只保存 `{model, at, firstAt, requests, input, cacheRead, cacheWrite, output, cost, mixedPeriods, scheduleKey?}`；`scheduleKey` 是记录时生效计价规则的稳定签名（旧文件缺省按基准签名处理），不保存 prompt、响应、请求头或 API Key。默认只在进程内存中保留最近 14 天、最多 2000 条；插件行可选配置 `usageStorePath` 可写入本地 JSON 文件（原子 rename、损坏/版本不符则忽略，写失败只报告 `lastStoreError`，不影响流）。
- **单价求解**（`src/host/price-inference.js`）：每条观测是一条线性方程 `cost = (input*p_in + cacheRead*p_cr + cacheWrite*p_cw + output*p_out) / 1e6`。对每个模型按 `Asia/Shanghai` 本地日期 + 有效时段规则分桶（基准为 `pricing.js` 快照：只有 `deepseek-v4.1-flash` 声明工作日 09:00–12:00、14:00–18:00 ×2，其余为「全天」；可用 §3.9 自定义覆盖；跨时段批次的 `mixedPeriods` 观测不参与求解）。`periodForSchedule`/`periodForModel`/`inferPriceBuckets({schedule})` 支持显式规则，未传入时保持基准行为；`scheduleKey` 与当前规则不一致的非混合观测计入 `skippedStaleSchedules` 并从推断与公开观测中排除，恢复基准后旧基准观测重新可用。在每个桶内：
  - 只把 token sum > 0 的分量作为活动列（所以没有缓存写入 token 时 `cacheWrite` 为 `null`，不是伪造的 0）；
  - 活动列归一化后先算秩；秩 < 活动列数 → `status:'underdetermined'`、`prices` 全 `null`、`needed = 活动列数 − 秩`，绝不给伪唯一价格；
  - 满秩时枚举活动列的所有非空子集求带非负约束的最小二乘（列归一化 + 正规方程 + 部分主元高斯消元），取残差最小的子集；`status`：`ok` / `boundary`（有分量被压到 0）/ `inconsistent`（`maxResidualCny > 3e-6`，仍返回拟合价但 UI 警告）；同时报告 `rmseCny/maxResidualCny/rank/samples/predictedCost/observedCost/warnings`。
  - 因为按「本地日期 + 时段」分桶，峰谷价差与跨天调价不会混在同一个解里；但这只是**短期**推断：价格改了要重新累计，`/v1/me` 只有 6 位小数、共享 Key、失败请求计费与动态折扣都会污染样本。UI 必须写「推断价不是账单；以 /v1/me 实扣为准」。
- **HTTP**：`GET /api/nuaa-gateway/usage` 返回 `{ok, generatedAt, currency:'CNY', unitTokens:1e6, timeZone, note, monitor, items}`；每个 item 含 `id/requests/totals/observations/buckets/skippedMixedPeriods/skippedStaleSchedules`；`skippedMixedPeriods` 含跨规则变更的待配对批次，`skippedStaleSchedules` 为旧规则下已记录的非混合观测数。`monitor` 含基线、待确认批次、最近错误、`unattributedCost`、`dropped` 计数与是否持久化。GET 本身只读、不发额度请求；配对由 meter 在请求后的异步读取完成（UI 可重新 GET 看最新报告）。路由仍是 owner-only。

### 3.7 本地记录价格表（2.15.0）

- `src/host/price-book.js`：`createPriceBook({store?, now?})` 管理内存（或可选 `store`）中的记录；`createFilePriceStore(path)` 原子写 JSON（`version=1`，损坏/版本不符忽略）；插件行可选 `priceStorePath` 开启持久化。默认仅内存，文件不保存 prompt、响应或 Key。
- 记录形状：`{id, model, slot, window, note, inputPrice, cacheReadPrice, cacheWritePrice, outputPrice, updatedAt}`。单价是 `null`（未记录）或非负有限数字；`slot` 为时段名称（如「高峰 ×2」「平时」「全天」或自定义），`window` 为可选时段说明，`note` 为可选备注。同一模型可保存多条不同时段的记录。
- 校验与保存：`POST` 校验整张表后才原子替换；`entries` 必须是数组且 ≤500 条；`id` 缺省由 Host 生成、重复拒绝；`model` 必须是 19 项 NUAA 目录 id；`slot` 非空 ≤80；`window` ≤160、`note` ≤200；至少一项单价非 null；错误码 `INVALID_ENTRIES / INVALID_ENTRY / UNKNOWN_MODEL / INVALID_SLOT / INVALID_PRICE / EMPTY_PRICES / DUPLICATE_ID`。非法请求不改变内存表；空数组清空价格表。
- HTTP：`GET /api/nuaa-gateway/prices` 返回 `{ok,currency,unitTokens,persistent,lastStoreError,updatedAt,note,entries}`；`POST {entries:[...]}` 成功 `200` 返回同一快照，非法 `400 {ok:false,error,message,index?,field?}`。仍是 owner-only exact route，沿用 DSH 的权限边界。
- Client `model-price-book.cjs`：可编辑草稿（金额为字符串）、`parsePriceInput`（留空 → `null`，非负数字）、`validatePriceDrafts`（逐行中文错误 + 解析后的 Host 形状）、`recordBucketPrice`（按 model + slot 匹配：已有则更新，否则新增；写入推断日期/样本备注与模型 schedule 说明；所有推断单价为 null 时返回不可记录）、`readPriceBook` / `writePriceBook`、错误文案映射。
- `model-picker.cjs` 计价页：本地费用试算卡已删除；推断单价表每行新增「记录价格」按钮（欠定无唯一价时禁用）；「已记录的价格」表可新增/删除记录，编辑模型、时段、时段说明、未缓存输入/缓存读取/缓存写入/输出（含思考）四项单价与备注，点「保存价格表」整表原子保存（与模型页脚的主保存按钮相互禁用）；行内校验，非法时保存禁用；显示已记录条数、持久化状态/仅内存、最后保存时间与存储错误。界面明确记录只是本机用户记录，不是账单；以 `/v1/me` 实扣为准。最下方基准价快照保留为只读参考。

### 3.8 网关目录拉取、名称更新、持久化与设置锁（2.16.0～2.16.3）

- `src/host/gateway-catalog.js`：`gatewayModelsUrl` 构造 `gatewayBase + /models`（仅 http/https）；`fetchGatewayModels` 用 `resolveGatewayKey` 取 Key、Bearer 认证、`family:4`、10s 超时与 4 MiB 响应上限，错误码 `NO_KEY / BAD_BASE_URL / TIMEOUT / HTTP <status> / BAD_JSON / BAD_RESPONSE / RESPONSE_TOO_LARGE / EMPTY_CATALOG`。`parseGatewayModels` 读取 `{data:[{id, model_info:{display_name,vendor,context_window,max_tokens,input_modalities}}]}`；容量只接受正安全整数；模态过滤为 DSH 的 `text`/`image` 并始终包含 `text`；无效/重复条目跳过。
- `createGatewayCatalog(options?)` 每个 `plugin.apply` 创建一个实例；`options.names` 是启动时从锁文件读到的持久化名称：内置模型在无本次 raw 时用该名称（`nameFromGateway=true`），不再直接用规范硬编码名；`seedNames(map)` 用于从 DSH settings 回填已保存名称，只补充锁文件中缺失的 id，不覆盖锁文件或本次网关返回的名称；`refresh` 成功后把网关新增模型追加到内置 19 之后（保留首次发现顺序），内置模型保留 vendor/默认容量/input/7 档思考，但有效 `name` 改为网关 `display_name`（重名追加 id），附加 `gateway` 元数据；保存时 `composeModels` 对 `nameFromGateway` 的模型覆盖 `name`，网关未返回的模型保持原名；新增模型默认 `contextWindow = min(标称, 272144)`、`maxTokens = min(标称, 131072, contextWindow - 1)`，`limits` 的 `maxTokensMax` 取标称值与 `GATEWAY_MAX_COMPLETION_TOKENS` 的较小值（缺失回退默认）；本次未返回的模型保留并标记 `gatewayMissing`。目录快照只在当前插件运行期保留；`readNuaaModelState`/`saveNuaaModelState` 接受可选 catalog，只有当前 catalog 中的新 id 才能保存；无 catalog 调用保持原 19 模型行为。`names()` 返回当前有效名称 map（按锁文件上限过滤），供 `/models/fetch` 成功后写入锁文件。
- `src/host/model-locks.js`：`createModelLockBook({store?})` 的 `snapshot()` 返回 `{ok,ids,names,persistent,lastStoreError,updatedAt,namesUpdatedAt,note}`；`replace(ids)` 校验字符串数组、trim、去重、单 id ≤200、最多 500 条，未知 id 允许；非法返回 `INVALID_LOCKS` 且不改变旧值；`replaceNames(map)` 校验 id→名称并写入同一个文件，`nameMap()` 供启动注入；`createFileModelLockStore(path)` 原子 rename、version=1、损坏忽略；`defaultModelLockStorePath(env, home)` 按 `DSH_PROFILE_DIR`、`~/.dsh` 顺序给出默认路径；插件行 `modelLockStorePath` 显式指定路径，`false` 关闭持久化仅内存，未配置时默认持久化。锁只阻止自动/批量替换，不禁止手动编辑；不含 prompt/响应/Key。
- `plugin.js`：先创建 `lockBook`（读取默认/指定文件里的 ids + names），再 `createGatewayCatalog({ names: lockBook.nameMap() })`；`models.js` 的 `readNuaaModelState` / `saveNuaaModelState` 读取 DSH settings 的 `providers.nuaa.models[].name` 并调用 `catalog.seedNames(...)` 回填；`routes.js` 的 `/models/fetch` 成功调用 `catalog.refresh` 后立即 `locks.replaceNames(catalog.names())`，因此刷新名称即持久化；启动时 `readNuaaModelState` 的 `models[].name` 已使用文件或 DSH settings 名称，无需再请求网关。
- 路由：`POST /api/nuaa-gateway/models/fetch` 调用 `catalog.refresh`，成功返回 `{ok:true, fetchedAt, summary, ...readNuaaModelState(ctx, catalog), locks}`；`GET/POST /api/nuaa-gateway/models/locks` 读写整表；现有 `/api/nuaa-gateway/models` 的 GET/POST 响应附加 `locks` 快照。失败不改变旧目录/设置/锁。

### 3.9 自定义高峰时段规则（2.17.0）

- **语义**：每个基准价格模型可在本地覆盖高峰时段；无覆盖时使用 `pricing.js` 的基准 `schedule`。自定义覆盖形状 `{factor, slots:[{days,start,end}]}`，`factor` 为有限数字且 `> 1`（默认 2，所有自定义时段共用）；`days` 为 1–7 的非空唯一数组；时间规范为 `HH:MM`，开始 `00:00–23:59`、结束 `00:01–24:00`（`24:00` 仅作结束），要求结束晚于开始且同一天内不重叠（相邻允许、不支持跨午夜，可拆两天）；`slots` 最多 64 个，空数组表示该模型全天无高峰。有效窗口由自定义槽展开为 `{days,start,end,factor}`，供 `periodForModel`/`inferPriceBuckets` 使用；时区固定 `Asia/Shanghai`。规则只影响本机推断分桶与记录时段说明，**不改变网关实际计费**。
- **签名与旧观测**：`scheduleSignature` 对规范化有效窗口排序序列化后做 SHA-256 截断得到 `scheduleKey`（等价规则同签名）。`usage.js` 的待配对条目和观测记录批次生效签名；规则变化后旧规则非混合观测保留在总用量与存储中，但不参与新规则推断，报告新增 `skippedStaleSchedules`，旧规则混合批次计入 `skippedMixedPeriods`；恢复基准规则后旧基准签名观测重新可用。旧版本文件缺 `scheduleKey` 的观测按基准签名处理。
- **`src/host/price-schedules.js`**：`validateScheduleOverride`、`baselineScheduleFor`、`effectiveScheduleFor`、`scheduleSignature`、`defaultPriceScheduleStorePath`、`createFilePriceScheduleStore`、`createPriceScheduleBook({store?, now?})`。调度簿 `snapshot()` 返回 `{ok,timeZone,persistent,lastStoreError,updatedAt,note,items}`，每项 `{id,baseline,custom,effective,customized,updatedAt}`；`set(model, override|null)` 校验后更新并尽力写盘，非法/未知模型不改变旧值；`effectiveFor(id)` 给 meter 返回 `{schedule,key}`。文件形状 `{version:1,updatedAt,overrides:{modelId:{factor,slots,updatedAt}}}`，原子 rename、损坏/非法单条忽略；写失败保留内存并报告 `lastStoreError`。默认路径 `<DSH_PROFILE_DIR>/nuaa-gateway-price-schedules.json`，无环境变量回退 `~/.dsh/nuaa-gateway-price-schedules.json`；插件行 `priceScheduleStorePath` 覆盖路径，`false` 关闭持久化仅内存；不含 prompt/响应/Key。
- **路由**：owner-only `GET /api/nuaa-gateway/schedules` 返回调度簿快照；`POST {model, schedule}` 中 `schedule` 为覆盖对象或 `null`（恢复默认），成功 200 返回快照并附带 `model/item`，校验失败 400 `{ok:false,error,message,field?,index?}` 且不改变旧覆盖；写盘失败仍 200 并带 `lastStoreError`。`plugin.js` 将调度簿注入 `createUsageMeter({scheduleFor})` 与 `registerRoutes`，`testing.js` 导出测试缝，`test/fixtures/host.mjs` 默认关闭该文件持久化。
- **Client**：`model-schedule.cjs` 负责按天草稿（`draftFromSchedule`）、星期选择/增删范围/复制/校验/合并跨天同时间段、与基准等价判断、摘要与 `readPriceSchedules`/`writePriceSchedule`；`model-clock.cjs` 提供 24 小时制钟表（12 小时表盘 + 上午/下午 + 分钟表盘/输入，结束可 `24:00`）的纯渲染。`model-picker.cjs` 在计价页顶部与基准价快照每行提供高峰时段入口，点击后隐藏三标签并显示独立「时段调整」页（非空时段、逐日行内错误、实时生效预览、恢复默认、保存时段、保存中禁用关闭/切页）；`Escape` 依次关闭钟表层→编辑页→弹窗，焦点返回入口，`Tab` 沿用最外层弹窗陷阱。保存后更新本地调度簿、刷新用量并提示旧规则观测不再参与；失败留在编辑页显示原因。

## 4. Host 模块与回退状态机

### 4.1 `attemptOnce`（`fallback.js`）

逐块消费一次流：

- 遇 `finish`：先通知可选 `onFinish`；若 `reason.kind === 'error'` 且此前没有 `text-delta`/`reasoning-delta`/`tool-call-delta`/`block-end` 输出 → 返回 `reason.failure`（不把这个 finish 交给调用方）；否则 `yield` 该 finish 并返回 `undefined`。
- 流抛异常：未输出过 → 返回 `{code:'TRANSPORT',message}`；已输出过 → rethrow（不拼接第二段回答）。
- 已输出后流自然结束但没有 `finish` → 合成 `{type:'finish', reason:{kind:'error', failure:{code:'TRANSPORT', message:'stream ended without finish'}}}` 并 `yield`，避免把半截成功交给上层。它是低概率协议防护，正常 adapter 总会给 terminal finish。
- 从未输出也没有 finish → `EMPTY_RESPONSE`。

### 4.2 `withFallback`（`fallback.js`）

签名：`withFallback(ctx, options, next, deps = {})`。`deps` 是测试缝（可注入 `delay`、`confirmOffCampus`、`requestFallbackDecision`）；生产由 `plugin.js` 传空对象。

1. **主路由重试**（最多 `PRIMARY_ATTEMPTS=3`）：首次 `next()`，之后 `ctx.llm.stream({...options,[RETRY]:true})`；失败后按 `[400,1200]`ms 退避。仅 `isRetryable` 为真才继续。
   - `RETRYABLE_CODES = TRANSPORT, SERVER, RATE_LIMIT, EMPTY_RESPONSE, TIMEOUT, NETWORK, UNKNOWN`；
   - 无 `code` 时按 `status`：`408/429/5xx` 或未知形状可重试，其它 4xx 不重试；
   - `isCampusBlock`（483 或中文提示）先排除。
2. **自愈透传**：`isSelfHealingFailure`（`SELF_HEALING_CODES = IMAGE_OFFLOAD_REQUIRED, CONTEXT_WINDOW_EXCEEDED`）→ `yield` `{type:'finish',reason:{kind:'error',failure}}`（同一 `failure` 对象）并返回。由 DSH 的 `compaction-image-offload` / `compaction-basic` 处理。
3. **483 特殊路径**：先 `confirmOffCampus()`（真实 DNS/HTTPS 探测，不走缓存）；判校内可达 → 按 `1500/3000/6000`ms 额外重试（最多 3 次，期间重新确认校园可达性）；判不可达 → 不再重试。重试后得到别的失败会再次检查自愈透传。
4. **取消检查**：每轮失败/退避/探测后检查 `options.signal?.aborted`；取消就 `yield abortedChunk`（`reason.kind='aborted'`，`failure.code='ABORTED'`）并结束，不询问、不回退。
5. **询问**：`detail = explainFailure(failure) + ' · 尝试 ' + attempts + ' 次'`（`attempts` 为实际主路由尝试次数，包括 483 额外重试）。`sessionKey` 来自 `options.sessionId`。sticky 未过期 → 直接 fallback；否则 `requestFallbackDecision(detail, sessionKey, options.signal)`：
   - 3s 未被页面 GET `claim` → `auto`；
   - 页面 GET 会领取所有 pending ask（停止未领取 3s 计时），但**只有队首**（最早未结算的 ask）开始 60s 计时；队首结算时 `promote()` 让下一个队首开始 60s 计时；
   - 队首 60s 未答 → `auto`；
   - POST `cancel` → `NUAA_FALLBACK_DECLINED`；
   - POST `fallback/fallback-sticky` 或 `auto` → 继续；
   - `AbortSignal` → `abort`（不继续）。
6. **回退请求**：`fallbackOptionsFor(options, detail)` 改 provider/model、清洗历史并加切换通知；`recordFallback` 记录 outcome。
7. **官方路由重试**（`FALLBACK_ATTEMPTS=2`，600ms）：`isHistoryRejection`（`INVALID_REQUEST/BAD_REQUEST` 或含 thinking/content[]/passed back）且是第 1 次 → 用 `textOnlyMessages` 重建再试（只一次）；其它可重试失败按 600ms 再试。
   - `attemptOnce` 的回调记录最后一个 finish：成功→`ok`；已输出后错误 finish→`failed`（不再误记 ok）。
   - 最终失败：`finish error FALLBACK_FAILED`，message 含两边 `explainFailure`；`recordFallback(detail,'failed')`。
- `withFallback` 不修改 `options` 本身；所有回退重试都是新 `ctx.llm.stream` 调用，会重新走完整 `llm/stream` waterfall。插件靠 `__nuaaProbe` / `__nuaaRetry` 标志避免递归。

### 4.3 历史投影（`projection.js`）

`fallbackOptionsFor`：

- `provider` → `deepseek-official`，`model` → `deepseek-flash`；
- assistant 消息只保留 `text` 与 `tool-call` 块（删除 `reasoning` 等）；没有剩余块则整条丢弃；
- `source` 变 `{kind, provider?, model?}`（保留 provider/model，**删除 replayState**；不塞回 replay 元数据）；
- 计算存活 `tool-call` id 集合，剔除 `toolCallId` 不在集合中的 `tool` 消息（防孤儿 tool result）；
- `toolHistory: undefined`（让 adapter 从清洗后的消息自行派生）；
- `system`：原 `options.system`（若有）后追加 `switchNotice(detail)`。DSH `agent-loop` 的普通请求通常不设 `options.system`（系统提示是首条 `role:'system'` 消息），但 DeepSeek 官方 adapter 的 `serialize.ts:151` 会把 `options.system` 与历史 system 拼接，因此回退模型能看到切换通知（已在 DSH 0.3.0-rc.2 与 0.4.0-alpha.1 源码核对，注意仍依赖该 adapter 行为）。
- `textOnlyMessages`：丢弃所有 assistant，把工具文本折叠为 `role:'user'` + `[tool result]` 前缀；是历史拒绝后的最后手段。

## 5. HTTP 路由与多 ask 协议

`routes.js` 在 `ctx.inject(['connection'], …)` 中通过 `connection.fetch.register` 注册八条 exact Fetch 路由，`requestBody:'buffered'`（ask/campus/models/models locks/prices/schedules 支持 `GET`/`POST`；usage 为 `GET`；models fetch 为 `POST`）：

| 路由 | 请求 | 响应 |
|---|---|---|
| `/api/nuaa-gateway/ask` | GET | `{ asks: [{id, detail, sessionId}], ask: asks[0] \| null }`；GET 会 `claim` 所有 pending ask（停止未领取计时），但仅队首启动 60s |
| `/api/nuaa-gateway/ask` | POST `{ id, action }` | `action` 归一化为 `cancel \| fallback \| fallback-sticky`；找到就结算并返回 `200 {ok:true,action}`；否则 `409 {ok:false,error:'stale'}` |
| `/api/nuaa-gateway/campus` | GET / POST `{action:'status'}` | `campusStatus`（campus verdict + easyConnect + quota，带 `cached` 字段） |
| `/api/nuaa-gateway/campus` | POST `{action:'connect'}` | `launchCampusClient`：已校内 `already`；否则启动 EasyConnect，立即返回 `started`/`alreadyRunning`/`error`。**只等校园探测，不查额度**，响应里没有 `quota` 字段（额度由 GET 轮询另取） |
| `/api/nuaa-gateway/models` | GET | `readNuaaModelState(ctx, catalog)`：`{ok, provider:'nuaa', models[19+新增]（含 limits/gateway/source）, enabled[...], revision, writable, reasoning, settings{...}, pricing{...}, locks}`，或 `{ok:false,error}`（`SETTINGS_UNAVAILABLE` / `PROVIDER_NOT_FOUND` 等） |
| `/api/nuaa-gateway/models` | POST `{ enabled: string[], revision?: number, reasoning?: 'off'\|'minimal'\|'low'\|'medium'\|'high'\|'xhigh'\|'max', settings?: Record<id,{contextWindow?:number,maxTokens?:number}> }` | 调 `saveNuaaModelState`（可含当前 catalog 新 id）：成功 `200` 且带 `locks`；空/未知/非法/越界（含 output≥context）`400`；revision 冲突 `409 {ok:false,error:'STALE', ...当前状态}`；settings 不可用 `503`；写失败 `500`。请求体不是对象或没有 `enabled` 数组一律 `400 INVALID_REQUEST`。省略 `reasoning/settings` 保留当前值；只传 `{enabled}` 时仍只有一条 models 写 op |
| `/api/nuaa-gateway/models/fetch` | POST | 调用 `catalog.refresh(ctx, config)`，成功 `200` 返回 `{ok:true, fetchedAt, summary:{gatewayCount,catalogTotal,added,missing,ignored}, ...readNuaaModelState(ctx,catalog), locks}`；`NO_KEY`/`BAD_BASE_URL` 400，上游/解析/超时 502，settings 不可用 503；失败不改变旧目录/设置/锁 |
| `/api/nuaa-gateway/models/locks` | GET | `lockBook.snapshot()`：`{ok, ids, persistent, lastStoreError, updatedAt, note}` |
| `/api/nuaa-gateway/models/locks` | POST `{ ids: string[] }` | 整表校验后替换；成功 `200` 返回新快照；非法/非数组 `400 {ok:false,error:'INVALID_LOCKS',message}` 且不改变旧锁；未知 id 允许 |
| `/api/nuaa-gateway/usage` | GET | `meter.report()`：`{ok:true, generatedAt, currency, unitTokens, timeZone, note, monitor, items}`；没有 meter 时返回空报告。只读、不主动请求额度、不写 settings、不打印 Key |
| `/api/nuaa-gateway/prices` | GET | `priceBook.snapshot()`：`{ok,currency,unitTokens,persistent,lastStoreError,updatedAt,note,entries}`；默认内存，可选 `priceStorePath` 文件持久化；不打印 Key |
| `/api/nuaa-gateway/prices` | POST `{ entries: [...] }` | 校验整表后原子替换；成功 `200` 返回新快照；非法 `400 {ok:false,error,message,index?,field?}` 且不改变旧表；非对象 / 缺少 `entries` 数组返回 `400 INVALID_ENTRIES` |
| `/api/nuaa-gateway/schedules` | GET | `scheduleBook.snapshot()`：`{ok,timeZone,persistent,lastStoreError,updatedAt,note,items:[{id,baseline,custom,effective,customized,updatedAt}]}`；默认读/写 profile JSON，可配置 `priceScheduleStorePath`（`false` 仅内存）；不打印 Key |
| `/api/nuaa-gateway/schedules` | POST `{ model, schedule }` | `schedule` 为 `{factor,slots:[{days,start,end}]}` 或 `null`（恢复默认）；成功 `200` 返回快照并附 `model/item`；非法模型/规则 `400 {ok:false,error,message,field?,index?}` 且不改变旧覆盖；写盘失败仍 200 并带 `lastStoreError` |

- `ask.js`：`state.pendingAsks` 是 `Map<id, ask>`。每个 ask 有 `claim()`、`promote()`、`settle(action)`、3s 未领取计时器；领取后只有队首进入 60s 答案计时，`settle` 只删除自己的 id、清计时器、移除 AbortSignal 监听，然后 `promote()` 下一个已领取的队首。`pendingAskViews()` 对每个 ask 调用 `claim()` 后返回快照；`pendingAskTimerState()` 仅供测试。不可退回“所有 pending ask 同时开始 60s 计时”（否则排在后面的 ask 可能在未展示前超时）。
- `settleAsk(id, action)`：仅在 `fallback-sticky` 且 `sessionKey !== ''` 时写 `state.stickyFallback.set(sessionKey, now+30min)`；`cancel` settle 为 `'cancel'`，其它为 `'fallback'`。
- **权限**：DSH `HostConnectionService` 的 exact Fetch 路由只允许 `peer.principal.kind === 'owner'`（`dsh-client-connection/src/rpc-host.ts:150-158`）；`/api` 入口还受 DSH 的 host/origin 信任栅栏与认证。插件未额外加鉴权，依赖 DSH；不要把 DSH `/api` 暴露到不可信网络。
- 路由在 `connectionCtx.effect(() => connection.fetch.register(...))` 中注册（`register` 自己也在 owner 上用了 `effect`）。

## 6. 校园探测、EasyConnect 与额度

### 6.1 probes.js

- `resolvePaths(signal, deps?)`：取 `resolve4`、`resolve6`、`lookup(all)`、`lookup(family:4, all:true)`（多条 A 记录也要全集）；把 `lookup` 拆成 `lookupV6` + IPv4 视图；`agree` = 三条 **IPv4** 集合都存在且排序后相等（不再因 AAAA 存在而必然不一致）；`hasIPv6` 另报。任何字段可能为 null（schema 已用 `oneOf: [{type:'array',items:{type:'string'}},{type:'null'}]` 允许 null；DSH JSON Schema 子集不接受 type 数组）。`deps` 可注入假 DNS 供测试；每一步都经 `abortable(promise, signal)`，进行中 abort 立即返回 `error='ABORTED'`；每条查询还套 `raceTimeout(promise, deps.timeoutMs ?? DNS_QUERY_TIMEOUT_MS=3000)`，超时计为 `<label>:TIMEOUT`（`resolve6` 的缺失/超时按旧语义静默为 null，不污染 `error`）。
- `diagnosticAdvice(paths)`：不一致时用观测到的 `resolve4[0]` 生成 hosts 建议（不再写死 `10.0.241.133`），并提醒离校/VPN 断开后删除；IPv4 一致但 `hasIPv6` 时给出“fetch 可能选 IPv6”的说明；否则空串。
- `probeEndpoint(timeoutMs=PROBE_TIMEOUT_MS=3000, signal?)`：`https.request` 到 `token.nuaa.edu.cn/v1/models`，`family:4`，单次 3s timeout（`PROBE_TIMEOUT_MS`）；200/401 → `reachable`，483 → `blocked`，其它/超时/错误 → unreachable；`signal` abort 会 destroy，且进行中/预先 abort 都统一返回 `error:'ABORTED'`（Promise 只结算一次）。
- `resolveCampus(signal?, deps?)`：`resolve4` 与 `resolve6` **同时启动**再按 A→AAAA 顺序取结果（地址顺序不变），都空才 `lookup(all)`；每条查询都经 `abortable` + `raceTimeout`（`deps.timeoutMs`，默认 3s），取消返回 `error:'ABORTED'`；`dnsCampus` 仅看 `10.*` 前缀，**不参与最终 verdict**。`deps` 可注入假 DNS 与 `timeoutMs`。
- `campusState(options={signal, deps?})`：DNS 解析与 HTTPS 探测**并发启动**（等待较慢者，而不是相加）；verdict = `reachable ? 'campus' : blocked ? 'off-campus' : 'unreachable'`。重试策略：只有「`httpStatus===null` 且错误不是 `TIMEOUT`/`ABORTED`」的快速瞬时错误才在 500ms 后再试一次（`PROBE_ATTEMPTS=2`）——完整超时说明路径被黑洞，重试只会翻倍等待。`deps.probe`/`deps.dns` 是测试缝。
- `confirmOffCampus()`：真探一次 `campusState`；verdict===`campus` → false（未确认校外），否则 true（含探测失败/异常）。这是 483 重试的依据。

### 6.2 process.js / campus.js

- `clientRunning()`：`tasklist /FI "IMAGENAME eq EasyConnect.exe" /NH`，5s timeout，`error`/`close` 只结算一次；失败= false。
- `startEasyConnect(exe)`：`spawn(exe, [], {detached:true, stdio:'ignore'})` 后立刻挂 `child.on('error')` 和 `child.once('spawn')`；成功才 `unref()` 并 resolve `{ok:true}`，失败 resolve `{ok:false,error:'spawn-failed: …'}`。**不允许绕开它直接 spawn**。
- `easyConnectPath(config)`：`config.easyConnectPath` 非空则用，否则 `DEFAULT_EASYCONNECT`。
- `campusStatus(ctx, config, deps?)`：`campusProbe`（`state.campusCache` TTL 15s，以 `at` 记录；过期则 `campusState()` + `existsSync(path)` + `clientRunning()`，写缓存）与 `quotaStatus` 用 `Promise.all` **并发**，因此响应时间是最慢者而不是两者之和；`deps.probe`/`deps.running` 是测试缝。
- `launchCampusClient(ctx, config, deps?)`：只走 `campusProbe`（**不查额度**，响应无 `quota` 字段）；`campus` → `already`；未安装 → `client-not-found`；已在跑 → `alreadyRunning`；否则 `await startEasyConnect(easyConnectPath)`，失败返回 `spawn-failed`，成功清空校园缓存并返回 `started:true`。

### 6.3 quota.js

- `fetchGatewayAccount`：解析 key → `gatewayAccountUrl`；按 URL 选择 `node:http`/`node:https`，保留 `hostname`、`port`、`pathname+search`，`family:4`，6s timeout，`Authorization: Bearer`。HTTP 非 200 → `{ok:false,error:'HTTP …',status}`；JSON 异常/响应错误/超 1MiB → 对应错误；不打印 key。
- `quotaView(account)`：`budget_max/budget_spent` → remaining/percent；`wallet_balance×100` 显示“临时 N”；`formatResetClock(budget_reset_at)` 用 `Intl.DateTimeFormat('en-GB',{ timeZone:'Asia/Shanghai', hourCycle:'h23' })`；解析支持 `+00`/`+08:00`/`Z`，空字符串无效输入返回空串。返回 `periodRemaining/periodMax/percent/wallet/resetAt/text`（另有 `periodPercent` 兼容字段）。
- `quotaStatus`：`state.quotaCache` 60s，scope = `sha256(key) + '|' + gatewayBase`；`fetchGatewayAccount` 包在 try/catch；错误值也缓存 60s。
- `groupDigits` 保留纯函数。

## 7. 五个工具（tools/）

所有工具通过 `ctx.tools.register` 注册，含 `output.schema`/`output.render`/`isConcurrencySafe`，`execute(args, exec)` 可读 `exec.agent.id` 与 `exec.signal`。

| 工具 | 参数 | 行为要点 | 并发 |
|---|---|---|---|
| `nuaa_gateway_health` | 无 | `probeGateway(ctx, exec.signal)`：用 `ctx.llm.stream` 发 `ping`（带 signal），`maxTokens:96`，`[PROBE]:true`；读第一个 finish 与最多 40 字正文；取消→`ok:false,error:'ABORTED'`；返回 `ok/model/ms/finish/text?/error?` + `routingFacts`（providers/default/lastFallback/sticky） | true |
| `nuaa_gateway_route` | `action: status｜prefer｜restore` | `status` 返回 routingFacts；`prefer/restore` 若 `exec.agent.id` 且 `sessionController.selectModel` 可用：调用它切会话，再显式 `await agentDefaultModel.saveSelection`，按实际比较 `defaultMatches` 返回 `scope:'session+default'` 或 `'session'`；**default 分支**（无 session/controller）缺 `agentDefaultModel` 服务时返回 `ok:false`（session 分支只切会话且 controller 可调用时 `ok:true, scope:'session'`）；非法 action 拒绝 | false |
| `nuaa_campus_status` | 无 | `execute(args, exec)` → `campusState({signal})`（不读缓存），取消→`ok:false,error:'aborted'`；否则 `{ok:true,…state,hint}` | true |
| `nuaa_campus_diag` | 无 | `execute(args, exec)` → `resolvePaths(signal)` + `diagnosticAdvice`；取消→`ok:false,error:'aborted'`；否则 `ok=agree`；返回 nullable `resolve4/resolve6/lookup/lookupFamily4`、`lookupV6`、`hasIPv6`、`advice`；render 显示 IPv4 视图与 IPv6 提示 | true |
| `nuaa_campus_connect` | `timeoutMs?`（integer，0–180000，默认 0） | 先 `campusState(signal)`；`campus` → `already` / `tunnelReady`；否则检查路径、`clientRunning`、必要时 `await startEasyConnect`；`timeoutMs>0` 每 3s `campusState` 直到成功或超时（用 `abortableDelay` 监听 `exec.signal`）；0 → 启动后立即探一次；失败/未登录返回 `error:'awaiting-login'` 等；`path` 参数已删除 | false |

补充：`nuaa_campus_connect` 的 `started` 只在真的发起 spawn 时为 true（已运行/未启动为 false），并新增 `alreadyRunning` 字段供 render 区分“已在运行、等待登录”。`nuaa_gateway_health` 的探测只尝试一次，不走本插件重试/回退。四个异步工具（health/status/diag/connect）的 `execute(args, exec)` 都把 `exec.signal` 向下传给 `probeGateway`/`campusState`/`resolvePaths`/`abortableDelay`，并在每次 awaited 探测后再次检查 `isAborted`（包括 connect 的最后一轮与 awaiting-login 之前）。EasyConnect 路径由 Host 的 `campus.js`/`campus-tools.js` 使用 `easyConnectPath(config)`；Client 的 CampusChip 不读路径，只 POST `/api/nuaa-gateway/campus`。

## 8. Client（src/client → 生成 client.js）

`scripts/build-client.mjs` 将 `src/client/*.cjs` 打包成：

```js
window.__ModuleLoader__.load({
  id: '@local/dsh-nuaa-gateway',
  factory(require) { /* 注入 React.createElement，加载 plugin.cjs 并返回 { inject:['slots'], apply } */ },
});
```

DSH 的 Client 模块系统要求每个包一个 `client.js` 入口；因此源码按功能拆分，但交付物仍是单文件生成物。`client.js` 顶层有 “Generated … do not edit” 标记；`test/cases/client.mjs` 断言 `client.js === renderClientBundle(root)`，并在 VM 沙箱加载它验证三个 slot 注册。

### 8.1 FallbackGate（fallback-gate.cjs）

- 每 `1500ms` `GET /api/nuaa-gateway/ask`（`credentials:'include', cache:'no-store'`）；读取 `body.asks`（兼容旧 `body.ask` 单条）。
- 对每个 ask：`mutedUntil(ask.sessionId) > 0` 的会话静默 `POST {id, action:'fallback-sticky'}`（同时刷新 Host sticky），其余进入可见队列；队列按 Host 返回顺序，页面一次渲染第一个 ask，并显示“另有 N 个待处理”。
- 静音键按会话：`nuaa-gateway.mutedUntil:<sessionId>`（无 session 用 `(no-session)`）；`fallback-sticky` 点击前 `muteFor(sessionId, 30min)`；不同会话互不影响。
- 按钮：取消 `cancel` / 官方 `fallback` / 30 分钟不再问 `fallback-sticky`；Escape 等同取消；提交失败保留当前 ask 并显示错误。回答成功只移除当前 id，不覆盖队列里其它 ask。
- UI 与 CSS 基本沿用原实现（DSH 主题变量 + 黑白按钮），未做焦点捕获/初始聚焦；当前为中文硬编码。

### 8.2 CampusChip（campus-chip.cjs）

- 首次立即 `refresh`，之后每 `30000ms` `GET /api/nuaa-gateway/campus`；`AbortSignal.timeout(12000)`（若支持）防止拥塞；失败保留旧状态。
- 颜色/文案由 `utils.cjs` 提供：`campus`→绿/校内、`off-campus`→黄/校外、`unreachable`→红/不可达、其它→灰/…；额度 percent clamp 0..100，≤10 红 / ≤30 黄 / 其余紫渐变；额度失败显示中文错误。
- `title`：hint、EasyConnect installed/running、`quota.text` 或错误、临时 note，末尾固定追加「右键管理 NUAA 模型」。点击黄/红 → `POST {action:'connect'}`；其它状态 → `refresh`；**右键** → `preventDefault`/`stopPropagation` 后调用 `openModelPicker(buttonRef.current)`（不改变左键行为）。
- 注意：Client 端 `quota.percent` 是 remaining/max×100（与 Host `quotaView` 一致）。

### 8.3 模型选择器入口（状态灯右键）

- v2.10.0 起**只有** `conversation.input.left/nuaa-campus` 的右键打开选择器；`conversation.input.left/nuaa-model-button` 与 `conversation.input.model.options/nuaa-models` 两个 slot 已移除，`src/client/model-button.cjs` 已删除。
- `campus-chip.cjs` 用 `buttonRef` 指向胶囊按钮，`onContextMenu` 先 `preventDefault()`（屏蔽浏览器菜单）与 `stopPropagation()`，再调 `openModelPicker(buttonRef.current)`；`openModelPicker(trigger)` 记录返回焦点目标后派发 `nuaa-gateway:open-models`（`model-settings.cjs`）。`onClick` 保持 `look.action ? connect() : refresh()`。

### 8.4 三标签 ModelDialog（model-picker.cjs）

- `ModelPickerMount` 注册在 `shell.overlay`（id `nuaa-model-picker`，order 960）。它只监听 `nuaa-gateway:open-models`；关闭时返回 `null`，打开时挂 `ModelDialog`。使用 shell overlay 而不是原生 `conversation.input.model.pane`，这样弹窗不受 240px 详情 pane 宽度限制。`createModelPicker` 还导出 `ModelDialog` 供无 DOM 的 hooks 桩渲染测试使用；插件实际只注册 `ModelPickerMount`。
- `DIALOG_TABS`：`models/模型选择`、`pricing/模型计价`、`settings/模型设置`。对话框标题「NUAA 模型」，`role=tablist` / `role=tab` / `role=tabpanel`，选中 tab 为 `aria-selected=true`，左右/Home/End 切页（通过 tab refs 移动焦点）；开启始终在第 1 页。
- `ModelDialog` 挂载时：领取 `takePendingReturnFocus()`，把焦点放到 `role="dialog"` 的容器（加载完成且焦点仍在容器上时移到搜索框）。`GET /api/nuaa-gateway/models` 一次取回 `models/enabled/revision/writable/reasoning/settings/pricing/locks`；`applyServerState` 写 React 状态并用 `model-preferences.settingsDraft` 生成字符串草稿（支持暂时空值编辑），同时初始化设置锁状态。
- 第 1 页「模型选择」：沿用 `groupModelsByVendor(filterModels(models, query))` 的 vendor 分组 checkbox、筛选、全选/清空/已接入 x/y；`toggleModelId` 保持 canonical 顺序；至少保留一个。搜索匹配 name/id/vendor（大小写不敏感子串）。新增「拉取模型」按钮：`fetchGatewayCatalog()` → `mergeCatalogState` 保留当前选择与未保存草稿，追加网关新模型（默认不勾选，已在 Host settings 中的自动勾选），保留缺失模型并标记；只更新状态并显示提示，点保存后才写入 DSH。
- 第 2 页「模型计价」：顶部有「查看模型」select（驱动本地监测与推断表）与「刷新用量」按钮；进入该页时读取 `GET /api/nuaa-gateway/usage`（请求失败显示在页内，不阻断模型保存/其它页）；对话框就绪时读取 `GET /api/nuaa-gateway/prices`。「本地监测推断」区：
  - 显示监测来源（内存/文件）、额度基线、已记录观测数、待确认请求、`/v1/me` 错误、未归属消费与跳过的不可归属批次数（`model-usage.cjs` 格式化）；
  - 对所选模型显示累计请求/tokens/额度增量/平均有效价；
  - 用纯 SVG 柱状图绘制最近观测的**混合有效价**（每柱一次已配对批次，按该批次是否命中模型 schedule 的峰时着色），`buildChartBars` 只负责归一化；无观测时显示空态；
  - 「按时段推断的真实单价」表按 `日期 · 时段` 显示 `未缓存输入 / 缓存读取（命中输入）/ 缓存写入 / 输出（含思考）` 的推断单价（CNY / 1M tokens）、相对基准价倍率、样本数与 `RMSE/状态`；`underdetermined` 显示还差几个独立方向、`inconsistent` 显示残差偏大、`boundary` 显示边界解。表中数值是拟合出的真实扣费单价近似，不是账单；
  - 明确列出求解式、短期有效边界、`/v1/me` 6 位小数限制、共享 Key/失败计费/动态折扣风险；
  - 推断表每行右侧有「记录价格」按钮（该时段无有限推断分量时禁用）：把当前模型、时段标签、四项推断单价（未观测分量为 `null`）、模型 schedule 说明与「日期 · 推断 · 样本数」备注记录到下方「已记录的价格」表；相同模型 + 时段标签再次记录会更新已有行并在 `POST /api/nuaa-gateway/prices` 保存。
  - 「已记录的价格」表：可新增/删除记录，编辑模型 select、时段、时段说明、未缓存输入/缓存读取/缓存写入/输出（含思考）四项单价（留空表示未记录）与备注；行内校验错误；「保存价格表」整表 POST，非法时禁用；显示已记录条数、本地文件持久化/仅本次 DSH 运行内保存、最后保存时间、存储错误与成功提示。
  - 最下方保留只读「基准价快照（只读参考）」表（19 项 + deepseek-v4.1-flash 高峰时段说明）；原本地费用试算已删除。记录表与快照不发外网请求，不清空模型选择草稿。
  - 高峰时段编辑页：进入计价页时额外读取 `GET /api/nuaa-gateway/schedules`（失败显示行内错误与重试）；顶部所选模型时段按钮与基准价快照每行时段文字都可打开**独立编辑页**（隐藏三标签与主保存按钮，保留弹窗头部）。页面有返回按钮、模型名/id、当前规则、说明文字、高峰倍率输入、周一至周日切换按钮（`aria-pressed`）、每个已选星期的时段面板（每天可增删多个 `开始–结束` 时段，起点/终点为钟表触发器；支持复制该天到其他已选星期、删除、`+ 添加时段`）、实时生效预览与行内错误。点击钟表触发打开页内固定弹层：开始/结束时间在 24 小时制钟面上分两步选小时与分钟（12 小时表盘 + 上午/下午切换，分钟表盘 5 分钟刻度 + 数字输入，结束额外有 `24:00（当天结束）` 快捷按钮）；确定后回写，取消/Escape 不改值并恢复焦点。未选任何星期保存为无高峰规则；选中的星期无时段/时间不完整/重叠/倍率 ≤1 时禁止保存；`恢复默认时段` 标记提交 `schedule:null`；保存中禁用关闭、返回、切页、价格表与模型设置操作；保存成功返回计价页、更新本地调度簿、刷新用量并提示旧规则观测不再参与。编辑页标题聚焦，关闭/保存后焦点回到原入口。
- 第 3 页「模型设置」：顶部 provider 级「默认思考档位」select（七档），下面按已接入模型列两列数字输入 `上下文长度` / `最大输出`、搜索、逐行「恢复默认」与页脚「恢复全部默认」。`validateSettingsDraft` 检查正整数、`limits`（目录标称值与已知识别硬顶的较小值）和 `maxTokens < contextWindow`；错误显示在行下并让保存禁用。只列已接入模型，未接入需回到第 1 页勾选。界面明确「DSH 当前只提供 provider 级默认、所有 NUAA 模型共用」；没有 per-model default effort。新增「拉取模型设置」按钮：先合并目录（不覆盖草稿），再用 `applyFetchedSettings` 把网关标称 `context_window/max_tokens` 填入已接入且未锁定的模型；未锁定草稿直接覆盖并提示；`max_tokens >= context_window` 钳制为 `context_window - 1`，再按模型 `limits.maxTokensMax`（含 393216 硬顶）钳制；缺失/无标称值跳过；提示计数与标称≠硬顶。
- 设置锁：每个已接入模型行有「锁定/已锁定」按钮（`aria-pressed`），调用 `POST /api/nuaa-gateway/models/locks` 整表保存；锁只阻止拉取设置/恢复全部默认/行内恢复默认的自动替换，手动输入仍可用；设置页显示已锁定数量、是否文件持久化与存储错误。
- 共享保存：页脚在模型选择页是「全选 / 清空 / 已接入 x/y」，设置页是「恢复全部默认 / 已接入 x/y」，计价页是「价格表为本机记录 · 实际以 /v1/me 为准」；右侧始终「取消 / 保存」（保存中/价格表保存中/拉取中/锁写入中禁用）。价格表有独立的「保存价格表」按钮，不走模型 settings 保存。`canSave` 要求 phase=ready、writable、无进行中操作、`enabled.length>0` 且 `validation.ok`。保存调用 `writeModelConfig({enabled, reasoning, settings: validation.values}, revision)`，即一个 POST 同时提交可见性、默认档位与逐模型设置；成功发 `nuaa-gateway:models-changed` 后关闭；`STALE` 用响应里的最新状态重载（草稿重置）并提示；其它错误显示在弹窗内。`writable=false` 时编辑控件禁用并有只读提示。
- 键盘/可访问性：`role="dialog"` + `aria-modal` + `aria-labelledby`；Escape 逐层处理（IME 组合输入中不处理；先关钟表选择器，再退出时段编辑页回计价，最后才关闭弹窗；保存中不可关闭）；Tab/Shift+Tab 在弹窗内所有可用 button/input/select 间循环（querySelector 过滤 disabled）；关闭/成功卸载后把焦点还给打开前的按钮；tab 支持方向/Home/End；checkbox/inputs/selects/星期/时段/钟表按钮有中文 aria-label；遮罩点击在编辑页只返回计价页、否则关闭弹窗（保存中除外）。
- 不再注册 `conversation.input.model.options`（原 `ModelMenuOption` 已随 v2.10.0 删除），也不注册 `conversation.input.model.pane`；DSH 模型选单里不再有「NUAA 模型 · 管理…」行。
- 样式在 `model-styles.cjs` 中，以自写类名 + DSH `--dsw-*` token：标签条/激活下划线、推断/价格表 sticky 表头与右对齐数字、可编辑价格表输入与行内错误、设置网格（≤640px 改为两列堆叠），并沿用 `--dsw-alias-*` 背景/边框/文字/hover/primary button/focus ring。没有引入 DSH Client primitives 的运行时导入，也未改其它插件 DOM。
- 测试：`client.mjs` 用极简 React hooks 桩（useState/useRef/useEffect/useMemo）实际渲染 `ModelDialog`，覆盖加载→方向键切到计价→价格表读取、记录推断价、编辑、保存、新增、删除→切到设置→改默认档位与逐模型上限→非法校验禁用→修正→保存 payload/关闭；另有拉取模型/拉取模型设置/锁定/钳制/恢复默认跳过锁定/保存新模型 payload，以及计价页高峰时段编辑页（入口、七星期选择、空时段报错、钟表选择回写、倍率校验、保存 payload、刷新用量、自定义标记、恢复默认 `null` 与 Escape 层级）的桩渲染用例。**不是** DOM/浏览器测试；真实视觉、焦点恢复、IME 与多标签页刷新仍未手测。

## 9. 状态与生命周期（state.js）

| 状态 | 类型 | 说明 |
|---|---|---|
| `lastFallback` | string | 最近回退记录（ISO 时间 + detail + outcome）；`recordFallback` 覆盖 |
| `askSeq` | number | ask id 自增 |
| `pendingAsks` | Map<id, ask> | 每个 ask 有 `claim/settle`、3s/60s 计时器；GET 领取全部，POST 按 id 结算 |
| `stickyFallback` | Map<sessionId, until> | 30 分钟 TTL；在同 session 失败或 `stickySnapshot` 时清理过期项；无主动驱逐定时器 |
| `campusCache` | {at,value} | 15s；`launchCampusClient` 成功后清空 |
| `quotaCache` | {at,scope,value} | 60s；scope = Key SHA-256 + baseURL |
| `sessionStorage[MUTE_KEY_PREFIX+sessionId]` | 客户端 | 每会话 30 分钟静音 epoch ms |

`resetState()` 重置所有模块级状态（测试夹具/重建用；生产不调用）。客户端计时器/监听都在 React `useEffect` 中清理；Host 的 `ctx.on`、`ctx.tools.register`、路由注册都随插件上下文卸载；模块级状态的生命周期 = 模块实例（插件重载/重导入会重新创建）。

## 10. 构建、安装与测试

### 10.1 脚本

- `scripts/build-client.mjs`：读 `src/client/*.cjs`，把每个模块包成 `function(module,exports,require){…}` 的模块表，由工厂内的小型 `__load` 解析 `./*.cjs` 相对 require，外部 `react` 走 DSH 的 `require`；输出 `client.js`。零依赖；会导出 `renderClientBundle(root)`。
- `scripts/build.mjs`：读 `package.json` 的 `dsh.artifact.dir`（当前 `dsh-plugin-nuaa-gateway`，不是包名末段 `dsh-nuaa-gateway`），否则退出；先把旧 `dist/…/vendor` 里除 README 外文件读进 `preserved`；真正构建前调用 `buildClientBundle(root)`；清空 `distDir`、复制 `package.json` 与 `files`（支持目录递归与 `locale/*.json` 通配）、放回 vendor、自检 `files` 落地；zip 依次尝试 `powershell.exe Compress-Archive`、`pwsh Compress-Archive`、`tar.exe -a`（本机 PS5 模块不可用，由 pwsh 后端成功）；最后提示 `dist` 里名字相近的旧产物（不自动删除）。`--dry-run` 不写盘并提示会重新生成 client.js。2026-12-14 实测 2.12.0 构建 **71 个文件，约 26.89 MB，zip 约 26.24 MB**（具体值以构建输出为准）；旧 `2.8.0/2.9.0/2.9.1/2.10.0/2.11.0.zip` 仍在 dist，脚本只提示不删除。
- `install.ps1`：参数 `-Key`/`-Profile`（默认 desktop）；`-Key` 写用户环境变量并提示重启；检测默认 EasyConnect 路径/注册表，缺且 `vendor/EasyConnectInstaller.exe` 存在时尝试 `/S` 静默安装（60s 复核，失败回退交互，UAC）；最后 `dsh plugin --profile $Profile add <dir>`，非 0 抛错。
- 当前仓库里 `vendor/EasyConnectInstaller.exe` 实际存在（约 26MB），`vendor/README.md` 已按现状更新；不需要分发时删除该 exe 并同步 `files`。

### 10.2 测试（$npm test$）

入口 `test/smoke.mjs` 只负责编排；用例拆到 `test/cases`：

| 文件 | 覆盖 |
|---|---|
| `core.mjs` | 契约、quotaView/时区重置、groupDigits、483/isRetryable（status 兜底）、自愈分类、campusHint/explainFailure、diagnosticAdvice（不硬编码 IP）、abortableDelay、raceTimeout、预先取消 probeEndpoint/resolvePaths、resolvePaths 多条 A + AAAA、探测超时不重试/瞬时错误重试一次、DNS 与探测并发、easyConnectPath |
| `credentials.mjs` | Key 优先级、credential 服务、baseURL、URL protocol/port、localhost http 额度请求（127.0.0.1 动态端口） |
| `config.mjs` | 自带 YAML 子集解析 `cordis.patch.yml`：3 个 entry、默认模型 contextWindow=272144/maxTokens=131072/input 图片、4 个 1.02M 例外（contextWindow=1024000，maxTokens 仍 131072）、19 个模型与 Host 目录逐项相同、每项 7 档 reasoningEfforts、provider reasoning=high、兼容字段、aliyun、easyConnectPath 注释 |
| `models.mjs` | 19 模型唯一 id/名称、容量上限、仅 text/image、7 档；settings.describe 读取（默认全选、子集、provider-row path=[]）；settings.mutate 保存、revision、重新启用、保留已有字段/自定义模型；模型设置 reasoning/逐模型 limits 的读取/越界拒绝/默认档位/保留字段与 provider-row；本地计价快照公式/时段；HTTP GET/POST 与状态码；Client 分组/筛选/toggle/事件/fetch helper、计价与草稿校验 helper、三标签常量；`plugin.apply` 同步/apply 期间零写入/延迟修复与定时器取消/`plugin.js` 静态守卫 |
| `host-surface.mjs` | 八条路由注册（usage 仅 GET、models/fetch 仅 POST）、五工具、render/并发、diag nullable schema（hasIPv6 为 boolean）、connect 无 path、route 服务缺席/会话切换 scope、四个异步工具已取消 signal 的短路、startEasyConnect 不存在 exe、campusStatus 的探针+额度结构、launchCampusClient 客户端缺失分支且响应不含额度字段、健康探测 |
| `fallback.mjs` | IMAGE/CONTEXT 透传、注入 483 重试/确认校外/重试耗尽、尝试次数、取消、无 finish 合成、回退已输出失败记 failed、投影/孤儿 tool/textOnly |
| `ask.mjs` | pendingAsks Map 并发、队首 60s 计时/下一个 promote、AbortSignal、HTTP GET/POST 多 ask 与 sticky、stale 409、无 session sticky |
| `client.mjs` | client.js 与源码一致、VM 沙箱三个 slot（overlay/input.left）、右键状态灯打开选择器/左键不打开、按会话静音、颜色/额度标签、三标签 ModelDialog 的 React hooks 桩渲染（加载/方向键切页/读取 usage 与 prices、SVG 柱状图、时段推断表/欠定提示/刷新、试算区已删除、记录推断价/编辑价格表/保存/新增/删除、设置校验/保存 payload/关闭；拉取模型/拉取模型设置/锁定/钳制/恢复默认跳过锁定/保存新模型 payload；计价页高峰时段独立编辑页/星期选择/钟表选择/校验/保存/恢复默认/Escape 层级） |
| `usage.mjs` | Client 用量 helper；Asia/Shanghai 时区与高峰/平时/全天；NNLS 四分量/未观测列为 null/共线欠定/噪声 inconsistent；按日期+时段分桶与跨时段排除；meter 基线/配对/混合模型丢弃/周期重置/零增量重试丢弃；usage chunk 透传且只记最后一条；JSON 文件存储往返/损坏忽略；插件到 `GET /api/nuaa-gateway/usage` 的 127.0.0.1 端到端配对 |
| `price-book.mjs` | Host 价格表校验/生成 ID/原子拒绝未知模型/负价/空时段/重复 ID；文件存储往返/损坏忽略/不含 Key；`/api/nuaa-gateway/prices` GET/POST 与 400；`priceStorePath` 跨 Host 实例；Client 草稿解析/校验、记录推断价 upsert/不覆盖欠定、读写 helper |
| `price-schedules.mjs` | Host 规则校验/规范化/重叠/24:00/空规则；有效规则与签名；调度簿覆盖/恢复/非法不改旧值；文件默认路径/往返/损坏/写失败/不含 Key；`/schedules` GET/POST 与 400；`priceScheduleStorePath` 跨实例与 `false`；自定义规则分桶；meter 规则签名跳过旧观测并在恢复默认后重新可用；Client 草稿/复制/等价校验、钟表 helper 与 schedules HTTP helper |
| `catalog.mjs` | 嵌套 model_info 解析；127.0.0.1 假 /v1/models 传输/401/483/坏 JSON/无 Key；目录合并/缺失/再次拉取；动态目录 read/save 新模型/自定义模型保留；锁 JSON 校验/往返/写失败（含 `names` 名称持久化与启动注入）；默认锁路径（`DSH_PROFILE_DIR`/`~/.dsh`）、DSH settings 名称回填不覆盖锁文件、未配置默认持久化与 `false` 仅内存；/models/fetch、/models/locks、/models 响应带锁与 `modelLockStorePath` 跨实例；Client 合并/应用/锁定/钳制与 fetch/locks helper |
| `build.mjs` | package files、engines/scripts、locale 五工具、文档存在、artifact 名、dist 野生产物、构建脚本与 bundle 脚本 |
| `live.mjs` | 只有 `SMOKE_LIVE=1` 且有 `NUAA_GATEWAY_KEY` 时才访问真实 `/v1/me` 与 `/v1/models`，并断言 19 个内置 id 都在目录 |

- `test/support.mjs`：`check` 一律 async + await；失败计数/退出码；`test/support/yaml.mjs` 是测试专用 YAML 子集解析器（非通用 YAML）；`test/fixtures/host.mjs` 提供假 Host/`ctx.llm`/假的流。
- 测试里不再使用 `js-yaml`，不存在“找不到依赖就跳过并算通过”；默认不访问真实外网（仅 127.0.0.1 本地 HTTP）。
- `test/smoke.mjs` 在最后统一打印“通过 N 项，失败 M 项”，失败时设置 `process.exitCode=1`。

## 11. 对照 DSH 0.4.0-alpha.1 的接口契约（已核对；保留 0.3.0-rc.2 兼容）

| 本插件用法 | DSH 来源 | 说明 |
|---|---|---|
| `llm/stream` waterfall `(options,next)=>AsyncIterable<StreamChunk>` | `dsh-llm/src/index.ts:78,1173` | 返回 async generator 合法 |
| `GenerateOptions` 的 provider/model/messages/sessionId/maxTokens/tools/signal/system | `dsh-llm/src/types.ts:564-606` | `sessionId` 由 agent-loop 填入；普通 loop 请求不带 `system`；`signal` 用于取消 |
| `StreamChunk`（block-start/text-delta/reasoning-delta/tool-call-delta/block-end/usage/finish） | `dsh-llm/src/types.ts:496-510` | `attemptOnce` 判定类型与字段 |
| `TokenUsage`（inputTokens 为未缓存输入；cacheReadTokens/cacheWriteTokens 另计；outputTokens 已含 reasoningTokens） | `dsh-llm/src/types.ts` TokenUsage、pi-ai `api/openai-completions.js` parseChunkUsage | 用量监测按这些互斥字段累计，不再加 reasoning |
| `FinishReason` `error`/`aborted` 都带 `failure` | `dsh-llm/src/types.ts:163-172` | abortedChunk 带 `{code:'ABORTED',message}` |
| `ctx.llm.stream` 重新走 waterfall | `dsh-llm/src/index.ts:1165` | 重试/回退靠 `__nuaaRetry` 防递归 |
| `ctx.credentials.resolve(ref)` → `{value,source}|undefined` | `dsh-credentials` README/`index.ts:218` | `ctx.get('credentials')` 可用；插件 catch 后回退 env 是自身策略 |
| `agentDefaultModel.currentSelection/saveSelection` | `dsh-agent-default-model` | 服务名 `agentDefaultModel` |
| `sessionController.selectModel({sessionId,provider,model})` → `{selected}` | `dsh-api-session-controller/src/commands.ts:165-186` | 内部还会 `void agentDefaultModel.saveSelection(selected)`；插件再显式 await 保存一次保证默认值就绪 |
| `connection.fetch.register({path,methods,requestBody,fetch})` | `dsh-client-connection/src/rpc-host.ts:150-160` | exact route 仅 `peer.principal.kind==='owner'`；`/api` 受认证/信任栅栏 |
| `ctx.tools.register` / `execute(args, exec: ToolRunContext)` / `exec.agent.id` / `exec.signal` | `dsh-tools/src/contracts.ts` | 字段/并发声明一致；取消需观察 exec.signal（已做） |
| `ctx.inject(['connection'], cb)` + `effect` | Cordis 模式 | 与安装包插件一致 |
| `window.__ModuleLoader__.load({id,factory(require)})`、`ctx.slots.inject/register` | DSH Client 模板；`shell.overlay`/`conversation.input.left` 由 `dsh-client-ui-layout`、`dsh-client-ui-conversation` 声明 | 生成 bundle 只注册三个 slot（overlay 两个、input.left 一个）；v2.10.0 起不再使用 `conversation.input.model.options`（其 locked/dismiss/openPane props 曾核对自 `dsh-client-ui-model-selection`） |
| `settings.describe()/mutate()` + `llm.listConfigurableProviders().settingsNs/settingsPath` | `dsh-settings/src/index.ts:304,370`、`dsh-api-settings-controller/src/models.ts:20`、`dsh-llm-pi-ai/src/index.ts:180-204` | 读取 nuaa provider 当前 models/reasoning；`mutate` 的 ops 数组在同一 revision 校验内顺序执行；本插件写 `['providers','nuaa','models']` 与可选 `['providers','nuaa','reasoning']`（或 provider-row 的空 path）；不 monkeypatch DSH 内部方法；**不得在 `plugin.apply()` 内等待写入**：`mutate → configEditor.edit → hmr.runExclusive`，启动期的 HMR 配置刷新操作正在等 `loader.await()`（即等 `apply` 返回），会死锁导致宿主永不 `ready`；启动修复改由 `scheduleNuaaModelMaxTokenRepair` 在 `apply` 返回后延迟执行 |
| `reasoningEfforts` 与 provider `reasoning`；pi-ai `thinkingFormat: deepseek` | `dsh-llm-pi-ai/src/catalog.ts:76-87,820-891`、`src/adapter.ts:423-479`、pi-ai `api/openai-completions.js:622-633` | 7 档键为 DSH schema 允许的集合；`off`→`thinking.type=disabled`，其它→`enabled` + `reasoning_effort`；provider 初始 high，可经设置改为七档之一；`modelInfo.defaultEffort` 来自它的字段，schema 无 per-model reasoning 默认 |
| 模型条目 schema（`id/name/contextWindow/maxTokens/input/reasoningEfforts/compat`） | `dsh-llm-pi-ai/src/config.ts:357-376` | 网关新增模型只写这些字段；DSH 没有设置锁字段，锁不能写进 `providers.nuaa.models`，改存 Host 可选 JSON 文件 |
| `dsh-compaction-basic` 阈值公式与自愈 code（0.4 将 `agent/request-error` 替换为 `agent/request-finish`；插件不监听该事件） | `dsh-compaction-basic/src/config.ts`、`src/index.ts`；0.4 默认仍为 `thresholdRatio=0.8`、`headroomTokens=65536` | 插件透传 `CONTEXT_WINDOW_EXCEEDED`；contextWindow=272144 使阈值约 75536 |
| `deepseek-official` adapter 合并 `options.system` 与历史 system | `dsh-llm-deepseek/src/serialize.ts:151` | 支持回退切换通知 |
| `engines.dsh` SemVer | dsh-doc `references/dsh-version.md`、`dsh-app-boot/src/plugin-compatibility.ts` | `^0.3.0-rc.2 || ^0.4.0-alpha.1`，在 `semver.satisfies(..., { includePrerelease: true })` 下接受 0.3.x 与 0.4.0-alpha.1+（含 0.4.0-rc.1），以 0.4.0-alpha.1 为已验证下界 |

### 11.1 0.4.0-alpha.1 兼容性核对（2.18.0）

- **运行版本与拒绝**：本机运行 DSH **0.4.0-alpha.1**；2.17.2 的 `engines.dsh: ^0.3.0-rc.2` 不匹配预发布 0.4.0，bundle 被以 `incompatible-version` 跳过（`rows: []`）。

- **升级指南核对**（v0.3.0-rc.2 → rc.3 → rc.4 → v0.4.0-alpha.1）：与本插件相关的 `cordis-event-options`（已使用 `{ prepend: true }` 且 0.4 运行时接受）、`cordis-associate-colon`（无关联点号服务键）、`pi-ai 1.10/1.11 model catalog changes`（自定义 `nuaa`/`aliyun` provider 用显式模型表，installed pi-ai 1.11.0，`dsh-llm-pi-ai.Config` 校验通过）、`compaction-basic` 摘要/保留变更（插件未配置 `compactionRetries`/`retain*`；阈值默认与自愈 code 不变）已核对；agent factory / `agent/request-finish` / auxiliary model / workspace environments / CUA / exec-host / subagent 等指南项不涉及本插件接口面，跳过。

- **接口复核**：`llm/stream` waterfall 与 `GenerateOptions`/`StreamChunk`/`TokenUsage` 字段、`tools.register` 契约与 `assertObjectJsonSchema` 子集（5 个工具的参数/输出 schema 全通过）、`settings.describe/mutate` 与 volatile 路径、`connection.fetch.register` owner-only exact route、`sessionController.selectModel`/`agentDefaultModel`/`credentials.resolve`、`dsh-llm-deepseek` `serialize.ts:151` 的 `options.system` 合并、Client slot 与模块加载格式在 0.4.0-alpha.1 保持兼容；无需改 Host/Client 运行逻辑。

- **清单/范围**：`engines.dsh: ^0.3.0-rc.2 || ^0.4.0-alpha.1`（DSH `dsh-app-boot` 使用 npm semver + `includePrerelease: true`；实测接受 `0.3.0-rc.2`/`0.3.0-rc.4`/`0.4.0-alpha.1`，拒绝 `0.4.0-alpha.0` 与 `0.5.0-alpha.1`）；`dsh.client.inject` 补上 `@deepseek-ai/dsh-client-ui-conversation`；设置页提示去掉硬编码旧版本号并重新生成 `client.js`。

- **实机验证**：在本机运行中的 DSH 0.4.0-alpha.1 中 `@local/dsh-nuaa-gateway` 版本更新为 2.18.0 且不再有 `incompatible-version`；`plugin_manager set_bundle` 返回 `applied`；`list_plugins` 显示 `include:nuaa-gateway` 为 `active`；`cordis_inspect` 的 Host `Tool.listTools` 含 5 个 `nuaa_*` 工具，Client `Slots.listSubTree` 显示 `nuaa-fallback-ask` / `nuaa-model-picker` / `nuaa-campus` 为 `active`。**未做真实浏览器视觉/焦点/IME/多标签页手测，也未重跑 0.3 宿主或真实模型请求。**

## 12. 设计不变式与后续注意

- **零输出边界**：已输出内容后不重试/不回退，错误原样透传；流协议异常要有 terminal finish。
- **自愈透传**：`CONTEXT_WINDOW_EXCEEDED` 与 `IMAGE_OFFLOAD_REQUIRED` 必须原样交给 DSH；新增自愈 code 前先核对 DSH 监听方。
- **多 ask**：`pendingAsks` 必须按 id Map；不要恢复单槽位；页面/协议同时支持 `asks` 队列；只有队首启动 60s 计时，`settle` 后 `promote()` 下一个。
- **工具取消**：所有可能等待的 `execute(args, exec)` 必须接 `exec` 并观察 `exec.signal`；`resolvePaths` 的 fake DNS 测试缝不能删。
- **取消**：`withFallback` 和 `nuaa_campus_connect` 等待都要看 signal；不要在半路吞掉 abort 继续重试/回退。
- **安全**：spawn 必须走 `startEasyConnect`（挂 error 监听）；工具不接受任意 exe 路径；`/api` 路由依赖 DSH owner-only。
- **探测预算**：HTTPS 单次探测 `PROBE_TIMEOUT_MS=3000`、DNS 单查询 `DNS_QUERY_TIMEOUT_MS=3000`；**完整超时不重试**（只重试快速瞬时错误），DNS 与探测并发、额度与探测并发。不要把探测改回串行，也不要把超时放大到十几秒：状态灯每 30s 轮询一次，一次冷探直接决定「左键 → EasyConnect 窗口」的延迟。
- **上下文与模型目录**：安装默认模型 `deepseek-flash` 为 `contextWindow=1024000 / maxTokens=131072`；`deepseek-v4.1-flash` 仍保守声明 `contextWindow=272144 / maxTokens=131072`；`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 的 `contextWindow=1024000`（目录标称，未逐模型实测）；其它模型仍按 `min(目录 context_window, 272144)`；全部 `maxTokens` 按 `min(目录 max_tokens, 131072)`。`src/host/models.js` 的 19 项与 `cordis.patch.yml` 必须一致（测试 `config.mjs` 会逐项比对）；改目录/上限要同步 `constants.js`、测试与文档。用户在「模型设置」中通过 profile settings 写入的 `contextWindow/maxTokens` 可在 `NUAA_MODEL_LIMITS`（目录标称、1,024,000 与 `GATEWAY_MAX_COMPLETION_TOKENS` 393216 的较小值）内覆盖安装默认，不改变补丁；必须保持安全整数、输出严格小于上下文。启动修复与运行时 `__nuaaClamped` 保护不得移除。
- **模型暴露与设置**：默认 19 个全选；UI 的「保存」只走 `ctx.settings.mutate` 一次写入 `llm-pi-ai` 的 nuaa models 与可选的 `providers.nuaa.reasoning`（带 revision）；不要用改 DSH 内部 `ctx.llm`/`modelController` 的方式过滤或设默认。未选中的规范模型必须从 provider models 消失，至少保留一个；不要丢掉用户的自定义模型或已有条目的其它字段修改。模型设置只列已接入模型；至少验证越界/非整数/输出≥上下文/未知模型/未接入模型全部拒绝且零写入。显式拉取到当前运行期 catalog 的新模型 id 允许保存；重启后需再次拉取重新发现。
- **网关拉取与设置锁**：`gateway-catalog.js` 只在显式拉取时访问 `/v1/models`，不在模型请求中自动同步；解析嵌套 `model_info`，只保留 DSH 支持的 `text/image`，不返回 Key；目录快照仅当前运行期保留，不修改 `NUAA_MODELS`/`cordis.patch.yml`。`model-locks.js` 只存模型 id、名称映射与元数据；同一个 JSON 同时保存 `ids` 与 `names`，默认路径为 `<DSH_PROFILE_DIR>/nuaa-gateway-model-locks.json`（`modelLockStorePath` 覆盖，`false` 关闭持久化），启动时 `createGatewayCatalog({names})` 读取并优先于硬编码名；读取 `/models` 时从 DSH settings 已保存名称回填但不覆盖锁文件/网关名称；锁只阻止拉取设置/恢复默认的自动替换、不禁止手动编辑；不要把锁/名称伪造进 DSH 模型 schema。
- **标称值与硬顶**：网关 `context_window`/`max_tokens` 是标称值；`deepseek-v4.1-flash` 实测合计硬顶为 272144（默认模型 `deepseek-flash` 按目录标称 1024000，尚未逐模型实测）；2026-12-25 用户报错证实部分工具路由的 `max_completion_tokens` 硬顶为 393216。拉取设置可以填标称值，但必须保留 `maxTokens < contextWindow` 约束与「标称值不等于实际硬顶」提示，并受 `GATEWAY_MAX_COMPLETION_TOKENS` 硬顶与模型 `limits` 约束；不能把标称值写成已验证硬顶。已保存的超限 `maxTokens` 在插件启动完成后的延迟修复中自动钳制（`scheduleNuaaModelMaxTokenRepair`，不得在 `apply` 内执行），并在 `llm/stream` 做最后兜底。
- **启动期禁止配置写入（HMR 死锁）**：`plugin.apply()` 必须是同步函数，不得 `await` 或等待 `settings.mutate/update/replace`、`configEditor.edit`、`hmr.runExclusive` 等配置写入。DSH 启动流程中 HMR 配置刷新操作占用 `runExclusive` 队列并等待 `loader.await()`，而 `loader.await()` 等待各插件 `apply` 返回；在 `apply` 内等待写入会形成环形等待，宿主永不发送 `ready`，Electron 主窗口保持隐藏（2026-12-26 的 2.17.1 故障即此：`await repairNuaaModelMaxTokens` 在 profile 有超限 `maxTokens` 时触发 `settings.mutate`）。持久化修复只能延迟到 `apply` 返回后（`scheduleNuaaModelMaxTokenRepair`：定时器 + `unref` + `ctx.effect` 清理），其它写入只能来自用户触发的路由/运行期操作。`test/cases/models.mjs` 有 `apply` 同步、apply 期间零写入、延迟修复与源码静态守卫；改动启动路径前请先读 AGENTS 不变量 20。
- **思考档位**：`reasoningEfforts` 的键只用 DSH 0.3.0-rc.2 与 0.4.0-alpha.1 schema 支持的七档；`off` 的 wire 值保持 `null`（由 `thinkingFormat: deepseek` 发 disabled）；不要添加 DSH schema 不认识的 `none`/`ultra` 键；provider 初始 `reasoning: high`。默认思考档位在「模型设置」是 **provider 级**（所有模型共用；显式会话选择覆盖），不要伪造 per-model reasoning 配置或 monkeypatch DSH。
- **DSH 0.4 兼容性**：`engines.dsh` 保持 `^0.3.0-rc.2 || ^0.4.0-alpha.1`；0.4.0-alpha.1 与 0.3.x 共用相同模型 schema/工具 schema/设置 API（2.18.0 已核对）。不要因 pi-ai 内置目录变化改动本插件的 19 模型目录/容量/7 档思考配置；升级 DSH 前先按新版升级指南重新核对。
- **Client 三标签模型菜单**：唯一入口是 `conversation.input.left` 校园/额度状态灯的**右键**（`preventDefault` 后派发 `nuaa-gateway:open-models`）；左键不得改变原行为；不要往 DSH 模型选单（`conversation.input.model.options`）或输入栏再加模型入口。弹窗三页（选择/计价/设置）共享状态和保存，用 `--dsw-*` 主题变量并且焦点在卸载时恢复；`client.js` 是生成物，`npm run build:client` 后再测试。
- **计价边界**：本地快照只含 2026-12-14 基准价（CNY/百万 tokens）与时段，不含动态 discounts；UI 必须写「估算，以 /v1/me 为准」。更新价格时同步 Host 快照、Client helper 测试与文档快照日期。
- **本地记录价格表边界**：`price-book.js` 只存模型 id、时段/说明、四项单价、备注与时间，不存 prompt/响应/Key；`POST /api/nuaa-gateway/prices` 必须整表校验后原子替换，非法请求不改变旧表；模型必须是 NUAA 目录 id、时段非空、单价非负或 null、至少一项单价、ID 唯一且 ≤500 条；默认仅内存，只有 `priceStorePath` 才写本地 JSON。价格表是用户记录，不是账单/实扣证据；界面/文档必须写明以 `/v1/me` 为准。
- **本地用量/推断边界**：只记录 NUAA provider 的用量与 `/v1/me` `budget_spent` 增量；只包装 provider 流（含 `__nuaaRetry`），不要把官方回退用量算进来；`inputTokens` 是未缓存输入，`outputTokens` 已含 reasoning，不要再加。单价求解必须带非负约束、按模型按本地日期+模型 schedule 时段分桶，秩不足要返回 `underdetermined/needed` 而不是伪造唯一解；不要把推断价、零增量观测、或混合模型批次写成账单/实扣。默认不落盘；只有用户配置 `usageStorePath` 才写本地 JSON，且不得存 prompt/响应/Key。
- **自定义高峰时段边界**：`price-schedules.js` 只保存模型 id、倍率（>1）、星期/起止时间与时间戳；规则只改变本机推断分桶与记录时段说明，不改变网关实际计价，界面/文档必须保留「以 `/v1/me` 实扣为准」。保存前整规则校验（空时段合法、每天不重叠、`24:00` 仅结束、不支持跨午夜）；非法/未知模型不覆盖旧规则。观测以生效规则签名隔离，旧规则观测不得按新规则重算；`skippedStaleSchedules` 与混合时段计数必须真实。默认持久化到 `<DSH_PROFILE_DIR>/nuaa-gateway-price-schedules.json`，`priceScheduleStorePath` 覆盖、`false` 仅内存；不得存 prompt/响应/请求头/Key。
- **Client**：`client.js` 是生成物。修改 `src/client` 后必须 `npm run build:client`；测试会验证一致。
- **文档**：`AGENTS.md` 是工作约定入口；每轮更新 `docs/WORKLOG.md`（追加）、`docs/HANDOFF.md`（状态）并在结构/契约变化时更新本文与 `docs/CODE-REVIEW.md`。

## 13. 建议阅读顺序

1. `AGENTS.md` → `docs/HANDOFF.md` → `docs/WORKLOG.md`；
2. `cordis.patch.yml`（模型容量/凭证）；
3. `src/host/fallback.js` + `projection.js` + `failures.js` + `ask.js`（回退主链）；
4. `src/host/probes.js` + `quota.js` + `process.js` + `campus.js`（探测/额度/启动）；
5. `src/host/tools/*.js` + `routes.js`（对外接口）；
6. `src/host/models.js` + `cordis.patch.yml` 的 19 模型/推理配置（模型选择器后端）；
7. `src/client/model-*.cjs` + `plugin.cjs`（模型选择器 UI 与生成方式）；
8. `docs/CODE-REVIEW.md`（F-01～F-15 修复证据与验证）。
