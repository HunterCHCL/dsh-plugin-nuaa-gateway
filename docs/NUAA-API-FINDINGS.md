# NUAA 网关 API 实测结论（实现参考）

> 实测日期：2026-12-14（Asia/Shanghai）。对象：`https://token.nuaa.edu.cn/v1`，使用个人 `NUAA_GATEWAY_KEY`。
> 这份文档给后续「用量统计 / 计价 / 模型目录 / 思考档位 / 模型指纹」的实现会话看：先看这里的事实和边界，再去改代码。
> 本文不记录任何 Key。价格、模型目录、额度都会变，落地前重新请求一次 API 校验。
> 2.12.0 已落地：DSH 插件「模型计价」页使用本文件的 2026-12-14 基准价快照做本地试算（`src/host/pricing.js`）；它不读取实时 `discounts`、不含动态倍率，实际扣费仍以 `/v1/me` 为准。再次对照实时 `/v1/models` 的 19 项 base tiers 无差异。2.14.0 起该页还会本地捕获 DSH `usage` chunk，与 `/v1/me` 的 `budget_spent` 增量配对后按模型/本地日期/schedule 时段反推 token 单价（`src/host/usage.js`、`src/host/price-inference.js`）；这是短期观测推断，不是账单，也没有用真实 Key 在真实扣费下验证。2.15.0 移除本地试算，新增可从推断表一键记录并手动编辑的本地价格表（`src/host/price-book.js`、`/api/nuaa-gateway/prices`，可选 `priceStorePath` 持久化）；它只是用户记录，仍以 `/v1/me` 为准。2.16.0 起模型选择/设置页可显式「拉取模型/拉取模型设置」：插件读取本文件的 `GET /v1/models` 嵌套 `model_info`（`context_window`/`max_tokens`/`display_name`/`vendor`/`input_modalities`），合并新增模型并填入标称容量；`model_info` 标称值不等于实际硬顶（默认模型实测合计 272144），设置锁只阻止自动替换、存 Host 可选 JSON（`modelLockStorePath`）。这些拉取/锁功能只用 127.0.0.1 假服务与临时目录测试，未用真实 Key 在真实 DSH/浏览器中手测。2.16.1 起拉取后内置模型的有效显示名使用网关 `display_name`（重名追加 id），保存会覆盖 `name`；网关未返回的模型保持原名。2.16.2 起名称与设置锁一起保存在 `modelLockStorePath` 的同一个 JSON（`names` 映射）里，启动时读取，不再直接使用硬编码名称。2.16.3 修复未配置 `modelLockStorePath` 时重启丢失名称的问题：默认写入 `<DSH_PROFILE_DIR>/nuaa-gateway-model-locks.json`（无环境变量时 `~/.dsh/...`），并从 DSH settings 已保存的 `models[].name` 回填缺失名称；`modelLockStorePath: false` 可关闭持久化。

## 0. 一句话摘要

- 模型目录：`GET /v1/models` 可以取到 19 个模型（当时）、容量、模态、价格、折扣、发布日；**没有** reasoning 档位、参数范围或 OpenAPI。`GET /v1/models/{id}` 是 404。
- 请求级 `usage` 可用：在 `POST /v1/chat/completions` 的响应里（非流式）或 SSE 最后一个含 usage 的 chunk 里（流式需带 `stream_options.include_usage`）。
- 账户级用量：`GET /v1/me` 有 `budget_spent`、`wallet_balance` 等汇总，金额 **6 位小数 CNY**；没有历史明细、没有按模型汇总。常见 11 个 usage 路径均 404。
- `deepseek-v4.1-flash` 实测：输入 1 / 输出 4 / 缓存读 0.02（CNY / 1M tokens），工作日 09:00–12:00、14:00–18:00 有 `factor=2`。三次请求的 `budget_spent` 增量与 `(prompt_tokens×1 + completion_tokens×4)/1e6` **完全一致**；`reasoning_tokens` 已包含在 `completion_tokens` 里，按输出价计。
- 模型指纹：`logprobs` 可用（但 `deepseek-v4.1-flash` 在 `thinking.type=disabled` 时退化）；三个 DeepSeek 别名的 `response.model`、思考行为和 logprobs 都不一样。**不能**用它证明真实权重；计费按请求的模型 id，而不是 `response.model`。

