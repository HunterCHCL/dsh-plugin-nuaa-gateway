# NUAA 网关（19 模型 + 三标签模型菜单 + 询问式回退） · NUAA Gateway

DSH bundle `@local/dsh-nuaa-gateway`，当前版本 **2.18.1**，目标 DSH `^0.3.0-rc.2 || ^0.4.0-alpha.1`（覆盖 0.3.x 与 0.4.0-alpha.1+，含 0.4.0-rc.1；0.4.0-alpha.1 与 0.4.0-rc.1 宿主均已核对加载）。

一个 bundle 负责：

- **全部 19 个 NUAA 模型 + 显式网关拉取**：`cordis.patch.yml` 在 `llm-pi-ai` 中声明 `nuaa` provider（`https://token.nuaa.edu.cn/v1`），并由 `src/host/models.js` 维护同一份规范模型目录（DeepSeek / GLM / Kimi / MiniMax / MiMo / 混元 / StepFun，含带 `deepseek/` 前缀的别名）；新会话默认模型是 `nuaa/deepseek-flash`（最新 1214 Flash；`deepseek-v4.1-flash` 仍保留为可选模型）。模型选择页可显式「拉取模型」把网关新增模型合并进来；同一份补丁还声明了本机使用的 `aliyun` provider（不属 NUAA，但会被本 bundle 一起注册）。
- **三标签模型菜单**：**右键**输入框下方的校内/校外状态灯打开（左键仍是原行为：非校内时拉起 EasyConnect，其它状态刷新）；DSH 模型选单里不再追加自定义入口。弹窗分三页，三个页面的草稿共用一次保存：
  - **模型选择**：沿用原有按厂商分组、筛选、全选、清空、取消、保存；默认 19 个全部接入，至少保留一个。新增「拉取模型」按钮：显式请求网关 `GET /v1/models`，解析嵌套 `model_info`，把网关新增模型合并进列表（新模型默认不勾选；已在 DSH settings 中的自动勾选；网关未返回的保留并标记）；同时用网关 `display_name` 更新已拉取模型的显示名，保存后 DSH 模型目录使用新名称。拉取只更新本页列表/草稿，点保存后才通过 DSH 官方设置 API 写入 `llm-pi-ai.providers.nuaa.models`；未勾选的模型会从 NUAA 模型选单移除，正在用它的会话需切回其它模型。
  - **模型计价**：「本地监测推断」捕获每次 NUAA 请求的 `usage` token（未缓存输入、缓存读取/命中、缓存写入、输出含思考）与 `/v1/me` 的 `budget_spent` 增量，按模型、按本地日期与模型时段（高峰/平时/全天）用带非负约束的最小二乘反推各类 token 的真实单价，用有效价 SVG 柱状图与按时段单价表展示（含样本数、相对基准倍率、残差、欠定提示）。顶部所选模型的时段按钮与基准价快照每行的「高峰时段」文字可点击打开独立**时段调整**页：周一到周日多选、每天多个起止时段（24 小时钟表选择器，结束可为 `24:00`）、统一高峰倍率（>1，默认 2）、复制到其它已选星期、恢复默认与保存。规则只影响本机推断分桶与记录时段说明，**不改变网关实际计费，以 `/v1/me` 实扣为准**；保存后旧规则下观测不再参与新推断并在报告 `skippedStaleSchedules` 中提示，恢复默认后重新可用。**推断价不是账单、只在短期有效，以 `/v1/me` 实扣为准**；共享同一 Key 的其它客户端、失败计费、6 位小数舍入与动态折扣会影响结果。默认仅内存保存最近 14 天/2000 条观测，插件行可选 `usageStorePath` 才会写本地 JSON（不含 prompt/响应/Key）；自定义时段规则默认写入 `<DSH_PROFILE_DIR>/nuaa-gateway-price-schedules.json`（可用 `priceScheduleStorePath` 覆盖，`false` 仅内存），不含 prompt/响应/Key。推断表每行可点「记录价格」，把该时段单价写入可编辑的「已记录的价格」表；该表支持新增/删除/编辑模型、时段名称、时段说明、四项单价与备注，同一模型可保存多个时段的不同价格，整表经 `POST /api/nuaa-gateway/prices` 原子保存；默认仅内存，插件行可选 `priceStorePath` 写本地 JSON（不含 prompt/响应/Key）。原本地费用试算已移除；最下方保留只读的 2026-12-14 基准价快照（不含动态折扣）。
  - **模型设置**：可选 provider 级默认思考档位（七档；DSH 当前只支持 provider 级默认，作用于全部 NUAA 模型，会话里显式选择会覆盖），并逐个修改已接入模型的上下文长度 `contextWindow` 与最大输出 `maxTokens`；带范围校验、行内错误、搜索与恢复默认。新增「拉取模型设置」按钮：把网关标称 `context_window` / `max_tokens` 填入已接入且未锁定的模型（未锁定草稿直接覆盖并提示；`max_tokens >= context_window` 时钳制为 `context_window - 1`，并按 `GATEWAY_MAX_COMPLETION_TOKENS = 393216` 与模型 `limits` 再钳制）；未保存前不写 DSH。每个模型可加「设置锁」：锁定后拉取设置/恢复全部默认/行内恢复默认不覆盖它，仍可手动编辑。保存走同一 `settings.mutate`，保留其它手工字段、自定义模型和其它 provider。设置锁与拉取到的模型名称默认持久化到 profile 目录的 `nuaa-gateway-model-locks.json`（可用插件行 `modelLockStorePath` 覆盖路径，`false` 关闭持久化）。DSH 启动完成后（延迟约 1 秒，不在插件 `apply` 启动路径内）插件会把 profile 中已保存的超限 `maxTokens` 自动钳制到硬顶/上下文以下（保留其它字段，带 revision），`llm/stream` 还有一次运行时兜底。
