# NUAA 网关插件 · 代码审查与修复记录

- 对象：`@local/dsh-nuaa-gateway`，审查基线 v2.7.5 → 修复后 **v2.8.0**
- 对照环境：本机 DSH Desktop Runtime **0.4.0-alpha.1**（2.18.0 兼容性核对）；历史 F-01～F-15 的 0.3.0-rc.2 核对记录保留在正文
- 日期：2026-12-14
- 配套文档：[ARCHITECTURE.md](./ARCHITECTURE.md)、[HANDOFF.md](./HANDOFF.md)、[WORKLOG.md](./WORKLOG.md)
- 结论：**F-01～F-15 的主修复均已合入 2.8.0，并覆盖回归测试；独立只读复核发现的残余（工具取消、ask 队首计时、多条 A 记录）已同版补修**（见 3.1）。**2.8.0 当时**离线测试 71 passed / 0 failed；2.9.0 后为 **79 passed / 0 failed**（见第 6 节）。本文件 F-01～F-15 部分保留 2.8.0 时点口径，未把 2.9.0 新功能当作新一轮审查。

## 1. 修复索引

| 编号 | 严重度 | 原问题（2.7.5） | 2.8.0 修复位置 | 回归测试 |
|---|---|---|---|---|
| F-01 | 高 | `contextWindow` 1,000,000 与网关 272,144 总上限不一致，自动压缩约 80 万才触发，而输入约 14.1 万即被拒 | `cordis.patch.yml` 改 `contextWindow: 272144`；`src/host/constants.js` `GATEWAY_TOTAL_LIMIT`；注释说明压缩阈值约 75536 | `test/cases/config.mjs` |
| F-02 | 高 | `CONTEXT_WINDOW_EXCEEDED` 被当普通失败拦走，DSH 溢出压缩自愈收不到 | `src/host/constants.js` `SELF_HEALING_CODES`；`fallback.js` 在重试/回退前原样 `yield` failure（与 `IMAGE_OFFLOAD_REQUIRED` 同路） | `test/cases/fallback.mjs` |
| F-03 | 中 | detached `spawn` 无 `error` 监听，启动失败会触发未捕获 error 退出 Host 进程 | `src/host/process.js` `startEasyConnect()`：挂 `error`/`spawn` 事件、等结算、失败返回 `spawn-failed`；两处调用都改用它 | `test/cases/host-surface.mjs`（不存在 exe） |
| F-04 | 中 | 全局单 `pendingAsk` 被并发覆盖，先到请求 3s 后未经确认自动回退 | `src/host/ask.js` + `state.js`：`pendingAsks` Map（按 id）；GET 领取全部但**仅队首**启动 60s 计时（队首 settle 后 `promote()` 下一个）；GET 返回 `asks` 队列，POST 精确结算；Client `fallback-gate.cjs` 按队列显示 | `test/cases/ask.mjs` |
| F-05 | 中 | 测试有未 `await` 的异步 `check`，最后一条失败不影响退出码；网络依赖；`js-yaml` 缺失静默跳过 | `test/smoke.mjs` 只做编排；拆 `test/cases/*`；所有检查 await；注入假探测/零延迟；自带 `test/support/yaml.mjs` 替代 js-yaml，不再跳过 | `test/smoke.mjs` 全量；`config.mjs` |
| F-06 | 中 | `nuaa_campus_connect` 的 `path` 可启动任意已存在 exe（提示注入→执行面） | `tools/campus-tools.js` 删除 `path` 参数，只留 `timeoutMs`；路径改由插件行 `config.easyConnectPath`（用户设置）或默认值决定（`campus.js` `easyConnectPath`） | `test/cases/host-surface.mjs` |
| F-07 | 低 | “尝试 N 次”多算 1 次 | `fallback.js` 用实际 `attempts`（含 483 重试），不再 `+1` | `test/cases/fallback.mjs`（1 次/3 次） |
| F-08 | 低 | 回退投影把 assistant `source` 削成 `{kind:'model'}`，丢 `provider/model` | `projection.js` 保留 `kind/provider/model`，只去掉 `replayState`；仍去 reasoning/修孤儿 tool | `test/cases/fallback.mjs` |
| F-09 | 低 | `nuaa_campus_connect` 描述/参数/实现不一致（默认/范围/是否等待） | `tools/campus-tools.js` 描述改为“默认立即返回、timeoutMs 0–180000”，参数说明同步；实现默认 0、clamp 0..180000 | `test/cases/host-surface.mjs` |
| F-10 | 低 | 长等待不观察取消信号（询问 3/60s、工具 180s 轮询） | `abort.js` `abortableDelay`；`fallback.js` 在失败/退避/询问/回退重试前后检查 `options.signal`；`probes.js`/`fallback.js` 接受 signal；`gateway-tools.js` health 也传 signal；`campus-tools.js` 的 status/diag/connect 都接 `exec`；DNS 用 `abortable`，`probeEndpoint` 进行中/预先 abort 统一 `ABORTED`，connect 每次 awaited 探测后复检 | `test/cases/ask.mjs`、`fallback.mjs`、`host-surface.mjs`、`core.mjs` |
| F-11 | 低 | 页面端“30 分钟不再问”整个标签页共享，不按会话；静默不回写 Host sticky | `src/client/utils.cjs` `muteKey` = `nuaa-gateway.mutedUntil:<sessionId>`；`fallback-gate.cjs` 对每个 ask 按 `sessionId` 判断并静默 POST `fallback-sticky` | `test/cases/client.mjs` |
| F-12 | 低 | 文档大面积过期（DEPLOY 2.3.0/旧鉴权/262144/1M、指南 384000、四工具、vendor 说明、README 测试数） | 重写 `README.md`、`DEPLOY.md`、`vendor/README.md`；修 `docs/API-KEY-GUIDE.md` 与 `docs/MULTIMODAL-NOTICE.md` 参数/鉴权；locale 改五个工具；新增 AGENTS/HANDOFF/WORKLOG | `test/cases/build.mjs`（文档/locale/清单断言） |
| F-13 | 低 | 额度重置固定 UTC+8；`fetchGatewayAccount` 忽略 baseURL protocol/port；额度缓存 scope 非哈希 | `quota.js` `formatResetClock` 用 `Intl` + Asia/Shanghai（正确解析 offset）；`gatewayAccountUrl` + http/https 选择 + 保留 port；scope 用 Key SHA-256；加 1MiB 响应上限/响应错误事件 | `test/cases/core.mjs`、`credentials.mjs`（本地 http fixture） |
| F-14 | 低 | diag 用 A 与 A+AAAA 比较可能误报；hosts 建议硬编码 `10.0.241.133`；schema 不允许 null | `probes.js` `resolvePaths` 只比较三条 IPv4 集合（`lookup(family:4, all:true)` 取多条 A 全集），另报 `resolve6/lookupV6/hasIPv6`；`diagnosticAdvice` 用观测到的 IP 并提示离校删除；schema 数组类型允许 null | `test/cases/host-surface.mjs`（schema）；`core.mjs`；现场 `resolvePaths` 探针 |
| F-15 | 低 | route 服务缺席仍 `ok:true`；`scope:'session'` 忽略 `selectModel` 也持久化默认值 | `tools/gateway-tools.js`：服务缺席 `ok:false`；会话切换后显式 await `saveSelection`，按实际 `defaultMatches` 报 `session+default`/`session`；非法 action 拒绝；schema 补全字段 | `test/cases/host-surface.mjs` |

## 2. 逐条说明（原问题 → 修复 → 验证）

### F-01（高）contextWindow 与网关合计上限

**原问题**：模型声明 `contextWindow: 1000000` / `maxTokens: 131072`，但仓库实测网关「输入 + maxTokens」硬顶 272144。DSH 0.3.0-rc.2 `dsh-compaction-basic` 按 `threshold = floor(min(W×0.8, W−O−B))`（默认 `B=65536`、`O=131072`）算：W=1,000,000 → 800,000；而主路由在输入约超过 141,072 时就失败，DSH 在 141k～800k 之间不会自动压缩。

**修复**：`cordis.patch.yml` 把 `nuaa` 模型改为 **`contextWindow: 272144`**（`maxTokens` 保持 131072），注释解释为什么不能用网关目录里的 1M；新增 `constants.js` `GATEWAY_TOTAL_LIMIT`（272144）供测试引用。现在阈值 = `floor(min(217715.2, 272144−131072−65536)) = 75536`，在网关拒绝前先压缩。

**验证**：`test/cases/config.mjs` 断言 contextWindow === 272144、maxTokens === 131072、contextWindow > maxTokens 且留出 >10 万输入预算。README/DEPLOY/architecture 同步说明与计算。