## 1. 接口清单（2026-12-14 实测）

| 接口 | 认证 | 结果/说明 |
|---|---|---|
| `GET /v1/models` | Bearer Key | 200；`{ data: [{ id, object, owned_by, model_info }] }`，当时 19 个模型 |
| `GET /v1/me` | Bearer Key | 200；账户级汇总（见 §5） |
| `POST /v1/chat/completions` | Bearer Key | 200；OpenAI Chat 兼容；`usage`、`logprobs` 可用 |
| `GET /v1/models/{id}` | Bearer Key | 404（无单模型详情） |
| `GET /docs`、`GET /openapi.json` | 无 | 404（没有公开 schema） |
| `GET /` | 无 | 200，`{"name":"octafuse-proxy","version":"2.21.0"}`（只有网关身份） |

常见用量/账单路径全部 404：`/v1/usage`、`/v1/me/usage`、`/v1/me/requests`、`/v1/me/ledger`、`/v1/dashboard/billing/usage`、`/v1/dashboard/billing/subscription`、`/v1/usage/daily`、`/v1/me/usage/daily`、`/v1/request-logs`、`/v1/logs`、`/v1/me/summary`。**这只能说明这些路径不存在**，不代表所有可能的明细接口都被穷尽。

## 2. `/v1/models` 与模型目录

每个条目形如：

```json
{
  "id": "deepseek-v4.1-flash",
  "object": "model",
  "owned_by": "octafuse",
  "model_info": {
    "display_name": "DeepSeek V4.1 Flash",
    "vendor": "deepseek",
    "tags": [],
    "route_groups": ["default"],
    "context_window": 1000000,
    "max_tokens": 384000,
    "input_modalities": ["image", "text"],
    "output_modalities": ["text"],
    "released_at": "2026-09-10",
    "inbound": [
      { "protocol": "openai", "operation": "responses" },
      { "protocol": "openai", "operation": "chat" },
      { "protocol": "anthropic", "operation": "messages" }
    ],
    "pricing_profile": { "tiers": [], "schedule": [] },
    "discounts": {}
  }
}
```