- **思考档位**：19 个模型全部声明 DSH 0.3.0-rc.2 与 0.4.0-alpha.1 都能识别的 7 档 `reasoningEfforts`（`off/minimal/low/medium/high/xhigh/max`），provider 初始默认 `reasoning: high`；在 DSH 模型选单的「推理等级」中选择，或在「模型设置」页修改 provider 默认档位。`off` 会通过 `thinking.type=disabled` 关闭思考。按单个模型分别设置默认思考档位不是 DSH 当前 schema 的可用字段，本插件没有伪造这种配置。
- **询问式回退**：监听 `llm/stream`，只在 `provider === 'nuaa'` 且还没输出任何内容时失败才先原路重试；仍失败才通过页面弹窗询问是否改用 `deepseek-official/deepseek-flash`。
  - 主路由最多 3 次尝试（退避 400 / 1200 ms），只重试 `TRANSPORT / SERVER / RATE_LIMIT / EMPTY_RESPONSE / TIMEOUT / NETWORK / UNKNOWN`。
  - 483 且校内探测说可达时按 1.5s / 3s / 6s 额外重试；确认校外后直接进入回退询问。
  - `IMAGE_OFFLOAD_REQUIRED`、`CONTEXT_WINDOW_EXCEEDED` 等 DSH 自愈类失败**原样上抛**，由 DSH 的图片卸载 / 溢出压缩处理。
  - 页面没连接时 3 秒自动回退；弹窗已出现后 60 秒自动回退；用户取消则本轮以 `NUAA_FALLBACK_DECLINED` 结束，不消耗官方额度。
  - “30 分钟内不再问”按 **sessionId** 记在 Host（`stickyFallback` Map）和页面（sessionStorage 每会话键）中。
  - 多个会话并发失败时，`pendingAsks` 按 ask id 保存，页面依次处理，不再互相覆盖或静默提前回退。
