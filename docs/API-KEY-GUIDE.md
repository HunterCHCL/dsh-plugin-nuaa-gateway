# 领用自己的 API Key，接进 DSH 的 NUAA 网关

面向：南航在校师生。**一人一份 Key，各用各的，不要互相借。**

---

## 0. 一句话结论

| 你要做的事 | 用哪个地址 | 网络要求 |
|---|---|---|
| 领 Key | `https://agent.nuaa.edu.cn/resource/mymodel` | **任意网络**（在家、手机热点都行） |
| 真正调模型 | `https://token.nuaa.edu.cn/v1`（OpenAI 兼容） | 见下方说明 |

⚠️ **`agent.nuaa.edu.cn` 只是网页外壳，不能当 API 用。** 实测：GET 任何路径都返回同一个
index.html；POST `/v1/chat/completions` 直接 **405 Not Allowed**（nginx/1.15.12）。
真正接模型的是 `token.nuaa.edu.cn`，两者解析到同一台机器（10.0.241.133），但只有后者开 API。

**两个域名的公网解析**（家里/热点走这条）：`218.94.136.180`；校内解析到内网 `10.0.241.133`。
所以**领 Key 完全不需要校园网**，只要有网就行。

> 调用时若返回 483、或一页写着「访问被禁止 / 仅限校内访问」的 HTML，说明当前网络调不动网关，
> 连 `nuaa.wifi6` 或校 VPN 再试。这是**调用**的限制，跟领 Key 无关。

---

## 1. 领 Key

**不需要校园网**：在家、手机热点、图书馆、实验室都行，只要能上网。

1. 浏览器打开 <https://agent.nuaa.edu.cn/resource/mymodel>；
2. 用**统一身份认证**登录；
3. 页面上会显示属于你的 API Key（`sk-` 开头），复制下来。

这份 Key 等价于「你的身份 + 你的额度」。丢了/泄露了按信息化处的流程处理，别从别人那里要。

> 页面**只显示 Key 本身**，不给 baseURL、示例代码，也不显示额度。
> 所以接口地址和模型名不用去页面上抄，直接用本文写的：
> `https://token.nuaa.edu.cn/v1` + `deepseek-v4.1-flash`。

> **如果校外打开页面后一直转圈、登不进去**：先连校园网或校 VPN 再试。
> （这是排查提示，不是硬性要求：2026-11-20 在一台纯校外网络机器上实测，
> 页面壳 `agent.nuaa.edu.cn` 可开，但 SSO 后端端口连不上；如果你的网络能正常登录，忽略这条。）
> 领 Key 本身不需要校园网——这一点已确认。

---

## 2. 先验证 Key 能用（30 秒）

### PowerShell（Windows）

```powershell
$key = "sk-你自己那串"

# 1) 看模型目录：能返回一串 id 就说明 Key 有效
Invoke-RestMethod "https://token.nuaa.edu.cn/v1/models" `
  -Headers @{ Authorization = "Bearer $key" } |
  Select-Object -ExpandProperty data | Select-Object id

# 2) 让模型说一句话
$body = @{
  model    = "deepseek-v4.1-flash"
  messages = @(@{ role = "user"; content = "只回复：ok" })
  max_tokens = 16
} | ConvertTo-Json -Depth 5

Invoke-RestMethod "https://token.nuaa.edu.cn/v1/chat/completions" `
  -Method Post -ContentType "application/json" `
  -Headers @{ Authorization = "Bearer $key" } `
  -Body $body | Select-Object -ExpandProperty choices
```

### curl（macOS / Linux / Git Bash）

```bash
KEY="sk-你自己那串"

curl -s https://token.nuaa.edu.cn/v1/models \
  -H "Authorization: Bearer $KEY" | head -c 300

curl -s https://token.nuaa.edu.cn/v1/chat/completions \
  -H "Authorization: Bearer $KEY" \
  -H "Content-Type: application/json" \
  -d '{"model":"deepseek-v4.1-flash","messages":[{"role":"user","content":"只回复：ok"}],"max_tokens":16}'
```

> 匿名访问 `/v1/models` 会返回 **401**，这是正常的；带上 Key 才是 200。

---

## 3. 网关上有哪些模型

2026-12-14 实测 Key 拉到的目录为 **19 个**（含带 `deepseek/` 前缀的别名）。插件的 `cordis.patch.yml` / `src/host/models.js` 已全部接入，默认全部暴露在 DSH 模型选单；2.16.0 起也可在模型选择页点「拉取模型」显式请求同一个 `/v1/models`，把网关新增模型合并进选择列表（保存前不写 DSH）：

| 类别 | 模型 id |
|---|---|
| DeepSeek（5） | `deepseek-v4.1-flash`、`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` |
| GLM（4） | `glm-5.3`、`glm-5.3-flash`、`glm-5.3-flashx`、`glm-5.4` |
| Kimi（3） | `kimi-k3`、`kimi-k2.8-preview`、`kimi-k2.7-code-highspeed` |
| MiniMax（2） | `minimax-m3.1-flash`、`minimax-m4` |
| 小米 MiMo（2） | `mimo-v2.6-pro`、`mimo-v2.6-flash` |
| 腾讯混元（1） | `hy:latest` |
| 阶跃 StepFun（2） | `step-5`、`step-5-preview` |

