# NUAA 网关插件 · 部署文档

- 插件名：`@local/dsh-nuaa-gateway`，版本 **2.18.1**
- 目标 DSH：`^0.3.0-rc.2 || ^0.4.0-alpha.1`（`package.json` 的 `engines.dsh`；0.4.0-alpha.1 与 0.4.0-rc.1 宿主均验证加载，0.3.x 兼容范围保留）
- 形态：DSH bundle = 补丁 + Host 插件（`src/host/*`）+ Client 插件（源码 `src/client/*`，`client.js` 为生成物）
- 作用：19 个 NUAA 模型 + 思考档位 + 模型可见性选择器、零输出失败的原路重试 + 询问式回退、5 个诊断/校园工具、输入框校园状态/额度灯

> 本文已按 2.18.0 更新。旧文档里的 `Authorization: !!js` 头、`maxTokens: 262144`、`1,000,000` 有效上下文、“四个工具”、或“nuaa 只有 deepseek-v4.1-flash、没有思考档位/选择器”的描述都已过期，请勿沿用。

## 1. 插件能力

### 1.1 路由与额度

`cordis.patch.yml` 覆盖：

| 配置 | 内容 |
|---|---|
| `llm-pi-ai` → `providers.nuaa` | `baseURL=https://token.nuaa.edu.cn/v1`，`apiKeyEnv: NUAA_GATEWAY_KEY`，`compat.thinkingFormat: deepseek`，`compat.maxTokensField: max_completion_tokens` |
| 模型目录 | **19 个 NUAA 模型**（DeepSeek 5、GLM 4、Kimi 3、MiniMax 2、MiMo 2、混元 1、StepFun 2）；`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 的 `contextWindow = 1024000`（目录标称，未逐模型实测），其它模型为 `min(目录 context_window, 272144)`；`maxTokens = min(目录 max_tokens, 131072)`；`input` 仅为 `[text]` 或 `[text, image]`；`reasoningEfforts` 7 档 |
| 默认模型 | `deepseek-flash`：`contextWindow: 1024000`，`maxTokens: 131072`，`input: [text, image]`；新会话的 `agent-default-model` 也是 `nuaa / deepseek-flash`；`deepseek-v4.1-flash` 仍作为 `contextWindow: 272144`、`maxTokens: 131072` 的可选模型保留（profile 自己的默认模型若最后应用会覆盖它） |
| 推理默认 | `providers.nuaa.reasoning: high`；`off` 经 `thinking.type=disabled` 关闭思考，其余档位用 `thinking.type=enabled` + `reasoning_effort` |
| `insert nuaa-gateway` | `config.apiKeyEnv: NUAA_GATEWAY_KEY`，可选 `easyConnectPath`、`usageStorePath`、`priceStorePath`、`priceScheduleStorePath`、`modelLockStorePath`（后两者默认写入 `<DSH_PROFILE_DIR>/nuaa-gateway-*.json`；`false` 关闭持久化） |

限制说明：`deepseek-v4.1-flash` 实测网关把「输入 + max_tokens」合并限制在 **272144**。DSH 0.3.x 与 0.4.x（0.4.0-alpha.1 / 0.4.0-rc.1）的压缩阈值按 `contextWindow` 计算：写 1,000,000 会让压缩约 80 万 token 才触发，而输入超过约 141072 就会被网关拒绝；默认 `deepseek-v4.1-flash` 写 272144 后阈值约 75536，可先压缩再请求；默认模型 `deepseek-flash` 使用目录标称的 1024000（尚未逐模型实测合计上限，如遇超限请按需调小）。2026-12-14 按用户要求，`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 改为目录标称的 **1024000**；它们的网关实际合计硬顶尚未逐模型实测，`maxTokens` 仍封顶 131072。其它模型继续用 `min(目录 context_window, 272144)` 保守封顶；`kimi-k2.7-code-highspeed` 因目录标称 256000，取 256000。不要把 `deepseek-v4.1-flash` 放宽到目录里标称的 1,000,000。2026-12-25 起，`maxTokens`（含「拉取模型设置」写入值）还受 `GATEWAY_MAX_COMPLETION_TOKENS = 393216` 硬顶约束，profile 中已保存的超限值会在插件启动时自动钳制；网关部分路由的 `max_completion_tokens` 实际只接受 `[1, 393216]`。