- `model_info` 字段全集（实测）：`display_name, vendor, tags, route_groups, discounts, context_window, max_tokens, pricing_profile, input_price, output_price, input_modalities, output_modalities, released_at, inbound`。
- **没有** reasoning 档位、temperature 范围、tokenizer、权重指纹字段。DSH 配置里的 `reasoningEfforts` 是插件自己声明的，不是从 `/v1/models` 读取。
- `context_window` / `max_tokens` 是标称值。仓库此前实测 `deepseek-v4.1-flash` 的实际硬顶是 **输入 + max_completion_tokens ≤ 272144**（2026-12-03 API 报错 `This model supports at most 272144`，且输入 20000 + max_completion_tokens 262144 合计 272149 被拒）；默认模型继续用 `contextWindow: 272144` / `maxTokens: 131072`，不能直接用 1M 当它的 `contextWindow`。**只有这个默认模型实测过这个数**；`deepseek/deepseek-v4.1-flash`、`deepseek-flash` 等其它 18 个模型的合计上限没有逐模型测过。2026-12-14 按用户要求，`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 的 `contextWindow` 已使用目录标称的 `1024000`（`maxTokens` 仍 131072），这是按目录/页面标称与用户要求设置，**不是**对这四个模型实际硬顶的验证；其余模型仍保守封顶在 272144。
- **2026-12-25 新发现：`max_completion_tokens` 存在低于目录标称的硬顶。** 用户会话出现真实报错 `INVALID_REQUEST 400 ... {"code":"invalid_parameter_error","message":"Range of max_completion_tokens should be [1, 393216]","type":"invalid_request_error"}`；对应会话日志的请求 config 为 `nuaa/deepseek-flash`、`maxTokens: 1023999`。用本机 Key 直连探测 `deepseek-flash`：同样的 `max_completion_tokens=1023999` 与完整 tools/system 在部分请求返回 200，说明网关会按路由/后端切换，同一配置会「有时报错」；另测到 `deepseek-v4.1-flash` 报 `max_completion_tokens is too large ... at most 272144`，`minimax-m4` 报不支持大于 `262144`。插件因此新增 `GATEWAY_MAX_COMPLETION_TOKENS=393216` 硬顶、启动时修复 profile 超限 `maxTokens`，并在 `llm/stream` 做运行时兜底。此为单一报错范围与少量模型探测，未逐一验证 19 个模型在所有路由上的真实硬顶。
- 三个 DeepSeek 别名当时互不相同，容易混：

| 请求 id | `display_name` | 响应 `model` | context / max_tokens | released_at | 价格 in/out/cache_read |
|---|---|---|---|---|---|
| `deepseek-v4.1-flash` | DeepSeek V4.1 Flash | `deepseek/deepseek-flash` | 1,000,000 / 384,000 | 2026-09-10 | 1 / 4 / 0.02；工作日 09–12、14–18 为 2× |
| `deepseek/deepseek-v4.1-flash` | DeepSeek-V4.1-Flash | `Deepseek-V4.1-Flash1017` | 1,024,000 / 1,024,000 | 2026-09-10 | 2 / 8 / 0.04；无时段倍率 |
| `deepseek-flash` | DeepSeek flash | `deepseek-v4.1-flash-1017` | 1,024,000 / 1,024,000 | 2026-10-17 | 2 / 8 / 0.04；无时段倍率 |

- `response.model` 不一定等于请求 id，甚至可能不在 `/v1/models` 的 19 个 id 里。**统计/计费请用请求时的模型 id**：实测 `deepseek-v4.1-flash` 的扣费匹配 1/4 价格，而不是 `deepseek/deepseek-flash` 可能对应的 2/8 价格。
- 价格在 `pricing_profile` 里，顶层 `input_price` / `output_price` 只是展示兼容值（当时每个模型只有一个 tier，`upto: null`；实现仍要遍历 `tiers` 并考虑 `schedule`）。
- 2026-12-14 的价格快照（`pricing_profile.tiers`，单位 CNY / 1M tokens，in / out / cache_read）：

| 模型 id | in | out | cache_read |
|---|---:|---:|---:|
| deepseek-flash | 2 | 8 | 0.04 |
| deepseek-v4-pro-0813 | 9 | 27 | 0.3 |
| deepseek-v4.1-flash | 1 | 4 | 0.02 |
| deepseek/deepseek-v4-pro-0813 | 9 | 27 | 0.3 |
| deepseek/deepseek-v4.1-flash | 2 | 8 | 0.04 |
| glm-5.3 | 8 | 28 | 2 |
| glm-5.3-flash | 0.8 | 2.8 | 0.23 |
| glm-5.3-flashx | 2 | 7 | 0.57 |
| glm-5.4 | 8 | 28 | 2 |
| hy:latest | 2 | 12 | 0.2 |
| kimi-k2.7-code-highspeed | 13 | 54 | 2.6 |
| kimi-k2.8-preview | 6.5 | 27 | 1.7 |
| kimi-k3 | 20 | 100 | 2 |
| mimo-v2.6-flash | 1 | 2 | 0.02 |
| mimo-v2.6-pro | 3 | 6 | 0.025 |
| minimax-m3.1-flash | 1 | 4 | 0.1 |
| minimax-m4 | 5 | 20 | 0.3 |
| step-5 | 7 | 20 | 0.7 |
| step-5-preview | 7 | 20 | 0.7 |

- `deepseek-v4.1-flash` 的 `pricing_profile.schedule`：工作日 `09:00–12:00`、`14:00–18:00` 为 `factor: 2`；`discounts.default.current.composite_factor` 在当时 22:30 是 1，`discounts.default.timezone` 是 `Asia/Shanghai`。**高峰倍率是否实际作用于 `budget_spent` 没实测过**（只在 1 倍时段测过）。
- `pricing_profile` 也返回 `cache_read_price`、`cache_write_price`、`image_input_price` 等字段；实测所有请求 `cached_tokens=0`，缓存计费公式未验证。图片 token 在 `prompt_tokens_details.image_tokens`（仓库早先实测记录）。

## 3. 思考参数

- `reasoning_effort` 的合法枚举（错误原文）：`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `ultra`, `max`。传 `off` 或 `bogus` 会 HTTP 400（`... is not an accepted value. Expected one of ...`）。
- `thinking.type` 接受 `enabled` / `disabled`（之前也实测过 `thinking.type=enabled/disabled` 均 200）。
- `thinking.type=disabled` 在 `deepseek-v4.1-flash` 上三次请求 `reasoning_tokens=0`；不传任何思考参数时（baseline）也会 reasoning（鸡兔同笼题三次均值 63.0）；`thinking.enabled` 均值 54.7；DSH 形状（thinking enabled + reasoning_effort low/medium/high）均值 54.7 / 58.0 / 63.3，**区间重叠，3 次/组不足以确认档位单调**。
- `temperature`、`top_p` 曾被接口接受（HTTP 200），**是否真的生效未验证**；DSH `llm-pi-ai` 配置没有这两个字段，只有 `contextWindow`、`maxTokens`、`input`、`reasoningEfforts`、`compat` 等。
- 当前 DSH 插件：19 个模型均有 7 档 `reasoningEfforts`（`off/minimal/low/medium/high/xhigh/max`），`off: null` 发 `thinking.type=disabled`，provider 默认 `reasoning: high`；DSH 当前 schema（0.3.0-rc.2 与 0.4.0-alpha.1 一致）不识别 `none`/`ultra`，所以没暴露。详见 `AGENTS.md` 第 13 条与 `cordis.patch.yml`。
- 注意：`HTTP 200` 只能证明接口接受字段，不能证明档位生效；`reasoning_effort` 在其它 18 个模型上的完整档位行为未逐项验证（只发过 high 的小请求，19/19 200 且有 reasoning_tokens）。