### F-02（高）CONTEXT_WINDOW_EXCEEDED 被拦截

**原问题**：`isRetryable` 不认识 `CONTEXT_WINDOW_EXCEEDED` → 第一次失败就 `break` → 询问/回退；`withFallback` 只有 `IMAGE_OFFLOAD_REQUIRED` 原样 `yield`，DSH `compaction-basic` 监听 `agent/request-error` 时永远收不到该 code（它只处理 `CONTEXT_WINDOW_EXCEEDED`），溢出压缩自愈被绕开。

**修复**：`constants.js` 引入 `SELF_HEALING_CODES = { IMAGE_OFFLOAD_REQUIRED, CONTEXT_WINDOW_EXCEEDED }`，`failures.js` `isSelfHealingFailure`、`fallback.js` 在重试循环后和 483 分支后都检查，原样 `yield {type:'finish',reason:{kind:'error',failure}}`（同一对象）。另保留 `IMAGE_OFFLOAD_REQUIRED` 的 `offloadImages` 字段原样传递。

**验证**：`test/cases/fallback.mjs` 两条回归都用 `forbiddenFallbackLlm()` 证明不会调 `ctx.llm.stream`、不会询问，输出 failure 对象与原对象相等（`offloadImages` 也在）。

### F-03（中）detached spawn 的未捕获 error

**原问题**：`launchCampusClient` 与 `nuaa_campus_connect` 直接 `spawn(...).unref()` 且只在 `try/catch` 里；ENOENT/EACCES 等是异步 `child 'error'` 事件，会作为未捕获异常终止整个 Host 进程。Node v24.11.1 复现：try/catch 输出 survived，但随后 `Unhandled 'error' event … ENOENT`，退出码 1。

**修复**：`src/host/process.js` 新增 `startEasyConnect(exe)` 返回 Promise：`child.on('error', …)` 始终挂着，`child.once('spawn', …)` 成功才 `unref()` 并 `{ok:true}`；失败 `{ok:false,error:'spawn-failed: …'}`。`campus.js` 的 `launchCampusClient` 与 `tools/campus-tools.js` 的 `connect` 都改用该函数；`connect` 失败返回 `started:false,error`，不再谎报成功。

**验证**：本轮用不存在的 exe 调 `__testing.startEasyConnect`，返回 `{ok:false,error:'spawn-failed: spawn … ENOENT'}`，进程不再崩溃。测试 `cases/host-surface.mjs` 用不存在的 exe 调 `startEasyConnect` 并断言 `ok:false` / `spawn-failed:`；不再崩进程。

### F-04（中）单 pendingAsk 并发覆盖

**原问题**：`let pendingAsk = null` 全局单槽；两个会话同时失败，后一个覆盖前一个，前一个的 3s/60s 计时器到点变成 `'auto'`（未询问就花官方额度）；页面 GET 只能看到/回答后者。实测两个 AUTH 并发：3.2s 未 POST 任何回答时 fallbackCalls 已 1。

**修复**：`state.pendingAsks` 改 `Map`；`requestFallbackDecision` 生成唯一 id、入 Map、返回 Promise；`settle` 只删除自己 id、清定时器、移除 abort 监听。`pendingAskViews()` 对每个 ask `claim` 后返回 `[{id, detail, sessionId}]`；路由 GET 返回 `{asks, ask: asks[0] ?? null}`（向后兼容旧单条字段）；POST 用 `settleAsk(id, action)`，未知 id → 409 stale；`fallback-sticky` 写到对应 `ask.sessionKey`。页面 FallbackGate 用 `queue` 状态按顺序渲染，只移除实际被接受的 ask。

**验证**：`test/cases/ask.mjs` 并发创建两个 ask → size 2、views 顺序与 sessionId 正确、结算一个另一个仍在；路由 GET/POST 多 ask、sticky 归属、409 stale；AbortSignal 取消清理。页面行为由 `test/cases/client.mjs` 的生成 bundle 注册 + 源码一致性 + 静音键单测覆盖（未做交互视觉验证）。
**复核补修**：GET 领取所有 pending ask 但仍只有队首进入 60s 计时；`pendingAskViews()` 不会让排在后面的 ask 提前开始 60s。`settle()` 删除自己后立即 `promote()` 下一个；`ask.mjs` 用 `pendingAskTimerState()` 断言第二个 ask 在第一个结算前 `hasTimer=false`、结算后 `hasTimer=true`。这修复了“并发 ask 虽不覆盖，但第二个在未被展示前就 60s 自动回退”的残余。

### F-05（中）测试假绿 / 依赖网络 / YAML 跳过

**原问题**：`check` 是 async，`366` 调用未 `await`，最后一条在“通过 40 项”之后才打印，且失败不会改 `process.exitCode`；`483` 测试实际调 `confirmOffCampus` 做真实 DNS/HTTPS，受本机网络状态影响；`resolvePaths` 测试也打真实 DNS；`js-yaml` 找不到时 `return '跳过…'` 仍计通过，导致 `cordis.patch.yml` 断言从未执行（上一次运行两条都跳过）。

**修复**：`test/smoke.mjs` 只编排 `test/cases/*`；每个 case 自己 `await` 所有 `check`；`withFallback` 新增 deps 测试缝（`delay`、`confirmOffCampus`、`requestFallbackDecision`），`483` 用注入的 `confirmOffCampus` 返回 false + 零延迟，不再打网络；`resolvePaths` 不做真实解析的纯结构测试；`test/support/yaml.mjs` 实现小型 YAML 子集解析器，`config.mjs` 实际解析 `cordis.patch.yml`；默认测试只访问 127.0.0.1 的本地 HTTP fixture（额度传输）。失败计数在最后统一设置非零退出码。

**验证**：`npm test` 全绿（见 WORKLOG/HANDOFF 的实际数量）；输出顺序不再有 summary 后补打；`config.mjs` 的断言确实执行（contextWindow/maxTokens 等）。

### F-06（中）任意 exe 路径

**原问题**：`nuaa_campus_connect` 参数 `path` 只要 `existsSync` 为真就 `spawn(exe, [])`；模型可被恶意文件/网页提示注入去启动系统上任意已有可执行文件（无参数执行面）。

**修复**：工具 `parameters` 仅保留 `timeoutMs`（`additionalProperties:false`）；路径只来自 `easyConnectPath(config)`（用户 profile 的插件行 `config.easyConnectPath`）或 `DEFAULT_EASYCONNECT`。状态灯和 connect 共用该配置。文档同步说明旧 `path` 已删除（F-09/README/DEPLOY）。
**验证**：`test/cases/host-surface.mjs` 断言 `path` 不在 properties、timeout 说明包含 0/180000、描述写默认立即返回。`config.mjs` 检查 `cordis.patch.yml` 仍保留 `easyConnectPath` 注释。

### F-07（低）尝试次数多 1

**原问题**：`detail = explainFailure + ' · 尝试 ' + (attempts + 1) + ' 次'`。AUTH 只尝试 1 次也显示“尝试 2 次”；三次重试用尽显示 4；483 额外重试也整体多 1。

**修复**：直接用 `attempts`（每次真正的 `next()/ctx.llm.stream` 尝试都会赋值 1..N，483 额外重试 `attempts += 1`）。**验证**：`fallback.mjs` 断言 AUTH 文案为 `AUTH 401: bad key · 尝试 1 次`、三次可重试失败后 `detail.endsWith('尝试 3 次')`。

### F-08（低）source.provider/model 丢失

**原问题**：`fallbackOptionsFor` 把 assistant `source` 设为 `{kind: message.source.kind}`；DSH `ModelMessageSource` 要求 `provider/model`（`dsh-llm/src/message.ts`）。当前 `deepseek-official` 序列化器没有 replayState 时不读该字段所以通常不炸，但 Pi-ai 的 `foreignAssistant` 会写 `provider: undefined`，属契约违反。

**修复**：`projection.js` 生成 `{kind, provider?, model?}`（保留字符串字段），**删除 replayState**；其他投影逻辑不变。**验证**：`fallback.mjs` 断言 assistant call 的 source.provider='nuaa'、model='m'、没有 replayState、reasoning 块被移除、tool call 保留。

### F-09（低）campus_connect 说明不一致

**原问题**：工具描述“等待校园网/VPN 隧道就绪”、参数说明“默认 90000，范围 10000–180000”，实现默认 `CONNECT_TIMEOUT_MS=0`、clamp 0..180000（README 早已写默认立即返回）。

**修复**：`tools/campus-tools.js` 工具描述明确“默认启动后立即返回（timeoutMs=0）；传 timeoutMs（最大 180000）才会等待”；参数说明“省略时默认 0，范围 0–180000”；`output.schema` 增加 `alreadyRunning`；render 区分“已启动”“已在运行”。**验证**：`host-surface.mjs` 断言描述与参数说明；仅代码审阅。