补丁中还包含 `aliyun` provider 的一组模型（与 NUAA 路由无直接关系，但同属本 bundle 的补丁内容）。

### 1.2 回退

`llm/stream` 只拦 `provider === 'nuaa'` 的请求：

- 只有**零输出**（没有 `text-delta` / `reasoning-delta` / `tool-call-delta` / `block-end`）前的失败才会重试或询问；已输出后失败原样透传。
- 主路由最多 3 次尝试（400 / 1200 ms 退避），只重试 `TRANSPORT / SERVER / RATE_LIMIT / EMPTY_RESPONSE / TIMEOUT / NETWORK / UNKNOWN`；`AUTH`、`INVALID_REQUEST` 等不重试。
- 483 且 `confirmOffCampus()` 判定校内仍可达（刚连 VPN 的解析窗口）时额外按 1.5s / 3s / 6s 重试；确认校外不再重试。
- `IMAGE_OFFLOAD_REQUIRED` 与 `CONTEXT_WINDOW_EXCEEDED` **原样上抛**给 DSH 的图片卸载 / 溢出压缩自愈，不弹回退。
- 仍失败则询问页面：
  - 未连接页面：3 秒后自动回退；
  - 页面已领取：60 秒未回答自动回退；
  - `改用官方继续` / `改用官方（30 分钟内不再问）` / `取消本次回答`（`NUAA_FALLBACK_DECLINED`，不花官方额度）。
- 多个会话同时失败时，每个 ask 都有独立 id 与计时器；页面按顺序显示待处理的 ask，不会互相覆盖或静默提前回退。
- 回退目标 `deepseek-official/deepseek-flash` 也有两次尝试与 600 ms 退避；历史拒绝会先把历史压成纯文本再试一次；最终失败返回 `FALLBACK_FAILED`（带两边失败原因）。
- `options.signal` / `exec.signal` 被观察：用户取消等待/重试/工具轮询会尽快以 `aborted` 或 `error:'aborted'` 结束。

### 1.3 工具

| 工具 | 参数 | 作用 |
|---|---|---|
| `nuaa_gateway_health` | 无 | 通过 `ctx.llm.stream` 真探一次 NUAA（`maxTokens:96`，带 `__nuaaProbe` 绕过回退）；返回可用性、耗时、finish、注册路由、默认模型、最近回退、sticky 数量 |
| `nuaa_gateway_route` | `action: status｜prefer｜restore` | `status` 查路由；`prefer/restore` 通过 `sessionController.selectModel` 切当前会话并保存默认模型（`scope` 如实返回 `session+default` / `session`）。`agentDefaultModel` 服务缺席时返回 `ok:false` |
| `nuaa_campus_status` | 无 | `resolve4/resolve6/lookup` + 强制 IPv4 匿名 `GET /v1/models`：200/401→`campus`，483→`off-campus`，其余→`unreachable` |
| `nuaa_campus_diag` | 无 | 比较三条解析路径的 **IPv4** 集合；另报告 `resolve6`/`lookupV6`/`hasIPv6`；建议使用观测到的 IP，不再写死 `10.0.241.133`；null 字段已加入 schema |
| `nuaa_campus_connect` | `timeoutMs?`（0–180000，默认 0） | 已校内→`already`；否则启动 EasyConnect（固定/配置路径，**不接受 `path`**）；`timeoutMs=0` 启动后立即返回，>0 每 3s 探测直到超时；中途取消返回 `aborted` |

EasyConnect 不在默认位置时，在 profile 的插件行配置（用户填写，不是模型参数）：

```yaml
- id: nuaa-gateway
  name: '@local/dsh-nuaa-gateway'
  config:
    apiKeyEnv: NUAA_GATEWAY_KEY
    easyConnectPath: 'D:\Apps\EasyConnect\EasyConnect.exe'
```

### 1.4 三标签模型菜单、本地计价、模型设置与思考档位