- **五个工具**：`nuaa_gateway_health`、`nuaa_gateway_route`、`nuaa_campus_status`、`nuaa_campus_diag`、`nuaa_campus_connect`。
- **校园网/额度状态灯**：`conversation.input.left` 槽位中的胶囊。圆点=校园网状态；迷你条+百分比=24h 周期额度余量；悬停显示 HTTP 状态、EasyConnect 安装/运行状态与额度明细（来自 `GET /v1/me`，1 个接口单位 = 网页 100 算力值）。没 Key 或额度失败时退回「圆点 + 状态文字」。探测本身有硬上限（HTTPS 单次 3s、DNS 3s，完整超时不重试；DNS/探测/额度并发），不可达时约 3s 出结论，左键拉起 EasyConnect 也不再等额度查询。

## 关键配置与限制

`cordis.patch.yml` 中模型必须保持：

```text
# 4 个指定模型（2026-12-14 用户要求）使用目录标称值：
#   deepseek-flash
#   deepseek-v4-pro-0813
#   deepseek/deepseek-v4-pro-0813
#   deepseek/deepseek-v4.1-flash
contextWindow = 1024000（上述 4 个模型）
contextWindow = min(目录 context_window, 272144)   # 其它模型
maxTokens     = min(目录 max_tokens, 131072)
input         = [text] 或 [text, image]（DSH 当前只接受这两种）
```