### F-10（低）取消信号未观察

**原问题**：`requestFallbackDecision` 的 3/60s 计时器不看 `options.signal`；`nuaa_campus_connect` `execute(args)` 不取 `exec.signal`，180s 轮询期间取消仍继续打 DNS/HTTPS 并 delay；DSH 工具契约要求观察 `exec.signal`。另外 `campusState` 的 DNS 不是真正可取消（best effort），但网络请求会 destroy。

**修复**：`abort.js` 提供 `abortableDelay(ms, signal)`/`isAborted`/`abortedChunk`。`requestFallbackDecision(detail, sessionKey, signal)`：已 aborted 立即 `resolve('abort')`；否则加 abort 监听，触发时 `settle('abort')` 清理 Map/计时器/监听。`withFallback` 在主循环/退避/探测/等待/询问/回退重试后都检查 signal，取消就 `yield abortedChunk` 并结束（不再询问/回退）。`probeEndpoint(timeoutMs, signal)` 用 Node request `signal` 并统一返回 `ABORTED`；`campusState({signal})`；`campus-tools.js` execute 接收 `exec` 并把 `exec.signal` 传给 `campusState` 和 `abortableDelay`，轮询 abort 返回 `{ok:false,error:'aborted',hint:'已取消等待。'}`。
**复核补修**：`gateway-tools.js` 的 `nuaa_gateway_health` 也接 `exec` 并传 `exec.signal`（aborted 时不再发流）；`campus-tools.js` 的 status/diag 也接 `exec`；`resolvePaths`/`resolveCampus` 的每一步 DNS 经 `abortable(promise, signal)`，probeEndpoint 进行中 abort 的 `ABORT_ERR` 归一为 `ABORTED`；connect 在每次 awaited `campusState` 后、以及进入 awaiting-login 返回前再次检查 `isAborted`。四个异步工具（health/status/diag/connect）均已把 `exec.signal` 作为取消依据。
**验证**：`ask.mjs` 用 `AbortController` 验证 pending ask 取消与清理；`fallback.mjs` 用 deps `requestFallbackDecision→'abort'` 验证返回 `reason.kind='aborted'`/`failure.code='ABORTED'` 且不调官方流。复核后：`core.mjs` 测 `abortableDelay`、预先取消的 `probeEndpoint`/`resolvePaths`；`host-surface.mjs` 用已取消 signal 调四个异步工具，断言不触发网络/模型并返回 aborted；没有做真实长时轮询取消手测。

### F-11（低）页面静音跨会话

**原问题**：`sessionStorage` 固定键 `nuaa-gateway.mutedUntil`；在同一标签页会话 A 选“30 分钟内不再问”后，会话 B 的失败也会被页面静默 POST `fallback`，不弹窗（Host sticky 是按 session 的 Map，不一致）；静默分支只发 `fallback` 不续 Host sticky。

**修复**：`src/client/utils.cjs`：`muteKey(sessionId) = 'nuaa-gateway.mutedUntil:' + (sessionId || '(no-session)')`；`mutedUntil/muteFor` 按该 key。`fallback-gate.cjs` 逐个 ask 检查 `mutedUntil(ask.sessionId)`，静默项 POST `fallback-sticky`（同步 Host sticky），可见项进入队列。**验证**：`test/cases/client.mjs` 用假 `sessionStorage` 验证 A 静音不影响 B、键名带 sessionId；bundle 生成/加载测试。未做真实浏览器多会话手测。

### F-12（低）文档过期

**原问题**：`DEPLOY.md` 仍 2.3.0、旧 `Authorization: !!js`、maxTokens 262144、1,000,000、四工具；`docs/API-KEY-GUIDE.md`/`MULTIMODAL-NOTICE.md` 仍 384000；README/CHANGELOG/locale 写四工具、测试 24/25 项；`vendor/README` 说源码树没有安装器但实际有 27MB exe。

**修复**：重写 `README.md` / `DEPLOY.md` / `vendor/README.md`；更新 `docs/API-KEY-GUIDE.md`（参数、`apiKeyEnv` 凭证方式，删除 `headers.Authorization` 教程）；更新 `docs/MULTIMODAL-NOTICE.md` 示例（max_tokens 131072、contextWindow 272144、2.8.0）；locale zh/en 描述改五个工具；CHANGELOG 加 2.8.0 并改总数说明；新增 AGENTS/HANDOFF/WORKLOG；本文件与 ARCHITECTURE 重写。
**验证**：`test/cases/build.mjs` 断言 docs 六个文件存在、AGENTS 存在、locale 描述提到五；人工 grep 旧 stale 值只剩 CHANGELOG 历史与评审“原问题”引用。

### F-13（低）额度时间与 baseURL

**原问题**：reset 时间固定 `new Date(at + 8h)` 再取 UTC；baseURL 用 `new URL` 后只传 `host: hostname` 与 `path` 给 `https.request`（忽略 protocol/port），自定义 http/port 不生效；额度缓存 scope 用 key 长度+尾四位（理论碰撞）。

**修复**：`quota.js` `formatResetClock` 用 `Intl.DateTimeFormat('en-GB',{timeZone:'Asia/Shanghai', hourCycle:'h23'})` 并正确解析 `+00/+08:00/Z` 偏移；`gatewayAccountUrl` 校验 http/https；`fetchGatewayAccount` 按 URL 选 `node:http/https`，传 `hostname/port/path`，加响应错误事件与 `MAX_ACCOUNT_BODY_BYTES` 上限；`quotaStatus` 缓存 scope = Key SHA-256 + baseURL，并 catch `fetchGatewayAccount` 异常。
**验证**：`core.mjs` 用 `+08:00`/`Z` 都得到 13:42；`credentials.mjs` 起 127.0.0.1 动态端口 HTTP 服务，`fetchGatewayAccount` 用 `http://127.0.0.1:<port>/v1` 成功并验证 `Authorization: Bearer sk-local`，`/missing/me` 得到 `HTTP 404`；`gatewayAccountUrl` 检查 ftp/坏 URL 返回 null。

### F-14（低）resolvePaths 的 A/AAAA 比较与硬编码 IP

**原问题**：`agree` 比较 `resolve4`（仅 A）与 `lookup(all)`（可能 A+AAAA）完全相等 → 有 AAAA 的机器可能误报“三条不一致”；建议 `advice` 写死 `10.0.241.133`；`nuaa_campus_diag` 输出 schema 把可能为 null 的数组字段声明为 `type:'array'`（解析失败时输出校验会失败，和已修复过的 httpStatus 同类）。

**修复**：`probes.js` `resolvePaths` 新增 `resolve6`、`lookupV6`、`hasIPv6`；`agree` 只比较 `resolve4` / `lookup` 的 IPv4 部分 / `lookupFamily4`（三条都存在且集合相等才 true）；`diagnosticAdvice` 用观测到的 `resolve4[0]` 生成 hosts 建议，写清离校删除；IPv4 一致但 `hasIPv6` 时单独提示 fetch 可能选 IPv6。`tools/campus-tools.js` schema 的 `resolve4/resolve6/lookup/lookupFamily4` 改为 `['array','null']`，并更新 render。
**复核补修**：原实现 `lookupFamily4` 用 `lookup(family:4)` 只取单个地址，多条 A 记录时会与 resolve4/lookup 的全集不等而误报；现在改用 `lookup(family:4, all:true)` 取全集。`resolvePaths(signal, deps)` 支持注入假 DNS 与取消（`abortable`）。
**验证**：`host-surface.mjs` 断言 schema nullable 与 lookupV6/hasIPv6（并修正为 `hasIPv6.type === 'boolean'`）；`core.mjs` 用假 DNS 返回两条 A 记录，断言 `agree:true` 且 `lookupFamily4.length===2`；已取消 signal 下不调用 DNS 返回 `ABORTED`；另断言 `diagnosticAdvice` 不硬编码 IP。本轮实时 `resolvePaths()` 三路 IPv4 一致，AAAA 存在但当前 `lookup` 只返回 IPv4；没有真实网络故障注入。

### F-15（低）route 工具的 ok/scope

**原问题**：`agentDefaultModel` 缺席时 `await undefined` → `ok:true` 但未保存；`sessionController.selectModel` 内部会 `void saveSelection`，插件只标 `scope:'session'`，且立即读 `routingFacts` 可能看到旧默认值。