- **入口与三标签**：**右键**输入框下方的校内/校外状态灯打开（左键仍是原行为：非校内时拉起 EasyConnect，其它状态刷新）；悬停提示末尾有「右键管理 NUAA 模型」。DSH 原生模型选单里不再追加「NUAA 模型 · 管理…」入口。弹窗有 **模型选择 / 模型计价 / 模型设置** 三页，共用取消/保存（保存中禁用）。
- **模型选择（第 1 页）**：沿用按厂商分组、筛选（名称/ID/vendor）、全选、清空、取消、保存；**默认 19 个全部接入**，至少保留一个。新增「拉取模型」：显式请求网关 `GET /v1/models`，解析 `model_info`（`display_name`/`vendor`/`context_window`/`max_tokens`/`input_modalities`），把网关新增模型合并进列表；新模型默认不勾选（已在 DSH settings 中的自动勾选）；网关未返回的模型保留并标记；已拉取的内置模型显示名更新为网关 `display_name`（保存后 DSH 模型目录使用新名称）。拉取不直接写 DSH，点保存后才通过 `settings.mutate` 把勾选的模型目录写回 `llm-pi-ai.providers.nuaa.models`，带 revision guard（另一个页面先保存时返回冲突并重读）。已有模型的自定义字段与用户自定义模型会保留；取消勾选的规范模型从目录移除后，已在使用它的会话需要切回其它模型。新模型目录快照只在当前插件运行期保留，重启后需再次拉取重新发现。
- **模型计价（第 2 页）**：顶部选择查看模型并可「刷新用量」。进入该页会读取 `GET /api/nuaa-gateway/usage`：把本地捕获的 NUAA `usage`（未缓存输入、缓存命中读取、缓存写入、输出含思考）与 `/v1/me` 的 `budget_spent` 增量配对成观测，按模型与本地日期/时段（高峰/平时/全天）用带非负约束的最小二乘反推 CNY 每百万 tokens 的真实单价；显示有效价 SVG 柱状图、按时段推断单价表（含相对基准倍率、样本数、残差、欠定/边界/不一致状态）、监测来源/基线/错误/未归属与跳过计数。**推断价不是账单；只在短期有效；共享 Key、失败计费、6 位小数舍入、峰谷/跨天调价与动态折扣都会影响结果，最终以 `/v1/me` 实扣为准。** 默认只存内存最近 14 天/2000 条；插件行 `usageStorePath` 可开启本地 JSON 持久化（只存时间、模型、token 数、额度增量，不存 prompt/响应/Key）。推断表每个时段行可点「记录价格」写入下方「已记录的价格」表；该表可新增/删除/编辑模型、时段、时段说明、四项单价与备注，支持同一模型多个时段不同价格，整表保存到 `POST /api/nuaa-gateway/prices`；默认仅内存，插件行 `priceStorePath` 可开启本地 JSON 持久化（不含 prompt/响应/Key）。原本地费用试算已移除；最下方保留 19 个模型的 **2026-12-14 基准价快照**（只读参考，CNY / 每 1M tokens，不含动态折扣，不是实际账单）。顶部所选模型的时段按钮与基准价快照每行「高峰时段」文字可点击打开独立**时段调整**页：周一至周日多选、每天多个起止时段（24 小时钟表选择器，结束可为 `24:00`）、统一高峰倍率（须大于 1，默认 2）、复制到其它已选星期、恢复默认与保存；规则仅影响本机推断分桶，不改变网关实际计费，保存后旧规则观测记为 `skippedStaleSchedules` 并在恢复默认后重新可用。自定义规则默认写入 `<DSH_PROFILE_DIR>/nuaa-gateway-price-schedules.json`（插件行 `priceScheduleStorePath` 覆盖路径，`false` 关闭持久化；不含 prompt/响应/Key）。
- **模型设置（第 3 页）**：provider 级「默认思考档位」可选七档，作用于所有 NUAA 模型（DSH 0.3.0-rc.2 与 0.4.0-alpha.1 只有 provider 的 `reasoning`，**不能按模型分别设默认档位**；会话里显式选档仍会覆盖它）。下面逐个已接入模型调整 `contextWindow` 与 `maxTokens`，上限受目录标称值约束且必须 `maxTokens < contextWindow`；带搜索、行内校验、单模型/全部恢复目录默认。新增「拉取模型设置」：把网关标称 `context_window`/`max_tokens` 填入已接入且未锁定的模型，未锁定草稿直接覆盖并提示，`max_tokens >= context_window` 时钳制为 `context_window - 1`；未保存前不写 DSH。每个模型可点「锁定/已锁定」：锁定后拉取设置、恢复全部默认和该行恢复默认都不覆盖它，但仍可手动编辑。锁与拉取到的模型名称默认保存在 `<DSH_PROFILE_DIR>/nuaa-gateway-model-locks.json`（字段 `ids` / `names`；可用插件行 `modelLockStorePath` 覆盖路径，`false` 关闭持久化）；启动时从文件及 DSH settings 已保存的 `providers.nuaa.models[].name` 回填名称。未接入模型需先在第 1 页勾选；保存只改目标字段，保留其它手工字段、自定义模型和其它 provider。
- **思考档位**：在 DSH 模型选单的「推理等级」（Effort）中选择 `Off / Minimal / Low / Medium / High / Xhigh / Max`，初始默认 `High`（可在第 3 页改 provider 默认）；`off` 发 `thinking.type=disabled`；其它档位发 `thinking.type=enabled` + `reasoning_effort=<对应值>`。网关还接受 `none`/`ultra`，但 DSH 当前 schema 没有这两个键，未暴露。