日常用 `deepseek-v4.1-flash` 就够了：模型目录标称 `context_window: 1,000,000`、`max_tokens: 384000`，但网关实际把「输入 + max_tokens」合并限制在 **272144**。插件默认把 `deepseek-v4.1-flash` 设为 `contextWindow: 272144`、`maxTokens: 131072`；2.16.0 的「拉取模型设置」会填入网关标称值（如 1,000,000 / 384,000），保存前可手动改小，标称值不等于实际硬顶；2026-12-14 按用户要求，`deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 这 4 个改为目录标称的 `contextWindow: 1024000`（尚未逐模型实测实际硬顶），`maxTokens` 仍为 `min(目录 max_tokens, 131072)`。其它模型按 `min(目录 context_window, 272144)` 保守封顶；`kimi-k2.7-code-highspeed` 保留标称的 256000 上下文，`step-5-preview` 输出上限为 64000。2026-12-25 起 `maxTokens` 还受 `GATEWAY_MAX_COMPLETION_TOKENS = 393216` 硬顶限制（部分网关路由拒绝更大的 `max_completion_tokens`），拉取设置与保存都会被钳制，Profile 中已保存的超限值会在启动时自动修复。**支持图片输入的模型**已声明 `input: [text, image]`（网关报告 `input_modalities: ["image","text"]` 等；DSH 当前 schema（0.3.0-rc.2 与 0.4.0-alpha.1）只接受 text/image，不接收 audio/video/file）。

每个 nuaa 模型还声明了 DSH 能识别的 `reasoningEfforts: off/minimal/low/medium/high/xhigh/max`，默认 `reasoning: high`；在 DSH 模型选单的「推理等级」里选择。网关的 `none`/`ultra` 没有对应 DSH 档位键，未接入。

---

## 4. 接进 DSH（用现成的 nuaa-gateway 插件）

插件就是本目录这套（`@local/dsh-nuaa-gateway`）。它做的事：把 DSH 的模型调用转到
`token.nuaa.edu.cn`，失败时先原路重试、再询问你是否回退到 DeepSeek 官方。

### 4.1 安装

把 `dsh-plugin-nuaa-gateway` 整个目录拷到本机，例如 `D:\plugins\dsh-plugin-nuaa-gateway`，然后：

```powershell
cd D:\plugins\dsh-plugin-nuaa-gateway
powershell -ExecutionPolicy Bypass -File .\install.ps1 -Key "sk-你自己那串"
```

脚本会：写用户环境变量 `NUAA_GATEWAY_KEY` → 执行 `dsh plugin --profile desktop add .`。
装完**必须重启 DSH**。

> 不想用脚本也行：
> ```powershell
> setx NUAA_GATEWAY_KEY "sk-你自己那串"
> dsh plugin --profile desktop add "D:\plugins\dsh-plugin-nuaa-gateway"
> ```

PS：也可以把安装包和 Key 一起发给 DSH，让它自己装。

### 4.2 确认 Key 被读到

当前插件只通过 **`apiKeyEnv: NUAA_GATEWAY_KEY`** 这个凭证引用取 Key，不在 `cordis.patch.yml` 里手写 Authorization 头。有三种来源：

1. **用户环境变量（推荐，适合分发）**：`setx NUAA_GATEWAY_KEY "sk-..."`，然后重启 DSH；
2. **设置 → 模型 / 凭证服务**：保存到 DSH 的凭证存储（`ctx.credentials`），改完下一次请求立即生效，不必重启；
3. **插件行内 `apiKey`**：只用于状态灯的额度查询，不会替模型调用鉴权；单机调试可以这样写，但**不要把带明文 Key 的目录发给别人**。

模型调用由 `llm-pi-ai` 的 `apiKeyEnv` 解析；状态灯额度查询（`nuaa-gateway` 的 `config.apiKeyEnv`）读同一个引用。二者都不在补丁里保存明文。

### 4.3 验证

重启后新建会话，对模型说：

> 调用 nuaa_gateway_health 看一下网关状态

正常会输出类似：

```
NUAA 网关正常：deepseek-v4.1-flash，1234ms，finish=stop；
注册路由=[...,nuaa,...]，默认=nuaa/deepseek-v4.1-flash，最近回退=无
```

### 4.4 把默认模型切到 NUAA

DSH 的 profile 里如果有更高优先级的 `agent-default-model`（比如指向 `workbuddy`），
它会盖掉插件的默认值。两种改法：

- 让模型执行：`nuaa_gateway_route`，`action=prefer`；
- 或直接改 profile 的 `cordis.patch.yml` 末尾那段，把 `provider` 改成 `nuaa`。

---

## 5. 接到别的客户端（可选）

任何支持「OpenAI 兼容 / 自定义 API」的客户端（Cherry Studio、ChatBox、NextChat、
自写 Python 脚本…）都这样填：

| 字段 | 值 |
|---|---|
| Base URL / 接口地址 | `https://token.nuaa.edu.cn/v1` |
| API Key | 你自己的 `sk-...` |
| 模型名 | `deepseek-v4.1-flash` |