**修复**：`tools/gateway-tools.js`：`default` 分支要求 `typeof defaultModel?.saveSelection === 'function'`，否则 `ok:false` 带错误；`session` 分支在 `selectModel` 之后如果 `agentDefaultModel.saveSelection` 可用则显式 `await` 它（失败写 `error` 但不否定会话已切换），用 `routingFacts` 与 selected 比对，匹配才 `scope:'session+default'` 否则 `'session'`；非法 action 返回 `ok:false`；schema 补上 `providers/lastFallback/sticky`（status 返回已有）。
**验证**：`host-surface.mjs` 分别测无服务返回 false、有 fake controller/defaultModel 时 `scope:'session+default'`、selectedReq.sessionId、status providers、invalid action。

## 3. 同批修复的其它观察

原评审“其它观察”中已顺手修掉：

1. **无 code 的 failure 一律重试**：`isRetryable` 现在无 `code` 时看 `status`（408/429/5xx/未知形状可重试；其它 4xx 不重试）。
2. **已输出后流无 finish 被当成功**：`attemptOnce` 合成 `TRANSPORT` error finish 并 `yield`；`fallback.mjs` 有回归。
3. **回退已输出后失败误记 ok**：`attemptOnce` 增加 `onFinish` 观察；`withFallback` 的官方循环根据最后 finish kind 记 `ok`/`failed`。
4. **额度响应错误/大小**：`fetchGatewayAccount` 处理 response error/aborted、1MiB 上限、同步构造异常、`quotaStatus` catch。
5. **campus_diag schema null**（并入 F-14 修复）。
6. **route 工具 scope/服务缺席**（并入 F-15 修复）。
7. **zip 构建后端**：原 `build.mjs` 只用 `powershell.exe Compress-Archive`，本机 PowerShell 5.1 的 Archive 模块不可用导致 `node scripts/build.mjs` 在 zip 步骤抛错。已新增 `createZip()` 依次尝试 powershell.exe / pwsh / tar.exe -a 并验证产物非空；本轮完整构建成功（58 文件，约 26.5 MB，zip 约 26.1 MB，后端 pwsh Compress-Archive）。Windows 之外的平台仍走 tar.exe 尝试，未验证。
8. **Client 锁/队列**：FallbackGate 初始代码把当前 ask 存在 `askRef`，现在直接读 `queue[0]` 并保留 `queueRef` 供异步 answer 使用；生成测试通过。

### 3.1 独立只读复核后的补修（同属 2.8.0）

- **工具取消补全**：`nuaa_gateway_health`、`nuaa_campus_status`、`nuaa_campus_diag` 现在都接 `exec` 并向下传 `exec.signal`；`nuaa_campus_connect` 每次 awaited `campusState` 之后与 awaiting-login 返回前再检查 `isAborted`。`resolvePaths/resolveCampus` 的 DNS 每一步用 `abortable` race；`probeEndpoint` 进行中 abort 的 `ABORT_ERR` 归一为 `ABORTED`。对应测试在 `host-surface.mjs`（四个异步工具短路）与 `core.mjs`。
- **ask 队首计时**：`pendingAskViews()` 仍 claim 所有 pending 以停止 3s 计时，但只有队首获得 60s 计时；`settle` 后 `promote()` 下一个。测试 `ask.mjs` 用 `pendingAskTimerState()` 验证。
- **多 A 记录**：`lookupFamily4` 改为 `lookup(family:4, all:true)`；假 DNS 回归。
- **测试/文档小修**：`host-surface` 的 `hasIPv6` schema 断言改成 `boolean`；`dist` 检查在未构建时不再计为通过；README/AGENTS 的旧路径、ARCHITECTURE 的 `CampusChip`/`ok:false` 限定、`CODE-REVIEW` 结论已同步。
- 仍**未做**：FallbackGate 组件级（fake React）队列/静音→POST 的行为测试；真实浏览器/EasyConnect/长时取消手测。见第 4、5 节。

## 4. 验证记录

**环境**：Node v24.11.1；DSH 0.3.0-rc.2；仓库目录 `D:/CODING/WorkSpaces/dsh-plugin-nuaa-gateway`。

**已做**：

1. `npm test`（等价 `node test/smoke.mjs`）：所有模块按 `test/smoke.mjs` 编排执行，**71 passed / 0 failed**（最终执行）；失败会非零退出码。独立只读复核也两次运行了该套件（补修前 65 项、补修后 71 项）并检查了 DSH 0.3.0-rc.2 契约。
   - 新增补修回归：483 确认校外/重试耗尽、official 已输出后 error finish 记 failed、四个异步工具已取消短路、resolvePaths 多 A/AAAA/取消、ask 队首计时 promote、startEasyConnect 不存在路径、`abortableDelay`。
   - 未覆盖：FallbackGate 组件级队列行为、真实浏览器/EasyConnect 交互（仍列为未验证）。
2. `node scripts/build-client.mjs`：从 5 个 `src/client/*.cjs` 生成 `client.js`；`test/cases/client.mjs` 验证字节一致；VM 沙箱加载并验证两个 slot 注册；`node --check client.js` 语法通过。
3. 本地 127.0.0.1 HTTP server 测试 `fetchGatewayAccount` 的 http protocol + 动态 port + Authorization 头 + 404 错误。
4. 定向探针（上一轮修复前复现，本轮回归）：CONTEXT_WINDOW_EXCEEDED/IMAGE_OFFLOAD_REQUIRED 透传不调回退；AUTH 只有 1 次尝试且文案“尝试 1 次”；两个 pending ask 并存、互不覆盖；startEasyConnect 对不存在 exe 返回 `{ok:false,error:spawn-failed:…}` 而进程不崩；`formatResetClock` 对 `+00`/`+08:00`/`Z` 均为 13:42。测试编号已将它们固化（spawn 探针之外）。
5. `node scripts/build.mjs --dry-run` 输出指向 `../dist/dsh-plugin-nuaa-gateway`、`dsh-plugin-nuaa-gateway-2.8.0.zip`，并提示将重新生成 client.js；随后真实运行 `node scripts/build.mjs` 完成构建（58 个文件，约 26.5 MB，zip 约 26.1 MB；本机回退到 pwsh Compress-Archive）。

**未做/未验证**：

- 未用真实 `NUAA_GATEWAY_KEY` 调真实模型或 `/v1/me`（`SMOKE_LIVE=1` 未跑）。
- 未在浏览器/Dsh Desktop 页面中实际打开 FallbackGate 与 CampusChip 做视觉、焦点、多会话交互验收。
- 未用真实 DNS 故障/网络注入场景验证 `resolvePaths`；只用假 DNS 单测了多 A/AAAA/取消，并做了一次现场解析探针。
- 未验证旧 DSH 0.2.x；仅对 0.3.0-rc.2 源码契约核对。未在真实长时轮询中触发 `nuaa_campus_connect` 取消（已单测已取消 signal 的四个工具短路、`abortableDelay` 与 `resolvePaths` 取消）。
- 未在真实 Windows 上触发 EasyConnect spawn 成功/失败（用不存在路径进 Node 脚本验证 helper，并已加入默认测试）。
- FallbackGate 只测了生成 bundle 的加载/注册、utils 的按会话静音与源码一致性；组件级队列渲染/提交行为未有自动化测试。

## 5. 仍建议关注（不是回归）

- **Client 国际化/可访问性**：UI 文案仍是硬编码中文；弹窗无焦点捕获/初始聚焦。属既有体验债，不影响功能。
- **nuaa_gateway_health 单次探测**：有意绕过重试/回退；用户手动重跑即可。
- **DNS 底层无法强杀**：`dns.promises` 查询本身不能被真正终止；调用方经 `abortable` 立刻收到取消并返回，底层查询在后台自行结束（无未处理 rejection）。如要彻底释放，可考虑 worker，但收益低。
- **上下文限制常量会随网关变化**：若 NUAA 后续放开 272144，需同步改组 config/constants/tests/docs（见 AGENTS.md 不变量 1）。
- **真实模型/浏览器验证**：下一轮有人手/有 Key 时先按 `docs/HANDOFF.md` 的“建议的手工验证”跑一遍并记录到 `docs/WORKLOG.md`。


## 6. 2.9.0 后续（2026-12-14）

本轮不是重评 F-01～F-15，而是基于同版本 DSH 0.3.0-rc.2 的接口新增：