### 1.5 输入框状态灯

`conversation.input.left` 的胶囊：圆点（校园网）、迷你条 + 周期额度百分比、淡显状态字；悬停显示 HTTP 状态、EasyConnect 是否安装/在运行、`周期 814/1000（81.4%） · 临时 16,804 · 13:42 重置` 或额度失败原因。30s 轮询；Host 探测缓存 15s、额度缓存 60s（按 Key 哈希 + baseURL 作用域）。探测本身有硬上限（HTTPS 单次 3s、DNS 3s；**完整超时不重试**，只重试快速瞬时错误），DNS/探测/额度并发，不可达时约 3s 出结论。点击黄/红状态会 `POST /api/nuaa-gateway/campus {action:'connect'}`：启动 EasyConnect 只等探测、不等额度查询。

## 2. 前置条件

1. DSH Desktop Runtime **0.3.0-rc.2+ 或 0.4.0-alpha.1+**（`engines.dsh: ^0.3.0-rc.2 || ^0.4.0-alpha.1`；本机 0.4.0-alpha.1 已核对加载；0.3.x 兼容范围保留，本轮未重跑 0.3 宿主）。
2. 命令行有 `dsh`（桌面端自带 CLI 在 `<安装目录>/resources/runtime/cli/bin/dsh.cmd` 一类位置）。
3. Node.js 20+（本机验证用 Node 24）。
4. 一个有效的 NUAA 网关 `sk-…` Key。
5. 若要回退：本机已配置 `deepseek-official` 路由和官方 Key。
6. 校外自动拉起 EasyConnect：本机 Windows 安装了 EasyConnect 7.6.7.9 左右版本，或使用随包的 `vendor\\EasyConnectInstaller.exe`。

## 3. 安装

### 方式 A：一键脚本（Windows）

```powershell
cd D:\plugins\dsh-plugin-nuaa-gateway
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key "sk-你的令牌"
```

脚本：写入用户环境变量 `NUAA_GATEWAY_KEY` → 若未安装 EasyConnect 且有 `vendor\\EasyConnectInstaller.exe` 则尝试安装（先 `/S`，失败回退交互；需要时 UAC）→ `dsh plugin --profile desktop add <目录>`。
只想安装、稍后配 Key：去掉 `-Key`。用 web profile：`-Profile web`。

> `-Key` 会出现在 PowerShell 历史/进程命令行中；共享机器优先用设置环境变量或 DSH 凭证服务。

### 方式 B：命令行安装

```powershell
setx NUAA_GATEWAY_KEY "sk-你的令牌"     # 之后必须重启 DSH
dsh plugin --profile desktop add "D:\plugins\dsh-plugin-nuaa-gateway"
```

DSH 未加入 PATH 时用自带的 `dsh.cmd`。装完重启 DSH。

### 方式 C：界面安装

DSH → 设置 → 插件 → 添加插件 → 选 `dsh-plugin-nuaa-gateway` 目录。界面安装不会设置环境变量；请在“设置 → 模型/凭证”中保存 `NUAA_GATEWAY_KEY`。

## 4. 配置 Key

`cordis.patch.yml` 不含明文令牌：