Python（openai SDK）：

```python
from openai import OpenAI

client = OpenAI(
    base_url="https://token.nuaa.edu.cn/v1",
    api_key="sk-你自己那串",
)
r = client.chat.completions.create(
    model="deepseek-v4.1-flash",
    messages=[{"role": "user", "content": "只回复：ok"}],
    max_tokens=16,
)
print(r.choices[0].message.content)
```

---

## 6. 查自己的额度（可选）

同一个 Key 也能读账户余额，端点 `GET /v1/me`：

```bash
curl -s https://token.nuaa.edu.cn/v1/me -H "Authorization: Bearer sk-你自己那串"
```

```json
{
  "budget_max": 10,
  "budget_spent": 2.16,
  "wallet_granted": 240,
  "wallet_spent": 71.96,
  "wallet_balance": 168.04,
  "total_remaining": 175.88,
  "budget_period": "daily",
  "budget_reset_at": "2026-11-22 05:42:09.543+00",
  "billing_currency": "CNY"
}
```

| 字段 | 含义 | 网页上的写法 |
|---|---|---|
| `budget_max` | 24h 周期额度的基准 | `1,000` |
| `budget_spent` | 本周期已用 | — |
| 剩下 = max − spent | 本周期余额 | `833` |
| `wallet_balance` | 临时额度余额 | `16,804` |
| `budget_reset_at` | 下次重置（UTC） | `11月22日13:42`（+8 小时） |

**单位换算**：接口里的 `1` = 网页上的 `100` 算力值。所以 `wallet_balance: 168.04` 就是
网页那个 `16,804`，`budget_max: 10` 就是基准 `1,000`。

扣减顺序：**先周期额度，后临时额度**（网页原话）。

> 2026-12-14 实测：`budget_spent` 等金额是 **6 位小数 CNY**；API 只给账户级余额，没有历史或按模型用量接口。每次请求的 token 用量在 chat 响应的 `usage` 里。计价、用量和计费细节见 [`docs/NUAA-API-FINDINGS.md`](NUAA-API-FINDINGS.md)。DSH 插件 2.14.0 的「模型计价」页会本地记录 DSH `usage` chunk 并与 `/v1/me` 的 `budget_spent` 增量配对，按模型/日期/时段反推 token 单价并画有效价图；推断价受共享 Key、失败计费、6 位小数舍入与动态折扣影响，不是账单，以 `/v1/me` 为准。2026-12-14 基准价快照仍用于手工试算（不含动态折扣/高峰实扣）。

> 装了本插件的话，不用自己算：输入框左下角的状态灯，**鼠标悬停**就会显示一行
> `周期 814/1000（81.4%） · 临时 16,804 · 13:42 重置`。

---

## 7. 报错对照表

| 现象 | 原因 | 怎么办 |
|---|---|---|
| `401 Unauthorized` | 没带 Key、Key 拼错或已失效 | 检查 `Authorization: Bearer sk-...` 有没有多余空格；重新去 mymodel 页面复制 |
| `405 Not Allowed`（nginx） | 把 `agent.nuaa.edu.cn` 当 API 用了 | 换成 `https://token.nuaa.edu.cn/v1` |
| `403` / HTML 里写着「访问被禁止」「仅限校内访问」 | 网关拒绝了来源地址（HTTP 483） | 多半是刚连上 EasyConnect 的**解析窗口**：系统解析器和插件看到不同的 IP，通常几十秒自愈。插件会自动按 1.5s/3s/6s 重试；一直不好就调用 `nuaa_campus_diag` 看三条解析路径是否一致。**与领 Key 无关** |
| `NO_ADAPTER: no adapter registered for provider "nuaa"` | 插件路由层没生效 | 重启 DSH，别在会话进行中热重载本插件 |
| `UNKNOWN_MODEL` / 模型不可用 | 模型 id 写错 | 用第 3 节表里的 id，注意有些是带 `deepseek/` 前缀的 |
| 401 但 Key 明明对 | 环境变量只在**进程启动时**读 | 设完 `NUAA_GATEWAY_KEY` 必须重启 DSH |
| 答到一半断 | 网关瞬时抖动 | 插件会自动重试 3 次（400ms/1200ms），失败才问你 |

---

## 8. 几条规矩

1. **Key 是你的身份**：不要贴到群公告、GitHub、公开笔记里。同学要用，让他自己去 mymodel 领。
2. **别写批量压测/爬取脚本**：这是学校的共享网关，限流按人算，你压垮的是自己和同学。
3. **别借号**：出了问题日志对得上学号。
4. **领 Key 不需要校园网**，在家也能领；只有调用时遇到 483 才需要连校园网/VPN，那不是 Key 的问题。