原因：`deepseek-v4.1-flash` 实测网关把「输入 tokens + max_tokens」合并限制在 **272144**；DSH 0.3.x 的自动压缩阈值按 `contextWindow` 计算，直接写目录里的 1M 会让它约 80 万 token 才压缩，而输入超过约 141072 就会被网关拒绝。当前默认模型 `deepseek-flash` 为 `contextWindow: 1024000`、`maxTokens: 131072`；`deepseek-v4.1-flash` 仍保守声明 `contextWindow: 272144`、`maxTokens: 131072`。2026-12-14 按用户要求，把目录标称 1.02M 的 `deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 的 `contextWindow` 放宽到 **1024000**；这四个模型的实际网关合计硬顶尚未逐模型实测（若请求报 `CONTEXT_WINDOW_EXCEEDED` 要再评估），`maxTokens` 仍统一按 `min(目录 max_tokens, 131072)`，没有跟随放宽。其它模型仍是 `min(目录 context_window, 272144)` 保守封顶；目录更小的模型（如 `kimi-k2.7-code-highspeed` = 256000）沿用标称值。2026-12-25 用户反馈的 `Range of max_completion_tokens should be [1, 393216]` 进一步说明部分网关路由的硬顶低于目录标称，插件已用 `GATEWAY_MAX_COMPLETION_TOKENS = 393216` 收紧设置上限并自动修复 profile 中已保存的超限 `maxTokens`。改这组数值前请同步 `src/host/constants.js`（`GATEWAY_TOTAL_LIMIT` / `GATEWAY_LARGE_CONTEXT_LIMIT` / `GATEWAY_OUTPUT_TOKEN_CAP` / `GATEWAY_MAX_COMPLETION_TOKENS`）、`src/host/models.js`（含 `NUAA_LARGE_CONTEXT_MODEL_IDS`）、`cordis.patch.yml`、`test/cases/config.mjs`、`docs/ARCHITECTURE.md` 和 `CHANGELOG.md`。

`cordis.patch.yml` **不含任何明文令牌**。Key 的来源：

- 模型调用：`llm-pi-ai` provider 的 `apiKeyEnv: NUAA_GATEWAY_KEY`（DSH 凭证服务 / 环境变量）；
- 额度查询：插件行 `config.apiKeyEnv`（同上）；也可在插件行写 `config.apiKey`，但它只影响额度查询，不会替模型调用鉴权；
- 换 Key：改凭证服务或用户环境变量。环境变量方式必须重启 DSH；凭证服务方式下一次请求生效。

`easyConnectPath` 是插件行可选配置（由用户在 profile 中设置），供状态灯和 `nuaa_campus_connect` 共同使用；`nuaa_campus_connect` **不接受模型传入的任意路径**。未设置时使用 `C:\\Program Files (x86)\\Sangfor\\SSL\\EasyConnect\\EasyConnect.exe`。

`usageStorePath` 是插件行可选配置：设置后把本地用量观测（时间、模型 id、各类 token 数、`budget_spent` 增量；不含 prompt/响应/Key）以 JSON 保存到该文件并在启动时载入；未设置时只在内存保留最近 14 天、最多 2000 条，插件重载/DSH 重启后清空。`/api/nuaa-gateway/usage` 只返回当前报告，额度读取由 meter 在 NUAA 请求后异步完成。

`priceStorePath` 是插件行可选配置：设置后把「已记录的价格」表（模型 id、时段名称/说明、四项单价、备注与更新时间；不含 prompt/响应/Key）以 JSON 原子保存到该文件并在启动时载入；未设置时只在内存中，插件重载/DSH 重启后清空。`GET /api/nuaa-gateway/prices` 读取当前表，`POST` 以 `{entries:[...]}` 原子替换整表（校验失败返回 400 且不覆盖旧表）。价格表是用户记录，不是账单；实际以 `/v1/me` 为准。

`priceScheduleStorePath` 是插件行可选配置：未配置时把模型计价页保存的自定义高峰时段规则（模型 id、倍率、星期/起止时间与更新时间；不含 prompt/响应/Key）默认以 JSON 原子写入 `<DSH_PROFILE_DIR>/nuaa-gateway-price-schedules.json`（`DSH_PROFILE_DIR` 未设置时回退 `~/.dsh/nuaa-gateway-price-schedules.json`）；设置后使用指定路径；设为 `false` 则仅当前 DSH 运行期内存。`GET /api/nuaa-gateway/schedules` 返回 19 个模型的默认/自定义/生效规则，`POST` 以 `{model, schedule}` 替换单个模型（`schedule:null` 恢复默认；非法返回 400 且不覆盖旧规则）。规则只影响本机推断，不改变网关实际计费。

`modelLockStorePath` 是插件行可选配置：未配置时默认保存到 `<DSH_PROFILE_DIR>/nuaa-gateway-model-locks.json`（`DSH_PROFILE_DIR` 未设置时回退 `~/.dsh/nuaa-gateway-model-locks.json`）；设置后使用指定路径；设为 `false` 则关闭持久化、只在当前 DSH 运行期内存中保留。文件以 JSON 原子保存逐模型「设置锁」的模型 id 列表与**最近拉取的模型名称**（`names` 映射及 `namesUpdatedAt`），启动时载入。锁只阻止拉取设置/恢复默认的自动替换，不禁止手动编辑；锁文件不含 prompt/响应/Key。启动时 `createGatewayCatalog` 会用文件里的名称，不再直接使用硬编码名称；读取 `/models` 时还会从 DSH settings 中 `providers.nuaa.models[].name` 回填尚未在锁文件中的名称（不覆盖锁文件或本次网关返回的名称）。升级后若锁文件尚不存在，已保存到 DSH settings 的名称会立即回填；点一次「拉取模型」后会把全部有效名称写入默认锁文件。

设置环境变量的例子（设置后重启 DSH）：

```powershell
[Environment]::SetEnvironmentVariable('NUAA_GATEWAY_KEY','sk-你的令牌','User')
```

## 文件结构（按功能拆分）

```text
index.js                         DSH Host 入口，只 re-export apply/inject/__testing
src/host/
  plugin.js                      注册 llm/stream、路由、工具
  constants.js                   网关/模型/重试/缓存常量
  state.js                       模块级状态（pendingAsks、sticky、缓存、lastFallback）
  failures.js                    失败分类/中文解释/自愈 code 判断
  abort.js                       AbortSignal 与可取消等待
  projection.js                  跨 provider 历史投影（fallbackOptionsFor 等）
  ask.js                         pendingAsks Map（按 id）、3s 未领取 / 队首 60s 计时、sticky 结算
  probes.js                      DNS / HTTPS 探测、resolvePaths、诊断建议
  process.js                     EasyConnect 检测与安全 spawn
  quota.js                       Key 解析、/v1/me、额度格式化、缓存
  campus.js                      校园状态缓存、状态灯点击启动 EasyConnect
  health.js                      routingFacts、probeGateway
  models.js                      19 模型规范目录、动态目录合并读写、暴露选择、逐模型上限/默认档位 settings 读写、revision 校验
  gateway-catalog.js             显式 /v1/models 拉取、嵌套 model_info 解析与运行期目录覆盖
  model-locks.js                 逐模型设置锁校验、整表替换与可选 JSON 存储
  pricing.js                     19 模型本地基准价快照（CNY/百万 tokens）与估算纯函数
  price-inference.js             时段判定、非负最小二乘单价反推、按日期+时段分桶
  price-schedules.js             逐模型高峰时段规则校验/签名/覆盖与可选 JSON 持久化
  usage.js                       捕获 usage chunk、配对 /v1/me 额度增量、可选 JSON 存储
  price-book.js                  本地记录的各时段价格表校验、整表替换与可选 JSON 存储
  fallback.js                    attemptOnce、withFallback 状态机
  tools/{gateway-tools,campus-tools,index}.js 五个工具的注册、schema、render、execute
  routes.js                      八条 connection.fetch 路由（ask/campus/models/models fetch+models locks/usage/prices/schedules）
  testing.js                     测试用 __testing 聚合导出