## 4. 模型指纹 / 请求路由（仅供参考，不作身份证明）

- `logprobs: true` + `top_logprobs: 3/5` **可用**，响应里有 `choice.logprobs.content`（token、logprob、top_logprobs）；同一响应没有 `system_fingerprint`、`service_tier`；响应头只有 `x-octafuse-request-id`、`x-request-id`、`x-trace-id`、CORS 等，没有模型身份头。
- 三个别名的 `thinking.enabled` 对照（2026-12-14，`temperature:0`、`logprobs:true`）：

| 请求 id | response.model | thinking.disabled | thinking.enabled 单独 | 备注 |
|---|---|---|---|---|
| `deepseek-v4.1-flash` | `deepseek/deepseek-flash` | reasoning 0，logprobs top1=0 / 备选=-9999 | reasoning 14–70，logprobs 恢复真实分布 | DSH 默认用这条；thinking 开关会改变返回路径 |
| `deepseek/deepseek-v4.1-flash` | `Deepseek-V4.1-Flash1017` | reasoning 0 | reasoning 0，sig 与 disabled 完全相同 | 单设 thinking.enabled 无可见效果；是否认 `reasoning_effort` 未测 |
| `deepseek-flash` | `deepseek-v4.1-flash-1017` | reasoning 0 | reasoning 20–39，logprobs 开头是推理内容 | `temperature:0` 两次仍不一致 |

- 别名的 `model_info` 容量/发布日也不同（见 §2）。能确认的是**路由、响应 model、行为不同**；`response.model` 是网关/上游自报，logprobs 会受后端实现影响。**不能证明权重身份**。要做进一步对照，最实在的是拿同模型官方 API 或可信来源，在相同 prompt/参数下比 logprobs 分布。
- `deepseek-v4.1-flash` 的 response.model 名不在 `/v1/models` 列表里（`deepseek/deepseek-flash`），这是一个待向网关方确认的命名/路由异常，但不要把“不是真模型”写成已验证结论。
- 计费按请求 id 的 `pricing_profile`，不要按 `response.model` 查价；实测差一倍价格（1/4 vs 2/8）。
- 复现脚本：`scripts/nuaa-fingerprint-probe.mjs`（响应字段、headers、logprobs 能力）、`scripts/nuaa-fingerprint-compare.mjs`（别名对照，`NUAA_PROBE_THINKING=enabled|disabled|none`、`NUAA_PROBE_MODELS` 可改）。

## 5. 用量与计费

### 5.1 `GET /v1/me`（账户级汇总）

```json
{
  "budget_max": 10,
  "budget_spent": 0.994522,
  "wallet_granted": 25,
  "wallet_spent": 0,
  "wallet_balance": 25,
  "total_remaining": 34.005478,
  "budget_period": "daily",
  "budget_reset_at": "2026-12-15 14:19:05.28+00",
  "billing_currency": "CNY",
  "metadata": null
}
```