- **19 个 NUAA 模型全部接入**：`src/host/models.js` 为规范目录，`cordis.patch.yml` 为实际配置；`test/cases/config.mjs` 逐项断言二者一致，另断言 7 档 `reasoningEfforts` 与 provider 默认 `high`。容量用 `min(目录,272144)` / `min(目录,131072)`，默认模型 `deepseek-v4.1-flash` 仍为 272144/131072。
- **模型可见性选择器**：新增 Host `/api/nuaa-gateway/models` GET/POST、`settings.mutate` 保存（revision / STALE）、Client 按钮/弹窗/模型选单入口、五个 slot；默认 19 个全选，至少保留一个，保留已有模型字段和自定义模型。（2.10.0 已按用户要求收敛为右键校园状态灯、三个 slot，见第 8 节。）
- **思考档位**：七档来自 DSH schema；`off:null` 经 `thinkingFormat: deepseek` 变为 `thinking.type=disabled`，其它档发 `thinking.type=enabled` + `reasoning_effort`。

**本次验证**：`npm test` → **79 passed / 0 failed**（离线；fake SettingsForms + 127.0.0.1 quota fixture）。真实 `GET /v1/models` 返回 19 个模型；对 19 个模型各发一条 `max_completion_tokens: 32`、`thinking.type=enabled`、`reasoning_effort=high` 的小请求，**19/19 HTTP 200 且 reasoning_tokens > 0**；若干 `finish_reason=length` 是 32 token 上限所致。另用安装包 `@deepseek-ai/dsh-llm-pi-ai` 的 `Config` 验证了补丁 providers 配置（19 models、reasoning high、off:null）可被 schema 接受。

**未验证**：真实浏览器中的选择器视觉/焦点/IME/多标签页；在真实 DSH profile 上执行一次 settings 保存；`SMOKE_LIVE=1` 的 `/v1/me`；其它模型的合计上下文硬顶、全部档位与 `off` 的逐模型效果。以上未被写成已通过，详见 `docs/HANDOFF.md`。

## 7. 2.9.1 后续（2026-12-14）

- **F-16（新，已修复）**：`nuaa_campus_status` / `nuaa_campus_connect` / `nuaa_campus_diag` 的 `output.schema` 用了 `type: ['integer','null']` / `type: ['array','null']`。DSH 0.3.0-rc.2 的 JSON Schema 子集只接受单 type 字符串或 `oneOf`，`ctx.tools.register` 会抛 `JsonSchemaError`，使整份 `nuaa-gateway` 插件无法激活（`plugin_manager set_bundle` 报 `application: failed`）。修法：nullable 字段改 `oneOf: [{ type: 'integer' }, { type: 'null' }]` / `oneOf: [{ type: 'array', items: { type: 'string' } }, { type: 'null' }]`；`test/cases/host-surface.mjs` 新增全工具 schema 禁止 type 数组的回归（`npm test` 80 passed）。

**验证**：运行中 DSH 0.3.0-rc.2 `plugin_manager set_bundle` → `application: applied`，`include:nuaa-gateway` `fiberPhase: active`，`cordis_inspect Tool.listTools` 可见 5 个 `nuaa_*` 工具。**仍未验证** 真实浏览器 UI 与真实 settings 保存。

## 8. 2.10.0 后续（2026-12-14）

- **入口收敛（用户请求）**：移除 DSH 模型选单里的「NUAA 模型 · 管理…」（`conversation.input.model.options/nuaa-models`）与输入栏「NUAA 模型 x/19」按钮（`conversation.input.left/nuaa-model-button`）。模型选择器现在只由**右键** `conversation.input.left/nuaa-campus` 状态灯打开；左键保持原行为（非校内时拉起 EasyConnect，其它状态刷新）。删除 `src/client/model-button.cjs`、`ModelMenuOption`、`chevron()`、`triggerCss`/`menuOptionCss`；`src/client/plugin.cjs` 槽位由 5 个降为 3 个。
- **回归**：`test/cases/client.mjs` 的 slot 断言改为三个（`shell.overlay/nuaa-fallback-ask`、`shell.overlay/nuaa-model-picker`、`conversation.input.left/nuaa-campus`），并新增组件级用例（VM 沙箱 + 极简 React 桩）：右键 `onContextMenu` 调 `preventDefault` 且派发 `nuaa-gateway:open-models`，左键 `onClick` 不派发该事件、仍按 `look.action` 走。
- **验证**：`npm run build:client` → `client.js` 991 行；`npm test` → **81 passed / 0 failed**；`node --check client.js` 通过；`node scripts/build.mjs` → 67 个文件、约 26.74 MB，zip `dsh-plugin-nuaa-gateway-2.10.0.zip`（26.19 MB）。
- **未验证**：真实浏览器里右键菜单的弹出/视觉/焦点返回，以及运行中 DSH 重新加载后的 UI；本文件不把这些写成已通过。

## 9. 2.11.0 上下文容量例外（2026-12-14）