src/client/
  constants.cjs                  路径、轮询间隔、静音键前缀、模型选择器事件名
  utils.cjs                      按会话静音、颜色/标签辅助
  fallback-gate.cjs              多 ask 队列弹窗
  campus-chip.cjs                输入框状态灯
  model-settings.cjs             模型分组/筛选/切换、HTTP 配置保存、网关拉取/锁读写与事件 helper
  model-pricing.cjs              价格数字与时段标签 helper
  model-price-book.cjs           已记录价格表草稿/校验、记录推断价、读写 prices 路由 helper
  model-usage.cjs                本地用量/推断价展示 helper、SVG 柱高归一化、usage 路由读取
  model-schedule.cjs             高峰时段编辑草稿/校验/摘要与 schedules HTTP helper
  model-clock.cjs                24 小时钟表选择器 helper 与纯渲染
  model-preferences.cjs          设置草稿、范围/交叉校验、目录合并/标称应用与锁集合 helper
  model-styles.cjs               DSH 主题变量样式（三标签弹窗、可编辑价格表、设置行）
  model-picker.cjs               三标签模型弹窗（选择 / 计价 / 设置 + 计价页时段调整独立页；右键状态灯打开）
  plugin.cjs                     slot 注册（三个）
client.js                        **生成物**：由 scripts/build-client.mjs 打包 src/client/*.cjs
cordis.patch.yml                 路由（llm-pi-ai、aliyun）、默认模型、插件行
scripts/build-client.mjs         零依赖 Client 打包器
scripts/build.mjs                重建 ../dist/<artifact.dir> + zip；构建前会重新生成 client.js
test/smoke.mjs                   测试入口（导入 test/cases/*）
test/cases/*.mjs                 按功能拆分的回归测试（含 models.mjs、usage.mjs、price-book.mjs、catalog.mjs、price-schedules.mjs）
test/fixtures/host.mjs           假 Host/假 ctx.llm 夹具
test/support.mjs + test/support/yaml.mjs  check 运行器、YAML 子集解析器
docs/                            架构、评审、部署、交接、工作日志、指南
AGENTS.md                        给后续 agent 的工作约定（先读）
```

> **不要直接改 `client.js`**：编辑 `src/client/*.cjs` 后运行 `npm run build:client`。生成物有标记；`test/cases/client.mjs` 会校验它与源码一致。

## 开发与验证

需要 Node 20+（本机用 Node 24 验证）。

```powershell
npm test                                  # 等价于 node test/smoke.mjs；默认完全离线
$env:SMOKE_LIVE='1'; npm test             # 额外打真实 /v1/me 和 /v1/models（需要 NUAA_GATEWAY_KEY）
npm run build:client                      # 从 src/client/*.cjs 生成 client.js
node scripts/build.mjs --dry-run          # 只看构建计划，不写盘
node scripts/build.mjs                    # 重新生成 client.js + 重建 ../dist + zip（会用到 vendor 安装器）
```

想确认 NUAA 接口实际接受哪些模型参数，可在设置 `NUAA_GATEWAY_KEY` 后运行 `node scripts/nuaa-api-probe.mjs`：它会请求真实 `/v1/models` 并发送若干条极短的 chat 请求，探测 `reasoning_effort`、`thinking.type`、`temperature`、`top_p` 是否被接受。HTTP 200 只表示请求被接受，不代表参数生效。要判断思考档位是否真的改变行为，再跑 `node scripts/nuaa-reasoning-probe.mjs`：固定题目与 `temperature: 0`，每个条件重复 3 次，比较 `reasoning_tokens` 分布，并带一个非法值 `bogus` 作为对照（`NUAA_PROBE_EFFORTS` 可改为 `none,minimal,low,medium,high,xhigh,ultra,max` 或其中几个）。已实测（`deepseek-v4.1-flash`）：非法 `reasoning_effort` 返回 400 并列出合法枚举 `none, minimal, low, medium, high, xhigh, ultra, max`；`thinking.type=disabled` 时 3/3 次 `reasoning_tokens=0`；low/medium/high 的均值是 54.7/58.0/63.3，但每组仅 3 次且区间重叠，尚不能确认档位排序。
想看 API 是否暴露可用于模型指纹的字段，运行 `node scripts/nuaa-fingerprint-probe.mjs`：探测目标模型的 `model_info`、单模型详情接口是否存在，以及 chat 响应的 `model`、`system_fingerprint`、`id`、响应头、`usage` 细项和 `logprobs` 是否可用。已实测：`logprobs` 可用，无 `system_fingerprint`、无单模型详情接口（404）；请求 `deepseek-v4.1-flash` 时响应里的 `model` 是 `deepseek/deepseek-flash`，与请求别名不一致。要比较几个别名是否同源，可运行 `node scripts/nuaa-fingerprint-compare.mjs`（固定探针 + `temperature:0` + 相同的 `logprobs`，看 `response.model`、答案和概率签名是否一致；`NUAA_PROBE_THINKING` 可改 `enabled|disabled|none`）。已做对照：三个别名分别返回 `deepseek/deepseek-flash`、`Deepseek-V4.1-Flash1017`、`deepseek-v4.1-flash-1017`；thinking disabled 时 `deepseek-v4.1-flash` 的 logprobs 退化为 0/−9999，enabled 时恢复真实分布并出现 reasoning；`deepseek/deepseek-v4.1-flash` 在两种模式下均无 reasoning 且结果一致；`deepseek-flash` 出 reasoning 但重复仍波动。三者路由/响应模型不同，但不能据此证明权重身份。

测试按功能拆分在 `test/cases/*`：核心/失败分类、凭证与额度、补丁配置、模型目录与可见性、Host 注册面、回退状态机、pending ask、Client bundle、本地用量监测与真实单价推断、清单与构建、可选真实网关。所有 `check` 都会 `await`；默认测试不访问外网（额度传输与用量配对用 `127.0.0.1` 的本地 HTTP 服务验证）。旧的「找不到 `js-yaml` 就跳过 YAML 断言」已删除，改用自带的小型 YAML 子集解析器。

当前离线回归为 **147 passed / 0 failed**；其中 `test/cases/client.mjs` 用极简 React hooks 桩渲染三标签弹窗、切换、用量图表/时段表、价格表记录/编辑/保存、高峰时段独立编辑页（星期、钟表选择、保存/恢复默认与 Escape 层级）、网关拉取/设置锁、校验与保存 payload（无 DOM，不等于真实浏览器验收）；`test/cases/models.mjs` 覆盖 393216 硬顶、超限保存拒绝、启动自动修复、`llm/stream` 前置监听与运行时超限钳制；`test/cases/catalog.mjs` 用 127.0.0.1 假 `/v1/models` 覆盖目录拉取/合并/缺失、动态模型保存、设置锁文件/路由与 Client helper；`test/cases/price-schedules.mjs` 覆盖规则校验/签名、文件与路由、`priceScheduleStorePath` 跨实例、自定义推断分桶、旧规则观测跳过与 Client helper；`test/cases/usage.mjs` 用合成观测与 127.0.0.1 假 `/v1/me` 覆盖 NNLS 推断、欠定/噪声、配对/重置/混合模型与文件存储；`test/cases/price-book.mjs` 覆盖价格表校验、HTTP、文件往返与 Client helper。

## 回退规则速查

| 情况 | 行为 |
|---|---|
| 非 `nuaa` 请求 / 自我探测 / 本插件重试 | 原样透传 |
| 零输出前失败且 code 可重试 | 同路由最多 3 次尝试，退避 400/1200ms |
| `AUTH`、`INVALID_REQUEST` 等非可重试 code | 不重试，进入询问/回退 |
| 483 且 `confirmOffCampus()` 判定校内可达 | 额外 1.5s/3s/6s 重试；仍失败再询问 |
| `CONTEXT_WINDOW_EXCEEDED` / `IMAGE_OFFLOAD_REQUIRED` | **原样上抛**，交 DSH 自愈 |
| 已有正文/推理/工具增量后失败 | 不重试、不回退，透传原 finish |
| 询问超时（未领取 3s / 已领取 60s） | 自动改用官方 |
| 用户取消 | `finish` error `NUAA_FALLBACK_DECLINED`，本轮结束 |
| 官方回退仍失败 | 可重试的可再试一次；历史拒绝先改纯文本；最终 `FALLBACK_FAILED`（含两边失败原因） |

回退时会把 assistant 的 `reasoning` 块去掉、修补孤儿 tool 结果、保留 assistant `source.provider/model` 但去掉 `replayState`，并把切换通知追加到 `options.system`；DSH 的 DeepSeek 官方适配器会把它与历史 system prompt 合并（见 `docs/ARCHITECTURE.md`）。

## 文档索引

- [`docs/ARCHITECTURE.md`](docs/ARCHITECTURE.md)：模块边界、数据流、状态机、DSH 0.3.0-rc.2 / 0.4.0-alpha.1 契约核对。
- [`docs/NUAA-API-FINDINGS.md`](docs/NUAA-API-FINDINGS.md)：NUAA API 实测结论（模型目录 / 价格 / 用量计费 / 思考档位 / 模型指纹），实现前先读。
- [`docs/CODE-REVIEW.md`](docs/CODE-REVIEW.md)：F-01～F-15 的审查结论、修复位置与回归测试。
- [`docs/HANDOFF.md`](docs/HANDOFF.md)：当前状态、未验证边界、下一轮从哪里接着做。
- [`docs/WORKLOG.md`](docs/WORKLOG.md)：按时间追加的工作日志。
- [`AGENTS.md`](AGENTS.md)：多轮/跨会话协作时必须遵守的约定。
- [`DEPLOY.md`](DEPLOY.md)：安装部署与排障。
- [`docs/API-KEY-GUIDE.md`](docs/API-KEY-GUIDE.md)：领取 Key、验证与接入其他客户端。
- [`docs/MULTIMODAL-NOTICE.md`](docs/MULTIMODAL-NOTICE.md)：可转发的多模态说明稿。
- [`CHANGELOG.md`](CHANGELOG.md)：版本变更。

## 安全提醒

- Key 是个人凭证，不要放进补丁、截图或群聊；分发目录前确认 `cordis.patch.yml` 中没有 `sk-…`。
- 八条本地 HTTP 路由（`ask`、`campus`、`models`、`models/fetch`、`models/locks`、`usage`、`prices`、`schedules`）依赖 DSH 的 owner-only exact Fetch route 与认证/信任栅栏；插件自身不额外加鉴权，不要把 DSH `/api` 暴露到不可信网络。
- `nuaa_campus_connect` 只接受 `timeoutMs`；EasyConnect 路径来自用户配置，不来自模型参数。
- `install.ps1` 的 `-Key` 会进入 PowerShell 历史；不要在共享机器上这样传。