- 模型调用读 `llm-pi-ai.providers.nuaa.apiKeyEnv`（`NUAA_GATEWAY_KEY`），由 DSH 凭证服务解析，fallback 到进程环境变量；
- 插件额度查询读插件行 `config.apiKeyEnv`（默认同变量）或 `config.apiKey`；后者**只影响额度查询**，不会给模型调用鉴权；
- 优先级（额度侧）：`config.apiKey` → 凭证服务 → 进程环境变量 → 空串；
- 凭证服务里保存的 Key 改完下一次请求生效；环境变量方式必须重启 DSH。

设置方法：设置 → 模型/凭证里保存 `NUAA_GATEWAY_KEY`；或 `setx NUAA_GATEWAY_KEY "sk-..."` / PowerShell `[Environment]::SetEnvironmentVariable('NUAA_GATEWAY_KEY','sk-...','User')`；或在已打开的终端设 `$env:NUAA_GATEWAY_KEY` 后从该终端启动 DSH。

## 5. 验证

1. 重启 DSH，新建会话，模型选择器应出现 **NUAA 网关 / DeepSeek V4.1 Flash (NUAA)**。
2. 让模型调用 `nuaa_gateway_health`，应返回 `ok=true` 和注册路由/默认模型（示例略）。
3. 调用 `nuaa_gateway_route {action:'status'}` 查看 `defaultProvider/defaultModel`。
4. 输入框工具行应出现校园/额度胶囊（不再有单独的「NUAA 模型」按钮）；悬停可看 HTTP 状态、EasyConnect 状态、额度明细与「右键管理 NUAA 模型」；右键胶囊应弹出三标签菜单，左键不应弹出；切到「模型计价」应有「本地监测推断」图表/时段表/刷新、可记录/编辑的「已记录的价格」表与下方的只读基准价快照（发了 NUAA 请求后才会产生观测；样本共线时显示「样本不足」），切到「模型设置」应有 provider 默认思考档位与逐模型上下文/最大输出输入。DSH 模型选单里不应再有「NUAA 模型 · 管理…」，但「模型」/「推理等级」两行仍显示为原生子项。
5. 仓库自测：`npm test`（离线，全绿再交付）；有 Key 时 `$env:SMOKE_LIVE='1'; npm test` 额外验证真实 `/v1/me` 和 `/v1/models` 中的 19 个内置模型。
6. 前端验证：打开会话确认弹窗/状态灯/选择器；若只改了 Client 源码，先 `npm run build:client` 再刷新/重载插件。

## 6. 常见问题

| 现象 | 处理 |
|---|---|
| `NO_ADAPTER: no adapter registered for provider "nuaa"` | 路由补丁未生效或热重载 bundle：重启 DSH；不要进行中热重载 |
| 模型选择器没有 NUAA / 默认仍是旧模型 | 检查插件启用、profile 自己的 `agent-default-model` 是否覆盖；必要时用 `nuaa_gateway_route` 的 `prefer` |
| 401/403 | Key 未设、拼错或过期；环境变量方式需重启 |
| 483 / 仅限校内访问 | 先看是否刚连 EasyConnect；看 `nuaa_campus_status` / `nuaa_campus_diag`；校外持续 483 需登录 VPN |
| 长会话突然要回退/报 `CONTEXT_WINDOW_EXCEEDED` | 检查 `cordis.patch.yml` 的 nuaa 模型：默认 `deepseek-flash` 应为 `contextWindow: 1024000`、`maxTokens: 131072`；`deepseek-v4.1-flash` 应仍是 `contextWindow: 272144`、`maxTokens: 131072`；4 个 1.02M 例外（`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash`）为 `1024000 / 131072`，它们若报超限需重新核实实际硬顶；其它模型按 `min(目录...,272144)` 封顶，较小标称值沿用目录值。不要手改回 1M |
| 模型选单里 NUAA 模型不全或没有 | 右键输入框下方的校园状态灯打开选择器，确认勾选并保存；至少留一个；看是否有 profile/用户层覆盖 `providers.nuaa.models` |
| 没有看到思考档位 | 新会话/新模型选择后查看 DSH 模型选单的「推理等级」；当前 7 档且默认 High。`none`/`ultra` 是网关枚举，不是 DSH 档位 |
| 模型设置里为什么没有「每个模型单独的默认思考档位」 | DSH 0.3.0-rc.2 与 0.4.0-alpha.1 的 llm-pi-ai model schema 只有 `contextWindow/maxTokens/input/reasoningEfforts/compat`，默认档位只有 provider 级 `reasoning`；本插件的设置对全部 NUAA 模型共用该值。会话显式档位和模型选单的「推理等级」仍可分别选择 |
| 模型设置保存后模型选单/上下文没变化 | 先确认会话说用的是刚保存的模型且没有另一个页面 revision 冲突（会提示并重载）；重新打开模型选单/新会话再检查。当前未在真实 profile 上做过端到端验收，若异常请记录 DSH 版本与设置值 |
| 取消某个模型后旧会话调用报 UNKNOWN_MODEL | 该模型已被移出 NUAA 目录；在当前会话切到保留的模型，或在选择器里重新勾选它 |
| `AuthenticationError` 或 host 进程退出（旧版 EasyConnect spawn） | 2.8.0 已为 spawn 加异步 `error` 监听并返回 `spawn-failed`；先升级；再检查路径存在/权限/杀软 |
| EasyConnect 不在默认位置 | 配置插件行 `easyConnectPath`（见 1.3），不要使用旧文档里的 `path` 工具参数（已删除） |
| 回退时未看到弹窗 | 页面未连接（3s 自动回退），或 Client 未加载；可在设置中重载/重启；Host sticky 只在同会话静默 30 分钟，页面静音按会话保存 |
| `FALLBACK_FAILED` | 两路都不可用，看 message 里两边失败原因；检查官方账号/额度/网络 |
| 解析诊断说 IPv6 存在 | 见工具输出的动态建议：只有确认 fetch 优先走 IPv6 导致 483 时才临时在 hosts 固定校内 IPv4，并在离开校园/VPN 后删除 |