（数字是当时实测样例，会变。）

- 金额是 **CNY，6 位小数**（显示精度 0.000001 元）；`budget_period` 为 `daily`；`budget_reset_at` 是 UTC；`total_remaining = budget_max - budget_spent + wallet_balance`。
- 实测只扣 `budget_spent`，`wallet_balance` 不动（扣减顺序文档说是先周期额度、后钱包）。
- chat 返回后立即更新：请求返回后立刻读 `/v1/me` 就见到增量；再轮询 4×700ms 不变。
- `metadata` 是 `null`；没有历史记录、按模型、按 Key 明细。

### 5.2 每次请求的 `usage`

```json
{
  "prompt_tokens": 66,
  "completion_tokens": 74,
  "total_tokens": 140,
  "prompt_tokens_details": { "cached_tokens": 0 },
  "completion_tokens_details": { "reasoning_tokens": 69 }
}
```

- 非流式响应的 `usage` 在顶层；流式请求带 `stream_options: { include_usage: true }` 时，最后一个含 `usage` 的 SSE chunk 里有同样字段（实测）。
- token 计数是整数。`completion_tokens` **已包含** `reasoning_tokens`；实测按输出价计费，不能把 reasoning 再加一遍。
- 更细字段可能还有 `prompt_tokens_details.image_tokens`（早先带图实测记录）。

### 5.3 实测扣费（`deepseek-v4.1-flash`，1 倍时段）

| prompt_tokens | completion_tokens | reasoning_tokens | `budget_spent` 增量 |
|---:|---:|---:|---:|
| 7 | 1 | 0 | +0.000011 |
| 33 | 2 | 0 | +0.000041 |
| 66 | 74 | 69 | +0.000362 |

三笔都等于 `(prompt_tokens × input_price + completion_tokens × output_price) / 1,000,000`（当时 input_price=1、output_price=4）。所以可以直接算：

```
cost_CNY = (prompt_tokens × input_price + completion_tokens × output_price) / 1_000_000
```

**未验证**：倍率时段（factor=2）是否要再乘、`cached_tokens` 是否按 `cache_read_price=0.02` 扣、其它模型的扣费是否用各自 price、失败/重试请求是否计费。实现时不要把这些写死成已验证。

### 5.4 想统计按模型的用量

API 没有现成明细，只能自己记录每次响应：

```
timestamp, requested_model_id, response.model?, prompt_tokens, completion_tokens,
reasoning_tokens, cached_tokens, 对应 pricing_profile / 时段, 计算出的 cost
```

- 模型分组用 **请求 id**（不是 `response.model`）。
- 计费以 `/v1/models` 的 `pricing_profile` 为准，读取 `tiers`；`schedule`/`discounts` 变动也要快照。
- 把按请求累计的 cost 与 `/v1/me` 的 `budget_spent` 变化对账：本次三笔逐分对上（6 位小数）；同一 Key 多客户端共用时 delta 会包含别人，周期重置也会打断对账。
- 6 位小数 CNY 下，缓存读取单价（0.02 / 1M）折合每 token 0.00000002 元，小缓存用量可能被显示精度吞掉；要更细需以扣费为权威或自己按公式记。
- `budget_spent` 重置周期是 daily，重置时间按 `budget_reset_at`（UTC）换算。
- 插件当前输入框状态灯只显示 `/v1/me` 的周期/钱包汇总，没有用 `usage` 做统计；实现用量面板/路由时不要依赖它的缓存（`QUOTA_CACHE_MS`）。

## 6. 复现脚本

全部零依赖（Node 20+），Key 只从环境变量 `NUAA_GATEWAY_KEY` 读、不打印、不发请求前先校验 ASCII；会发真实请求、有费用。