- 用户要求把 `deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 的 `contextWindow` 改为 1.02M（目录标称 1024000）。F-01 的“默认模型用 272144”仍成立：`deepseek-v4.1-flash` 仍是 272144 / 131072，其它非例外模型仍按 `min(目录 context_window, 272144)` 封顶，`maxTokens` 全部仍按 `min(目录 max_tokens, 131072)`。
- 实现：`NUAA_LARGE_CONTEXT_MODEL_IDS` + `GATEWAY_LARGE_CONTEXT_LIMIT = 1024000`（`src/host/models.js` / `constants.js`），`cordis.patch.yml` 4 个条目同步；`test/cases/models.mjs` / `config.mjs` 回归。`npm test` → 82 passed / 0 failed。
- **未验证**：这四个模型的实际网关合计硬顶没有逐模型实测；当前取值来自 `/v1/models` 目录/网站标称 + 用户要求。若出现 `CONTEXT_WINDOW_EXCEEDED`，需要重新核实并回调。F-01 的“严格不超 272144”只适用于默认/其它非例外模型。+

## 10. 2.12.0 三标签模型菜单（2026-12-14）

- **用户请求**：把右键模型选择器扩展为「模型选择 / 模型计价 / 模型设置」三页；参考本仓库的 API 实测总结做本地计价；设置页可调默认思考强度、上下文和最大输出等。
- **本地计价**：新增 `src/host/pricing.js`（2026-12-14 基准价快照，CNY/1M tokens，含输入/输出/缓存读/缓存写与 `deepseek-v4.1-flash` 工作日高峰时段）与 Client `model-pricing.cjs` 试算 helper。`GET /models` 返回 `pricing`；UI 明确只做基准价估算、不含动态 discounts、以 `/v1/me` 为准。实时 `/v1/models` 的 19 项 base tiers 与快照逐字段一致。
- **模型设置**：新增 `NUAA_MODEL_LIMITS`（目录标称与 1,024,000 的较小值）、`saveNuaaModelState` 校验（安全正整数、上下文上限、输出上限、`maxTokens < contextWindow`、仅已接入规范模型等）与兼容 wrapper；一次 `settings.mutate` 写 models 与可选 provider `reasoning`，保留其它字段/自定义模型。GET 返回 `reasoning/settings/pricing/limits`；POST 接受可选设置字段。
- **DSH 契约限制**：`llm-pi-ai` 模型 schema 只有 `name/contextWindow/maxTokens/input/reasoningEfforts/compat`，默认思考档位只有 provider 级 `reasoning`（adapter 从它生成 `modelInfo.defaultEffort`）；没有按模型持久化 default effort 的官方字段。本版设置页明确标注该档位为所有 NUAA 模型共用，没有伪造 per-model 字段或 monkeypatch DSH；会话里显式选档仍覆盖。
- **Client**：`model-picker.cjs` 改为 ARIA tabs 三页 + 键盘左右/Home/End，共享保存/取消；模型选择保持原行为；新增价格表、本地试算器、设置默认档位/逐模型数字输入/行内校验/恢复默认/搜索。`model-styles.cjs` 加三标签/价格/设置响应式样式；`writeModelConfig` 扩展 POST；新 helper `model-preferences.cjs`。
- **测试**：`npm test` → **89 passed / 0 failed**；新增 Host pricing/state/save/validation/HTTP 与 Client helper/计价/设置校验回归；`client.mjs` 用无 DOM 的 hooks 桩渲染验证三标签加载、方向键切页、改 token 重算、非法设置禁用、修正与保存 payload/关闭。
- **未验证**：真实浏览器视觉/焦点/IME/多标签页、真实运行中 DSH settings 保存/刷新仍未手测；hooks 桩不是浏览器；动态折扣、缓存计费、逐模型真实容量/档位仍未验证。

## 11. 2.13.0 探测耗时收紧（2026-12-15）

本轮没有新增/关闭 F-01～F-16，也没有改变任何安全边界；只收紧探测预算与并发（用户直接请求）。F-10 的取消语义仍是硬要求。

- **问题**：不可达（路径被黑洞）时 `campusState` 最坏 12.5s（`probeEndpoint` 单次 6s × `PROBE_ATTEMPTS=2` + 500ms 间隔），而且**完整超时后还会重试**；`resolveCampus` 的 DNS 查询没有自己的超时，还串行排在 HTTPS 探测之前；`campusStatus` 串行等 `/v1/me`（冷查询 6s），`launchCampusClient` 复用它，于是「左键 → EasyConnect 窗口」也被额度查询拖住。
- **修复**：`constants.js` 新增 `PROBE_TIMEOUT_MS=3000`、`DNS_QUERY_TIMEOUT_MS=3000`；`abort.js` 新增 `raceTimeout`（promise 结算即清计时器）；`probes.js` 的 `probeEndpoint` 默认 3s、`campusState` 只在「`httpStatus===null` 且错误不是 `TIMEOUT`/`ABORTED`」时重试一次、DNS 与探测并发、`resolveCampus` 并发启动 A/AAAA（仍按 A 在前）且每条查询 3s 上限；`campus.js` 抽出不含额度的 `campusProbe`，`campusStatus` 用 `Promise.all` 并发额度，`launchCampusClient` 只等探测，连接响应不再带 `quota`。
- **回归**：`core.mjs` 新增 `raceTimeout`、TIMEOUT 不重试（探测只调用一次）、瞬时错误重试一次并第二次成功、DNS 超时不挂起、A/AAAA 并发与地址顺序、DNS 与探测并发（阈值断言）；`host-surface.mjs` 新增 `campusStatus` 的探针 + 额度结构（离线 `NO_KEY`）与 `launchCampusClient` 的客户端缺失分支/不含 `quota` 字段。`npm test` → **98 passed / 0 failed**。
- **未验证**：真实黑洞/慢 DNS/慢 EasyConnect 的墙钟秒数没有实测；并发阈值断言（<350ms）只是离线回归，不是真实网络性能；真实浏览器观感未验收。
- **边界**：`src/client/*` 与 `client.js` 未改动；`exec.signal` 取消链路、自愈透传、零输出边界、EasyConnect 安全 spawn、DSH owner-only 路由都不变。

## 12. 2.14.0 本地用量与真实单价推断（2026-12-15）

本轮没有新增/关闭 F-01～F-16，是按用户新需求扩展计价页；不是一次新的安全审计。F-10 的取消语义、自愈透传与 owner-only 路由边界保持不变。

- **需求/实现**：`llm/stream` 只对 NUAA provider 包 `monitorUsageStream`，从 DSH `usage` StreamChunk 取互斥 token 计数（未缓存 input/cacheRead/cacheWrite/output，output 已含 reasoning；核对 DSH 0.3.0-rc.2 `TokenUsage` 与 pi-ai `parseChunkUsage`）。首次尝试与 `__nuaaRetry` 重试都在源头各包一次；官方回退流没有被包装，不会误计。`usage.js` meter 用 `/v1/me` `budget_spent` 增量与 pending token 向量配对；混合模型、跨时段/日期批次、周期重置/spent 回退、零增量（重试后）丢弃并计数；无 pending 的正增量记 `unattributedCost`；默认仅内存，可选 `usageStorePath`。
- **推断**：`price-inference.js` 以模型 + Asia/Shanghai 本地日期 + 模型 schedule 时段分桶；每条观测一条线性方程，活动列归一化后算秩，秩不足返回 `underdetermined/needed/prices:null`；满秩时枚举活动列子集做带非负约束的最小二乘，返回 `prices`（未观测分量为 null）、`rank/samples/rmseCny/maxResidualCny/status`（`ok`/`boundary`/`inconsistent`）。时间桶分隔峰谷与跨天调价；`mixedPeriods` 观测不参与求解。
- **UI/路由**：`GET /api/nuaa-gateway/usage`（owner-only、只读）返回用量与推断报告；`model-picker.cjs` 计价页新增有效价 SVG 柱状图、按日期/时段的推断单价表、基准倍率/样本/残差/欠定状态、监测来源/错误/未归属/跳过计数、刷新与空态，并保留试算与基准快照。界面明确「推断价不是账单；短期有效；以 /v1/me 实扣为准」。
- **回归**：`test/cases/usage.mjs` 新增 13 条（Client helper、时区/时段、NNLS/未观测列 null/共线欠定/噪声、分桶/跨时段排除、meter 配对/混合模型/重置/零增量、包装透传/只记最后 usage、文件存储往返/损坏、127.0.0.1 端到端假 `/v1/me`）；`host-surface.mjs` 改四条路由；`client.mjs` hooks 桩断言图表/时段表/倍率/欠定/刷新。`npm test` → **111 passed / 0 failed**，exit 0；`npm run build:client` → `client.js` 2160 行 / 121,344 bytes，字节一致断言通过。
- **未验证**：没有用真实 Key 在真实扣费下验证推断（共享 Key、失败/重试计费、6 位小数舍入、动态折扣、入账时序都可能污染）；真实浏览器视觉/焦点/窄屏、真实 profile 的 `usageStorePath` 持久化、`SMOKE_LIVE=1` 都未手测。不得把合成/假服务测试写成真实扣费验证。

## 13. 2.15.0 本地记录价格表与计价页清理（2026-12-16）

本轮没有新增/关闭 F-01～F-16，是按用户新需求调整计价页；F-10 的取消语义、自愈透传与 owner-only 路由边界保持不变。

- **用户请求**：删除模型计价页的本地价格试算；新增记录价格功能，方便把已获取的时段价格记录下来；允许编辑价格表，包括不同时段不同价格。
- **实现**：删除原「本地费用试算」卡与 Client 试算 helper（`model-pricing.cjs` 只保留显示/时段标签）。新增 `src/host/price-book.js` + `GET/POST /api/nuaa-gateway/prices`：整表校验后原子替换（≤500 条、唯一 ID、已知 NUAA 模型、非空时段、非负数字单价至少一项、窗口/备注长度），默认仅内存，可选 `priceStorePath` 写本地 JSON（原子 rename、损坏忽略、不含 prompt/响应/Key）。推断表每时段行新增「记录价格」按钮（同模型+同一时段会更新，欠定/无有限价禁用），把 `prices` 映射为四项单价与时段说明、日期/样本备注写入「已记录的价格」表；该表可新增/删除/编辑模型、时段、时段说明、四项单价与备注，整表「保存价格表」并显示行内校验、持久化/仅内存、最后保存时间和存储错误。基准价快照保留为只读参考，界面与文档继续写「以 /v1/me 实扣为准」。
- **安全/边界**：`/prices` 仍经 `connection.fetch.register` owner-only exact route；Host 仅接收结构化 JSON，不存 prompt/响应/Key；非法 POST 返回 400 且不改变旧表；未改动 settings 写入路径、DSH 内部字段、模型暴露或客户端入口。
- **回归**：新增 `test/cases/price-book.mjs` 7 条；`host-surface.mjs` 改五条路由；`models.mjs` 更新 Client 计价 helper 断言；`client.mjs` hooks 桩更新为「试算区不存在 + 价格表读取/记录推断价/编辑/保存/新增/删除」。`npm test` → **118 passed / 0 failed**，exit 0；`npm run build:client` 后 client.js 与源码字节一致。
- **未验证**：真实浏览器/Dsh Desktop 的新表交互/视觉/焦点/IME/窄屏与多标签页、真实 profile 的 `priceStorePath` 持久化、`SMOKE_LIVE=1` 整包均未手测；hooks 桩不是 DOM 测试。价格表是用户记录，不是账单或实扣证据。

## 14. 2.16.0 网关拉取模型/设置与逐模型设置锁（2026-12-17）

本轮没有新增/关闭 F-01～F-18，是按用户新需求增加显式网关拉取与设置锁；F-10 的取消语义、自愈透传与 owner-only 路由边界保持不变。

- **用户请求**：模型选择页增加「拉取模型」、模型设置页增加「拉取模型设置」，从网关拉取当前模型与上下文长度；不影响原有功能，方便用户自定义上下文长度；每个模型增加「设置锁」，锁定后对应设置不会被自动替换。
- **确认决策**：拉取模型合并网关新模型并允许接入（新模型默认不勾选；已在 DSH settings 中的自动勾选；网关未返回的保留并标记）；拉取设置填网关标称值，未锁定草稿直接覆盖并提示，`max_tokens >= context_window` 钳制为 `context_window - 1`；锁只防自动替换、不禁止手动编辑；锁存 Host 可选 JSON（`modelLockStorePath`），未配置仅内存；内置 19 默认目录与计价页不变。
- **Host 实现**：新增 `src/host/gateway-catalog.js`（显式 `/v1/models` 拉取、嵌套 `model_info` 解析、内置+新增运行期目录、缺失标记与 limits）与 `src/host/model-locks.js`（锁校验/整表替换/可选 JSON 存储）。`models.js` 的 read/save/validation/compose 接受可选 catalog；只有当前运行期 catalog 中的新 id 才能保存，写出的新模型字段仍只有 DSH schema 允许的 6 项；无 catalog 调用保持原 19 模型行为。新增 `POST /api/nuaa-gateway/models/fetch`、`GET/POST /api/nuaa-gateway/models/locks`，现有 `/models` 响应附加 `locks`；全部 owner-only，不返回 Key。
- **Client 实现**：`model-settings.cjs` 增加 fetch/locks HTTP helper；`model-preferences.cjs` 增加目录合并、标称设置应用、锁定跳过与钳制纯函数；`model-picker.cjs` 增加两个拉取按钮、每行设置锁、提示与锁元数据；`model-styles.cjs` 增加中性提示/网关标记/锁按钮样式；`client.js` 由 `renderClientBundle` 重新生成（168,042 bytes）。
- **安全/边界**：不伪造 DSH 模型 schema 字段（无锁字段），不 monkeypatch DSH；新模型/设置/锁都只由显式按钮触发，不在模型请求中自动同步；锁文件只存模型 id 与元数据，不含 prompt/响应/Key；网关标称值不等于实际硬顶（默认模型 272144），界面保留提示。
- **回归**：新增 `test/cases/catalog.mjs` 8 条；`host-surface.mjs` 改七条路由；`client.mjs` 新增拉取/锁 hooks 桩渲染用例；`npm test` → **127 passed / 0 failed**；`node --check client.js` 通过；`client.js` 与源码字节一致。
- **验证/未验证**：已用本机已存 Key 对真实 `GET /v1/models` 做只读拉取（200，19 个模型，嵌套 `model_info` 解析成功；未打印 Key；本次无新增模型）。**未验证**：真实浏览器视觉/焦点/IME/多标签页、真实 DSH settings 保存/重载与目录刷新、真实 DSH 里的拉取/锁操作、真实 profile 的 `modelLockStorePath` 重启持久化、`SMOKE_LIVE=1` 整包。目录快照不落盘，重启后需再点「拉取模型」重新发现已保存的新模型。

## 15. 2.16.1 拉取后更新内置模型显示名（2026-12-17）

- **用户反馈**：拉取模型后名称和之前一样；确认 2.16.0 只给新增模型使用网关 `display_name`，内置 19 个保留规范名称。按用户要求改为显式拉取后也更新内置模型显示名。
- **实现**：`gateway-catalog.js` 的 `builtinEntry` 使用网关 `display_name` 作为有效 `name`（重名追加 id）；`models.js` 的 `composeModels` 对本次已拉取的模型保存时覆盖 `name`；网关未返回的模型保持原名，未拉取时行为不变。其它字段（`compat/input/reasoningEfforts` 等）与未识别自定义模型继续保留。
- **回归**：`catalog.mjs` fixture 增加 `deepseek-flash` 的显示名变化，覆盖解析/目录合并/read/save/Client 合并；`client.mjs` hooks 桩断言行/列表显示新名称。`npm test` → **127 passed / 0 failed**。
- **未验证**：同 2.16.0；真实 DSH 保存后模型选单/目录刷新未手测。

## 16. 2.16.2 模型名称持久化到设置锁 JSON（2026-12-17）

- **用户请求**：模型名称持久保存；抓取模型名称后写入之前保存设置锁的 JSON 文件；每次启动从文件读取，不直接使用硬编码值。
- **实现**：`model-locks.js` 的同一个 `modelLockStorePath` JSON 增加 `names`（id→显示名）与 `namesUpdatedAt`，增加 `nameMap()`/`replaceNames()`，兼容无 `names` 的旧文件；`plugin.js` 启动先建 lockBook 再以 `nameMap()` 初始化 `createGatewayCatalog({names})`；`/models/fetch` 成功后 `locks.replaceNames(catalog.names())` 写回文件；`gateway-catalog.js` 的 `builtinEntry` 使用持久化名称并标 `nameFromGateway`，`models.js` 的 `composeModels` 据此覆盖保存的 `name`。
- **回归**：`catalog.mjs` 覆盖名称写锁文件/跨 Host 实例读名称/`createGatewayCatalog({names})`；`npm test` → **127 passed / 0 failed**。
- **未验证**：同 2.16.0；真实 DSH profile 的 `modelLockStorePath` 重启持久化与模型选单刷新未手测。

## 17. 2.16.3 修复重启后模型名回退硬编码（2026-12-17）

- **用户反馈**：重启 DSH 后模型名仍显示硬编码值，而不是之前获取并保存的名称。
- **根因**：本机 profile 未配置 `modelLockStorePath`，2.16.2 的锁/名称因此只在内存，profile 下也没有锁 JSON 文件；同时插件不会从 DSH settings 已保存的 `providers.nuaa.models[].name` 回填名称。
- **实现**：`model-locks.js` 增加 `defaultModelLockStorePath` / `MODEL_LOCK_STORE_FILE_NAME`；`plugin.js` 未配置路径时默认写 `<DSH_PROFILE_DIR>/nuaa-gateway-model-locks.json`（无环境变量回退 `~/.dsh/...`），显式路径优先、`false` 仅内存。`gateway-catalog.js` 增加 `seedNames`（只补缺失、不覆盖锁文件或本次网关名称）并按锁文件上限过滤；`models.js` 的 read/save 从 DSH settings 回填已保存名称；`test/fixtures/host.mjs` 默认注入 `modelLockStorePath: false` 隔离测试。
- **回归**：`catalog.mjs` 新增 3 条（默认路径、settings 回填/优先级、默认持久化跨实例与 `false` 仅内存）；`npm test` → **130 passed / 0 failed**。
- **未验证**：真实 DSH 重启后的默认锁文件写入与真实浏览器界面未手测；升级后需重启 DSH，并点一次「拉取模型」写入完整名称映射。

## 18. 2.17.0 模型计价高峰时段编辑页（2026-12-17）

- **用户请求（已确认范围）**：把「模型计价」页只读的计价高峰时段识别文字改为点击打开的独立编辑页；页面需要周一至周日选择与每天钟表形式的时段选择。确认调整对象是**影响本机推断分桶的模型高峰时段规则**，不是「已记录的价格」表的自由文本备注。
- **Host**：新增 `price-schedules.js`：规则校验（倍率有限且 >1、星期 1–7 非空唯一、`HH:MM`、`24:00` 仅作结束、同日不重叠、≤64 槽、空时段合法）、稳定签名、`createPriceScheduleBook` 与默认 profile JSON 存储；`price-inference.js` 抽出 `periodForSchedule` 并让 `inferPriceBuckets` 接受显式规则；`usage.js` 记录批次 `scheduleKey`、旧规则观测计入 `skippedStaleSchedules` 并从推断/图表排除、跨规则混合批次计入 `skippedMixedPeriods`；`routes.js` 增加 owner-only `GET/POST /api/nuaa-gateway/schedules`；`plugin.js` 装配 `priceScheduleStorePath`（默认 profile JSON，`false` 仅内存）并注入 meter；`testing.js` 导出测试缝；插件夹具默认关闭该持久化。
- **Client**：新增 `model-schedule.cjs` 与 `model-clock.cjs`；`model-picker.cjs` 增加顶部与基准表入口、独立编辑页（七星期、逐日多时段、24 小时钟面两步选择、倍率、复制、行内校验、实时预览、恢复默认、保存与刷新用量）；Escape 按「钟表弹层→编辑页→弹窗」层级；`model-styles.cjs` 与 `constants.cjs` 同步。`client.js` 由 `npm run build:client` 重新生成（236,828 bytes）。
- **契约边界**：规则只影响本机推断与记录时段说明，不改变网关实际扣费；界面与文档保留「以 `/v1/me` 实扣为准」。旧规则观测不按新规则重算；恢复默认规则后可重新使用。文件只保存模型 id、倍率、星期/起止时间与时间戳，不含 prompt/响应/请求头/Key。
- **验证**：新增 `test/cases/price-schedules.mjs` 12 条；更新 `host-surface.mjs`（八条路由）与 `client.mjs`（新 hooks 桩用例）；`npm test` → **143 passed / 0 failed**；`npm run build:client` 与 `node --check client.js` 通过。
- **未验证**：真实浏览器/Dsh Desktop 的钟表弹层视觉、焦点/IME/窄屏与多标签页；真实 DSH profile 的 `priceScheduleStorePath` 重启持久化；真实网关扣费下按自定义时段推断（推断价不是账单）。hooks 桩不是 DOM/浏览器验收。

## 19. 2.17.1 max_completion_tokens 硬顶与超限自动修复（2026-12-25）

- **用户反馈**：有时出现 `INVALID_REQUEST 400: ... Range of max_completion_tokens should be [1, 393216]`。
- **根因/证据**：真实会话日志（CKYF-2027、JLC-Sourcing-MCP）中失败请求的 `request/header.config` 为 `nuaa/deepseek-flash` + `maxTokens:1023999`；profile 保存该值。DSH `llm-pi-ai` 把模型条目显式 `maxTokens` 物化为默认 `max_completion_tokens`，而网关部分工具/回退路由只接受 `[1,393216]`。直连网关测试中同值有时 200（路由不同），解释「有时报错」。另测 `deepseek-v4.1-flash` 最多 272144、`minimax-m4` 最多 262144；未逐模型穷举全部路由。
- **实现**：`constants.js` 新增 `GATEWAY_MAX_COMPLETION_TOKENS=393216` 与 `CLAMPED='__nuaaClamped'`；`models.js` 收紧 `NUAA_MODEL_LIMITS`、新增 `clampNuaaRequestMaxTokens` 与启动修复 `repairNuaaModelMaxTokens`（保留其它字段、带 revision、只读/冲突不写）；`gateway-catalog.js` 收紧内置/新增模型 `limits.maxTokensMax`；`plugin.js` 在 `apply` 触发修复、以 `{prepend:true}` 注册 `llm/stream` 并对超限请求用副本递归一次（不修改 DSH 冻结请求）；`model-preferences.cjs` 拉取设置再按 `limitOf(maxTokens)` 钳制，`model-picker.cjs` 更新提示；`client.js` 重新生成（237,201 bytes）。
- **回归**：`models.mjs` 新增/更新 limits、拒绝 393217、启动修复 1023999/上下文钳制/只读/幂等、`apply` 修复与 `prepend`、运行时副本钳制与未超限直通；`catalog.mjs`/`client.mjs` 更新 393216 期望；`npm test` → **147 passed / 0 failed**。
- **未验证**：真实 DSH 重启后启动自动 `settings.mutate` 的时机与 `llm-pi-ai` 重载；真实浏览器提示；`SMOKE_LIVE=1`；`../dist` 重建；全部 19 模型各路由的真实 `max_completion_tokens` 硬顶。

## 20. 2.17.2 修复启动期设置写入导致 DSH 无窗口（2026-12-26）

- **用户反馈**：DSH 桌面端启动后进程挂在后台、无法打开界面。
- **根因/证据**：2.17.1 的 `plugin.apply()` 为 `async` 且末尾 `await repairNuaaModelMaxTokens(ctx)`；当 profile 的 `providers.nuaa.models[].maxTokens` 超限（`deepseek-flash=1023999`）时调用 `settings.mutate`。用真实 dsh-desktop-host 进程复现：停在 `runProfile` 阶段、不发送 `ready`；用 inspector 与 DSH 源码确认 `settings.mutate → configEditor.edit → hmr.runExclusive` 与启动期 HMR 配置刷新中的 `loader.await()`（等待 `apply` 返回）互等形成死锁。profile 副本二分证明仅 `@local/dsh-nuaa-gateway` 触发；钳制 `maxTokens` 或移除该 bundle 即恢复 `ready`。
- **实现**：`plugin.js` 的 `apply` 恢复同步；`models.js` 新增 `scheduleNuaaModelMaxTokenRepair(ctx, { delayMs })` 与 `STARTUP_REPAIR_DELAY_MS=1000`，经 `ctx.effect` 注册可取消的延迟定时器（`unref`），到期后调用原有 `repairNuaaModelMaxTokens`（保留字段/revision/只读跳过语义不变）；`plugin.js` 改用延迟调度；`testing.js` 导出新函数/常量；注释与文档写明禁止在 `apply` 内等待配置写入。
- **回归**：`models.mjs` 更新 apply 测试（`apply` 非 async、返回 `undefined`、apply 期间 `mutate` 0 次、延迟后修复一次并钳到 393216、`prepend` 保持），新增定时器取消测试与静态守卫（禁止 `async function apply`、`await repairNuaaModelMaxTokens`、`settings.mutate(`）；`npm test` → **149 passed / 0 failed**。
- **真实宿主验证**：本机 DSH 0.3.0-rc.4 宿主进程 + profile 副本（未触碰真实用户配置）：约 2s 内 `ready`；延迟约 1s 后副本 `cordis.patch.yml` 的 `deepseek-flash.maxTokens` 由 `1023999` 变为 `393216`，进程保持正常。
- **未验证**：真实 Electron 窗口点击与真实用户 profile（下次启动 DSH 时由延迟修复写入）；`SMOKE_LIVE=1` 整包；`../dist` 未重建（仍 2.12.0 产物）。

## 21. 2.18.0 DSH 0.4.0-alpha.1 兼容性更新（2026-12-26）

- **现象/根因**：本机 DSH Desktop Runtime 已是 0.4.0-alpha.1；profile 中 `@local/dsh-nuaa-gateway@2.17.2`（link 到本仓库）因 `engines.dsh: ^0.3.0-rc.2` 不匹配 prerelease 0.4.0，被 DSH 以 `incompatible-version` 整包跳过（`rows: []`），插件工具/回退/状态灯/模型菜单均未加载。不是运行期接口报错。
- **升级指南核对**：已读安装包 `docs/upgrade-guide/README.md` 与 v0.3.0-rc.2→rc.3→rc.4→v0.4.0-alpha.1 指南；相关项：`cordis-event-options`（插件已用 `{ prepend: true }`，0.4 运行时接受）、`cordis-associate-colon`（无关联点号服务键）、`pi-ai 1.10/1.11 model catalog changes`（自定义 `nuaa`/`aliyun` provider 使用显式模型表；installed pi-ai 1.11.0；`dsh-llm-pi-ai.Config` 校验通过）、`compaction-basic` 保留/摘要变更（插件未配置 `compactionRetries`/`retain*`；阈值默认 0.8 / 65536 与 `CONTEXT_WINDOW_EXCEEDED`/`IMAGE_OFFLOAD_REQUIRED` 处理不变）。agent factory、`agent/request-finish`、auxiliary model、workspace environments、CUA、exec-host、subagent 等指南项不涉及本插件接口面。
- **接口复核**：`llm/stream` waterfall 与 `GenerateOptions`/`StreamChunk`/`TokenUsage` 字段不变且自定义标记透传；`tools.register` 契约不变，5 个工具的 `parameters`/`output.schema` 均通过 `assertObjectJsonSchema`；`settings.describe/mutate` 与 volatile 路径、`connection.fetch.register` owner-only exact route、`sessionController.selectModel`/`agentDefaultModel`/`credentials.resolve`、`dsh-llm-deepseek/src/serialize.ts:151` 的 `options.system` 合并、Client slot 与 `window.__ModuleLoader__.load` 格式均兼容。无需改 Host/Client 运行逻辑。
- **实现**：`package.json` 版本 → `2.18.0`；`engines.dsh` → `^0.3.0-rc.2 || ^0.4.0-alpha.1`（保留 0.3.x，新增已验证的 0.4.0-alpha.1+）；`dsh.client.inject` 补 `@deepseek-ai/dsh-client-ui-conversation`；`src/client/model-picker.cjs` 设置页提示去掉硬编码 `0.3.0-rc.2` 并重建 `client.js`（237,196 bytes / 4318 行）；同步注释、`test/cases/build.mjs`/`models.mjs` 与文档。
- **验证**：`npm run build:client`、`node --check client.js`、`npm test` → **149 passed / 0 failed**（默认离线，数量不变）；DSH 0.4 semver 实测新范围接受 0.3.0-rc.2/rc.4 与 0.4.0-alpha.1+，拒绝 0.4.0-alpha.0 与 0.5.0-alpha.1；5 工具 schema 与 `cordis.patch.yml` 通过 DSH 0.4 对应校验；运行中 DSH 0.4.0-alpha.1：`list_bundles` 显示 2.18.0 且无 `incompatible-version`，`set_bundle` 返回 `applied`，`list_plugins` 的 `include:nuaa-gateway` 为 `active`（total 269），`cordis_inspect` Host `Tool.listTools` 含 5 个 `nuaa_*` 工具，Client `Slots.listSubTree` 显示 `shell.overlay` 的 `nuaa-fallback-ask`/`nuaa-model-picker` 与 `conversation.input.left` 的 `nuaa-campus` 为 active。
- **未验证**：真实浏览器视觉/焦点/IME/多标签页；真实模型请求/`SMOKE_LIVE=1`/`/v1/me`；运行中 settings 页保存；0.3.0-rc.2/rc.4 宿主本轮未重跑；`../dist` 未重建（仍 2.12.0 产物）；不支持 0.4.0-alpha.0。