### 关于 hosts 固定

仅在诊断确认「IPv4 路径一致但 AAAA 存在，且模型调用仍 483」或「IPv4 解析不一致」时考虑；固定为当前 `resolve4` 返回的地址。离开校园网/校 VPN 后必须删除，否则域名会指向不可达的内网地址。不要照抄旧文档写死的 `10.0.241.133`。

## 7. 卸载 / 停用

- 设置 → 插件禁用 `@local/dsh-nuaa-gateway`（同时失去路由、回退、工具与状态灯）；或
- `dsh plugin --profile desktop remove @local/dsh-nuaa-gateway`
- 还原默认模型：调用 `nuaa_gateway_route {action:'restore'}`，或在 profile 补丁里改回 `agent-default-model`。

## 8. 开发与构建（给维护者）

```powershell
npm test                       # 离线测试（按功能拆分在 test/cases）
npm run build:client           # 修改 src/client/*.cjs 后必须执行
node scripts/build.mjs --dry-run
node scripts/build.mjs         # 重新生成 client.js、复制到 ../dist/dsh-plugin-nuaa-gateway、打 zip
```

`client.js` 是生成物，不能手改；测试 `test/cases/client.mjs` 会验证它与 `renderClientBundle()` 一致。构建脚本会抢救 `dist/.../vendor` 里除 README 外的第三方文件并在重铺后放回。产物名来自 `package.json` 的 `dsh.artifact.dir`，不是包名末段。

## 9. 安全与合规

1. Token 是个人凭证；不要提交 `sk-…` 或把带明文 Key 的目录/zip 分享出去；
2. 分发前自查 `cordis.patch.yml` 与 README/DEPLOY 中是否出现 `sk-…`；
3. EasyConnect 安装器是第三方文件，使用前确认来源与许可；不需要时可移除 `vendor/EasyConnectInstaller.exe` 并从 `files` 中去掉 `vendor`；
4. 本地 HTTP 路由（ask/campus/models）依赖 DSH 的认证和 owner-only 限制，不要把 DSH `/api` 暴露到不可信网络；
5. 遵守 NUAA 网关和校园网使用条款。

## 10. 更多文档

- `docs/ARCHITECTURE.md`：19 模型目录、模型选择器、思考档位、状态机与 DSH 0.3.0-rc.2 / 0.4.0-alpha.1 契约
- `docs/CODE-REVIEW.md`：F-01～F-15 审查与修复状态
- `docs/HANDOFF.md`：交接状态与未完成事项
- `docs/WORKLOG.md`：工作日志
- `AGENTS.md`：后续 agent 的约定
- `docs/API-KEY-GUIDE.md` / `docs/MULTIMODAL-NOTICE.md`：领 Key 与多模态说明