| 脚本 | 用途 | 主要环境变量 |
|---|---|---|
| `scripts/nuaa-api-probe.mjs` | `/v1/models` 字段、thinking、reasoning_effort、temperature、top_p 是否被接受 | `NUAA_PROBE_MODEL`、`NUAA_PROBE_EFFORTS`、`NUAA_PROBE_BASE_URL`、`NUAA_PROBE_TIMEOUT_MS` |
| `scripts/nuaa-reasoning-probe.mjs` | 固定题、`temperature:0`、每条件重复 3 次的 reasoning_tokens 对照 + 非法值 | `NUAA_PROBE_TRIALS`、`NUAA_PROBE_EFFORTS`、`NUAA_PROBE_MAX_TOKENS`、`NUAA_PROBE_PROMPT`、`NUAA_PROBE_MODEL` |
| `scripts/nuaa-fingerprint-probe.mjs` | 响应 model/headers/logprobs/usage 字段、单模型详情接口是否存在 | `NUAA_PROBE_MODEL` |
| `scripts/nuaa-fingerprint-compare.mjs` | 多别名 fixed prompts + logprobs 对照 | `NUAA_PROBE_MODELS`、`NUAA_PROBE_REPEATS`、`NUAA_PROBE_TOP_LOGPROBS`、`NUAA_PROBE_THINKING`（disabled/enabled/none） |

运行（在仓库根目录，PowerShell）：

```powershell
$env:NUAA_GATEWAY_KEY = 'sk-...'   # 只放在终端，不要写进仓库
node scripts/nuaa-api-probe.mjs
node scripts/nuaa-reasoning-probe.mjs
node scripts/nuaa-fingerprint-probe.mjs
node scripts/nuaa-fingerprint-compare.mjs
```

`docs/WORKLOG.md` 的 2026-12-14 条目有每次运行的原始结论与数据（用户终端输出摘录）。

## 7. 给实现会话的建议

1. **用量/计价功能**：不要期望有历史 API。先定日志格式与落盘位置（Host 侧/客户端），每次请求记录 usage 和请求模型 id；价格从 `/v1/models` 读取并缓存，但每次拉取要更新；用 `/v1/me` 的 `budget_spent` 对账，而不是当唯一数据源。
2. **价格计算**：对 `deepseek-v4.1-flash` 当前 1 倍时段已验证公式（5.3）；其它模型、高峰倍率、缓存价、失败请求计费都需要先实测。不要把 19 个模型的价格写死在代码里，`/v1/models` 才是事实来源。
3. **模型选择/路由**：DSH 默认用 `deepseek-v4.1-flash`。`deepseek/deepseek-v4.1-flash` 与 `deepseek-flash` 不是同义词；`response.model` 也不同（见 §2/§4）。若要改成按 id 计价，请用请求 id。
4. **不要用 `response.model` 当账号主键或查价键**；它可能不在 `/v1/models` 的 id 集合里。模型指纹只能作为行为证据，不能写成“已证明模型权重”。
5. **测试**：可以拿本文件的实测数字做 fixture；新增的 live 测试应默认关闭（`SMOKE_LIVE=1` 或独立 env），不要把 Key 写进 fixture/日志。`npm test` 默认不得访问外网。
6. **仍未知**：其它 18 个模型的完整档位/容量/扣费、cache 命中计费、高峰倍率实际扣费、失败请求计费、`/v1/me` 的 `metadata` 用途、`inbound` 的 anthropic/openai responses 入口是否完全等价。实现前先实测；不要把 HTTP 200 或单个样本写成已验证。

---

相关：`docs/API-KEY-GUIDE.md`（`/v1/me` 简介）、`docs/WORKLOG.md`（实测原始记录）、`docs/HANDOFF.md`（当前验证边界）、`docs/ARCHITECTURE.md`（插件结构）。

---

## 2026-12-23 实测 · 智小航 `/v1/tools/*` 四个开放工具

四个端点都在 `https://token.nuaa.edu.cn/v1/tools/` 下，用同一把网关 Key（`Authorization: Bearer`），与模型调用按次分开计费；响应里的 `cost` 量纲因端点而异，插件只原样透出。

### 联网搜索 `POST /v1/tools/web-search`
请求：`{ query, count?, allowed_domains?, blocked_domains?, categories?, language?, time_range? }`。
- `query`：去掉首尾空白后至少 2 个字符；doc 说明 REST 接口不限制 400 字符（MCP 限 2–400）。
- `count`：**可选，1–10，默认 8**（12-13 的旧文档要求必填且 ≥10，已过期）。实测：不传=8 条；5→5；1→1；0→1（下界钳制）；20→10（上界钳制）；小数截断、非数字按没传处理。
- `allowed_domains` 与 `blocked_domains` 不能同时传（实测同时传 400）。
- `categories`：`general`（不能与其它混用）/`it`/`science`/`q&a`/`repos`/`packages`。`time_range`：`day`/`week`/`month`/`year`（部分查询组合下会返回空或弱相关结果）。
- 响应：`{ data: { provider: "searxng", results: [{ title, url, snippet, summary, siteName, datePublished? }], cost: 0.001 } }`；最多 10 条。`summary` 实测与 `snippet` 相同。`cost=0.001`（旧值 0.03）。

### 网页抓取 `POST /v1/tools/web-fetch`
请求：`{ url }`（http/https）。响应：`{ data: { url 最终地址, title 可能为空, content Markdown/文本（最多约 20 万字符）, cost: 0.002 } }`。
- 只处理 `text/plain` 或 HTML/XML，其它类型返回 415；只解析静态页面、不执行 JS；HTML 最大 8 MB、正文最多 20 万字符、请求超时 20 秒、重定向最多 5 跳。
- SSRF：拒绝 `localhost`、`*.localhost`、`*.local`、`*.localdomain`、`*.internal`、`metadata.google.internal`、`0.0.0.0`、`127.0.0.1`、`::1`，以及 10/8、127/8、0/8、169.254/16、172.16/12、192.168/16、100.64/10、IPv6 fc/fd/fe80 与 ::ffff 私网映射。实测 `127.0.0.1`、`10.0.0.1` 均 400 `url host is not allowed`。网关不做 DNS 反查。
- 实测：example.com 200（156 字）、MDN 200（3632 字）、人民网 200（393 字）、eol.cn 200（2386 字）；`www.nuaa.edu.cn`、`news.qq.com`、`www.wikipedia.org` → 502 `fetch failed: fetch failed`；PDF URL → 502 超时（20.2 s）。

### 深度搜索 `POST /v1/tools/web-deep-search`
请求与 web-search 相同，`count` 1–10 **默认 5**（表示搜索后抓取正文的条数）。响应：`{ data: { results: [{ title, url, snippet, siteName?, datePublished?, content? }], cost: 0.01 } }`。
- 先搜索再并发抓取前 count 条网页正文；单页抓取超时 20 秒、抓取失败不影响整次请求（失败条目只有 title/url/snippet，没有 content）；整体耗时受目标站点影响，文档建议 count ≤5 且客户端超时 ≥90 秒。实测默认 5 条约 22.1 s，count=2 约 23.8 s。
- 搜索阶段失败返回 502。

### AI率检测 `POST /v1/tools/ai-detection`
请求：`{ text }`（非空字符串；缺省/非字符串返回 400 `{"error":"text is required"}`）。响应：`{ data: { overall_score: 0–100, total_chars, segments: [{ index, chars, score, excerpt }], billing_units, cost } }`。
- 每 2000 字一段，`billing_units = ceil(total_chars/2000)`；`cost` 实测 5 / unit（不是 12-13 旧文档的 0.05 元/unit）。
- 2026-12-13 实测全部样本恒为 0；2026-12-23 已修复：3480 字 AI 八股 overall=99（两段 99/99），2460 字口语 overall=28（分段 13/95），可给出真实倾向分。
- 2026-12-23 晚些时候同一 Key 调用该端点持续 403 HTML「访问被禁止 / 当前系统仅限校内访问，校外请通过登录校综合服务门户或VPN系统进行访问」，而同一时间的 web-search/web-fetch 仍 200；是否与 EasyConnect VPN 出口被该端点上游策略拒绝有关尚未确认。
- 网关文档声明：分数未经概率校准，仅供参考；偶发 502 `{"error":"AI detection failed"}` 重试一次通常通过，请求过快返回 429。

### 插件接入（v2.18.0）
`src/host/web-tools.js` 封装 `callGatewayTool` 与四个工具函数；`src/host/tools/web-tools.js` 注册 `nuaa_web_search`、`nuaa_web_fetch`、`nuaa_web_deep_search`、`nuaa_ai_detect`。403 按正文区分 `CAMPUS_ONLY`（校内限制页）与 `FORBIDDEN`（算力策略拒绝）。
