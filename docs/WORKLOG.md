# 工作日志（追加式）

> 约定：**只追加、不覆盖历史**；每条记录日期、范围、改动、验证与遗留。新条目放末尾。

## 2026-12-14 · 分析阶段（v2.7.5 基线）

- 通读 `index.js`（1519 行）、`client.js`、`cordis.patch.yml`、`test/smoke.mjs`、`scripts/build.mjs`、`install.ps1` 与现有文档。
- 对照本机 DSH 0.3.0-rc.2 安装包源码核对：`llm/stream` waterfall、`GenerateOptions`、`StreamChunk`、`credentials.resolve`、`agentDefaultModel`、`sessionController.selectModel`、`connection.fetch.register`、`tools` 契约、`compaction-basic` 阈值公式。
- 产出第一版 `docs/ARCHITECTURE.md` 与 `docs/CODE-REVIEW.md`（F-01～F-15，2 高 / 4 中 / 9 低）。
- 复现/证据：
  - `node test/smoke.mjs` 输出“通过 40 项”后最后一条未 await 的 483 测试才打印 ✓；实际 41 条；`js-yaml` 缺失导致两条 YAML 检查显示“跳过”。
  - 单个 AUTH 失败 detail 显示“尝试 2 次”（实际 1 次）。
  - 两个并发 AUTH 失败：3.2s 内未回答任何 ask 时 `fallbackCalls` 已 1（先到被 `pendingAsk` 覆盖）。
  - `spawn` 不存在 exe：`try/catch` 未捕获，未处理 `'error'` 事件致 Node 退出码 1。
  - 实时 `resolvePaths()` 三组 IPv4 均为 `10.0.241.133`，`agree:true`；`resolve6` 返回 `2001:da8:1006:1001::101`（AAAA 存在）。
  - `fallbackOptionsFor` 的 `system` 含通知；assistant `source` 被削为 `{kind:'model'}`；首条 system-role 消息未改。
- 未改源码；此阶段只新增文档与 README 链接（当时 README 末尾追加分析文档入口）。

## 2026-12-14 · 修复/拆分阶段（v2.7.5 → v2.8.0）

**目标**：修复 CODE-REVIEW F-01～F-15；按功能拆 Host/Client；测试重构；文档支持多轮交接。

**计划（开始时的范围）**：

- Host：`index.js` → `src/host/*`（constants/state/failures/abort/projection/ask/probes/process/quota/campus/health/fallback/routes/testing/plugin）；`tools` 再拆 gateway/campus。
- Client：`client.js` → `src/client/*.cjs` + `scripts/build-client.mjs` 生成；新增测试验证生成物与源码一致。
- 测试：`test/smoke.mjs` → `test/cases/*` + `test/fixtures/host.mjs` + `test/support/{mjs,yaml.mjs}`；去掉外部 js-yaml 依赖。
- 文档：重写 ARCHITECTURE/CODE-REVIEW/README/DEPLOY，新增 AGENTS/HANDOFF/WORKLOG，更新 API 指南/多模态通知/vendor/locale/CHANGELOG。
- 版本：package.json → 2.8.0；`engines.dsh: ^0.3.0-rc.2`；files 加 `src`；scripts 加 test/build/build:client。

**实际完成**：

- Host 拆分按计划完成，`index.js` 9 行；工具拆为 `src/host/tools/gateway-tools.js`（health/route）与 `src/host/tools/campus-tools.js`（status/diag/connect），`tools/index.js` 汇总。
- Client 拆分 5 个 `.cjs`（constants/utils/fallback-gate/campus-chip/plugin）；`scripts/build-client.mjs` 零依赖模块表打包；`client.js` 重新生成（约 22KB/491 行）。
- `scripts/build.mjs` 真正构建前调用 `buildClientBundle(root)`；dry-run 提示会重新生成。
- 修复：
  - `cordis.patch.yml` `contextWindow: 272144`（F-01）；
  - `SELF_HEALING_CODES` + `withFallback` 透传 `CONTEXT_WINDOW_EXCEEDED`/`IMAGE_OFFLOAD_REQUIRED`（F-02）；
  - `process.js` `startEasyConnect` 异步 error 处理（F-03）；
  - `pendingAsks` Map + 独立计时器 + `{asks}` GET / 精确 POST（F-04）；
  - 全部测试重构/await/离线化 + 自研 YAML 子集解析器（F-05）；
  - `nuaa_campus_connect` 去掉 `path`，路径改 `config.easyConnectPath`（F-06）；
  - `attempts` 文案（F-07）、保留 `source.provider/model` 去 `replayState`（F-08）、connect 说明/范围/默认 0（F-09）、AbortSignal 贯穿（F-10）、按会话静音 + fallback-sticky（F-11）、文档全面更新（F-12）、reset 时区/URL protocol+port/Key 哈希 scope/响应上限（F-13）、resolvePaths IPv4-only + AAAA 单列 + 动态 hosts 建议 + nullable schema（F-14）、route 工具服务缺席/scope（F-15）。
  - 同批：`isRetryable` 无 code 时按 status；`attemptOnce` 无 finish 合成 TRANSPORT；回退失败不误记 ok；额度响应错误/大小上限；等等。
- 文档：`README.md`/`DEPLOY.md`/`vendor/README.md` 重写；`docs/API-KEY-GUIDE.md`/`docs/MULTIMODAL-NOTICE.md` 更新参数与鉴权示例；`locale` 五工具；`CHANGELOG` 加 2.8.0；新增 `AGENTS.md`/`docs/HANDOFF.md`/`docs/WORKLOG.md`；重写 `docs/ARCHITECTURE.md`/`docs/CODE-REVIEW.md`。

**验证**：

- `node test/smoke.mjs`（`npm test`）：**65 passed / 0 failed**（完整输出以本轮工具运行为准；失败时必须非零退出码）。
- `node scripts/build-client.mjs` → `node --check client.js` 通过；`test/cases/client.mjs` 验证 `client.js === renderClientBundle(root)`，VM 沙箱加载并注册 `shell.overlay`/`conversation.input.left`。
- `node scripts/build.mjs --dry-run`：显示 `../dist/dsh-plugin-nuaa-gateway`、`dsh-plugin-nuaa-gateway-2.8.0.zip`，提示 client.js 将由源码重新生成。
- `node scripts/build.mjs` 完整构建：58 个文件、约 26.5 MB，zip 约 26.1 MB；本机 `powershell.exe` 的 Compress-Archive 不可用，新增 `createZip()` 依次回退 `pwsh Compress-Archive`、`tar.exe -a`，本次后端为 pwsh Compress-Archive。已清掉临时的 tar-test.zip。
- 本地 127.0.0.1 HTTP fixture 验证 `fetchGatewayAccount` 支持 `http` + 动态端口 + Bearer 头 + 404。
- 定向本地探针：CONTEXT/IMAGE 透传不调 fallback；AUTH 文案“尝试 1 次”；两个 ask 并存互不覆盖；`formatResetClock` 对 +00/+08:00/Z 都是 13:42；`startEasyConnect` 不存在 exe 返回 `spawn-failed` 不崩（手探）。
- 未验证：真实 Key 的 `SMOKE_LIVE=1`、真实模型、浏览器 UI、真实 Windows EasyConnect 成败、旧 DSH 0.2.x。完整 dist 构建已成功（Windows/PowerShell 7）。详见 HANDOFF。

**遗留/下一步**：见 `docs/HANDOFF.md` 第 4/5 节（真实网关、浏览器手测、dist 构建、可选 i18n/焦点、把 spawn 手探转正式测试等）。

**备注**：

- 工作区不是 git 仓库（`git` 命令报 not a git repository），没有提交记录可引用；版本号以 `package.json` / `CHANGELOG.md` 为准。
- 本轮没有写入/打印任何真实 API Key。


## 2026-12-14 · 独立只读复核后的补修（2.8.0 发布前）

- 独立只读复核（未改文件）确认：无阻塞发布问题；F-01/F-02/F-03/F-06/F-07/F-08/F-09/F-11/F-13/F-15 主修复成立；指出 F-10/F-04/F-14 残余和若干测试/文档问题。
- 已补修：
  - F-10：\`nuaa_gateway_health\`、\`nuaa_campus_status\`、\`nuaa_campus_diag\` 的 execute 都接 \`exec.signal\`；\`resolvePaths\`/\`resolveCampus\` 的 DNS 每步经 \`abortable(promise, signal)\`；\`probeEndpoint\` 进行中 abort 的 \`ABORT_ERR\` 归一为 \`ABORTED\`；\`nuaa_campus_connect\` 在每次 awaited \`campusState\` 后、以及 awaiting-login 返回前再检查 \`isAborted\`。
  - F-04 队列计时：\`pendingAskViews()\` 仍 claim 全部 pending（停 3s 未领取计时），但只有队首启动 60s；\`settle()\` 删除自己后 \`promote()\` 下一个队首；新增 \`pendingAskTimerState()\` 测试缝。
  - F-14：\`lookupFamily4\` 改用 \`lookup(family:4, all:true)\` 取多条 A 全集，避免多 A 记录误报；\`resolvePaths(signal, deps)\` 支持假 DNS 与取消。
  - 测试：\`hasIPv6.type\` 断言改为 \`boolean\`；\`dist\` 缺失不再计为通过；新增 483 确认校外/重试耗尽、回退已输出后 error finish 记 failed、四个异步工具已取消短路、\`abortableDelay\`、\`probeEndpoint\` 预先取消、\`resolvePaths\` 多 A/AAAA/取消、startEasyConnect 不存在路径（此前为手探）等。
  - 文档：README/AGENTS 的 \`tools.js\` 旧路径；ARCHITECTURE 的 CampusChip/easyConnectPath、session 分支 \`ok:false\` 表述、ask 队首计时、工具取消描述；CODE-REVIEW 结论改为“主修复合入 + 复核残余已补修”并新增 3.1 节。
- 验证：\`node test/smoke.mjs\` → **71 passed / 0 failed**（退出码 0）。之后再次运行 \`node scripts/build.mjs\` 重建 dist（见本轮末尾输出）；未跑真实 \`SMOKE_LIVE=1\`/真实模型/浏览器 UI。
- 仍保留的测试缺口：FallbackGate 组件级队列/静音→POST 行为无 fake-React 单测；真实浏览器视觉/焦点、真实 EasyConnect 成功/长时取消未手测；真实 DNS 故障/AAAA 仅单测 fake。

## 2026-12-14 · NUAA API 能力探测脚本

- 新增 `scripts/nuaa-api-probe.mjs`（零依赖、Node 20+）：从 `NUAA_GATEWAY_KEY` 读 Key；GET `/v1/models` 并汇总各模型条目字段；用最小 chat 请求探测 baseline、`thinking.type=enabled/disabled`、`reasoning_effort` 候选值（默认 low/medium/high，可用 `NUAA_PROBE_EFFORTS` 改）、`temperature=0.2`、`top_p=0.9`；对通过的 effort 再按 DSH 实际发送形状（thinking enabled + reasoning_effort）复测。
- 安全：Key 只从环境变量读，不打印、不写文件、不走命令行参数；缺 Key 时脚本直接退出、不发请求。HTTP 200 只判“接受”，不判“生效”。
- 文档：README「开发与验证」与 CHANGELOG「未发布」各加一条。
- 验证：本会话 pwsh / cua 均因 Windows 工作区授权失败（grantWrite Win32 5）无法执行，脚本尚未运行；待用户提供 Key 或在普通终端自行运行。未改 `cordis.patch.yml` 或插件运行时。

### 同日后续：占位符 Key 导致 ByteString 错误

- 用户运行后全部请求失败：`Cannot convert argument to a ByteString because the character at index 10 has a value of 20320`。对照 `Bearer ` 前缀，index 10 正是占位符 `sk-你的Key` 里的“你”（U+4F60 = 20320），即 `NUAA_GATEWAY_KEY` 仍是示例文本，不是真实 Key。
- 脚本增加启动校验：Key 必须只含可见 ASCII；否则直接报“可能仍是示例占位符”并退出，不再让 fetch 抛出 ByteString 错误。

### 同日后续：真实 Key 探测结果（用户终端输出）

- `GET /v1/models` → HTTP 200，19 个模型；条目字段：`display_name, vendor, tags, route_groups, discounts, context_window, max_tokens, pricing_profile, input_price, output_price, input_modalities, output_modalities, released_at, inbound`。没有 reasoning 档位、参数范围或 schema 字段。`deepseek-v4.1-flash` 标称 `context_window=1000000 / max_tokens=384000 / input=image,text`；此前实测的 272144 合计硬顶仍需以请求行为为准，不能直接照搬目录值。
- `POST /v1/chat/completions`（`max_completion_tokens=32`，非流式，prompt「只回复 ok」）：baseline 200；`thinking.type=enabled` 200（reasoning_tokens=20），`thinking.type=disabled` 200（0）；`reasoning_effort=low/medium/high` 单独发送均 200（reasoning_tokens 11/23/11）；`temperature=0.2` 200（23）；`top_p=0.9` 200（0）；DSH 形状（thinking enabled + reasoning_effort）low/medium/high 均 200。
- 结论边界：以上只证明接口接受这些字段，**不证明参数生效或档位单调**；单次采样中 reasoning_tokens 11/23/11 不单调，temperature 一次请求也出现 reasoning，存在随机/路由混杂。下一步需固定困难题、每个条件重复多次，并加非法值（如 `reasoning_effort=bogus`）看是否 400。未改 `cordis.patch.yml`。
- 新增 `scripts/nuaa-reasoning-probe.mjs` 做这一步对照：固定题目、`temperature:0`、每条件默认重复 3 次，比较 baseline / thinking.disabled / thinking.enabled / DSH shape low|medium|high 的 `reasoning_tokens` 分布，外加一次 `reasoning_effort=bogus` 非法值对照。尚未运行（本会话仍无可用 shell）。

### 同日后续：对照实验结果（用户终端输出）

- `max_completion_tokens=512`、`temperature=0`、鸡兔同笼题、每条件 3 次：baseline reasoning_tokens 均值 63.0（56–67）；`thinking.type=disabled` 三次均为 0；`thinking.enabled` 54.7（48–63）；DSH 形状 low/medium/high 均值 54.7/58.0/63.3，范围分别 52–60 / 48–75 / 58–73，三组重叠。
- `reasoning_effort=bogus` → HTTP 400，错误原文给出合法枚举：`none`, `minimal`, `low`, `medium`, `high`, `xhigh`, `ultra`, `max`。`off` 不在其中（与早先 off 被拒一致）。`thinking.type=disabled` 确实把 reasoning_tokens 降到 0；baseline 不传参数也会 reasoning，不能当 off。
- 结论：`thinking.type` 是真开关；`reasoning_effort` 字段被 API 校验并接受 8 个档位；low→medium→high 的均值方向递增，但每组仅 3 次且区间重叠，**档位强度是否稳定生效仍不能确认**。要继续测，可用 `NUAA_PROBE_EFFORTS=none,minimal,low,medium,high,xhigh,ultra,max` 运行推理探测脚本并增加 `NUAA_PROBE_TRIALS`。
- 更新：`scripts/nuaa-reasoning-probe.mjs` 支持 `NUAA_PROBE_EFFORTS`；README、`docs/MULTIMODAL-NOTICE.md`（off 说明）、HANDOFF 已同步。`cordis.patch.yml` 仍未改。

### 同日后续：模型指纹探测脚本（尚未运行）

- 新增 `scripts/nuaa-fingerprint-probe.mjs`：GET `/v1/models` 取目标模型的 `model_info`；探测 `GET /v1/models/{id}` 是否存在；POST `/v1/chat/completions` 先带 `logprobs:true, top_logprobs:3`，打印响应的顶层字段、`model`、`system_fingerprint`、`id`、响应头、`usage` 与 `logprobs`；若带 logprobs 被拒则回退基本请求。
- 该脚本只收集 API 可见证据，不判断真实上游身份；本会话无 shell，尚未运行。指纹方法学（响应元数据、logprobs 分布、tokenizer 计数、行为对拍）与局限见本轮对话回复。

### 同日后续：模型指纹探测结果（用户终端输出）

- `deepseek-v4.1-flash` 的 `model_info`：`display_name=DeepSeek V4.1 Flash`、`vendor=deepseek`、`tags=[]`、`route_groups=[default]`、`released_at=2026-09-10`、`context_window=1000000`、`max_tokens=384000`、input `image/text`、output `text`；`inbound` 列出 openai responses/chat 与 anthropic messages。`GET /models/deepseek-v4.1-flash` → 404（无单模型详情接口）。
- chat 带 `logprobs:true, top_logprobs:3` 成功；响应顶层仅 `choices, created, id, model, object, usage`，**`model` 返回 `"deepseek/deepseek-flash"`**（不等于请求的 `deepseek-v4.1-flash`，且不在 `/v1/models` 的 19 个 id 中）；无 `system_fingerprint`、无 `service_tier`。响应头有 `x-octafuse-request-id`、`x-request-id`、`x-trace-id`，无模型身份头。
- usage：prompt 33、completion 9、reasoning 7；`logprobs.content` 有 1 个 token `ok`，logprob −0.000028252203，top 备选 `好的` −10.711115、` ok` −13.102118。**logprobs 可用**，因此可以做固定探针的概率签名对照。
- 新增 `scripts/nuaa-fingerprint-compare.mjs`（尚未运行）：对 `deepseek-v4.1-flash`、`deepseek/deepseek-v4.1-flash`、`deepseek-flash` 三个别名，用 ok/math/copy 三个固定探针、temperature 0、thinking disabled、logprobs 对比 `response.model`、答案与概率签名。注意：返回的 model 名称可能是网关路由或上游自报，不等于真实权重；仍需参考来源才能下身份结论。

### 同日后续：别名 logprobs 对照结果（用户终端输出）

- 三个别名返回的 `response.model` 各不相同：`deepseek-v4.1-flash` → `deepseek/deepseek-flash`；`deepseek/deepseek-v4.1-flash` → `Deepseek-V4.1-Flash1017`；`deepseek-flash` → `deepseek-v4.1-flash-1017`。三者答案都正确（ok / 391 / NUAA-2026-fingerprint）。
- `deepseek-v4.1-flash` 在 thinking disabled 下 logprobs 退化为 top1=0、备选=-9999（repeats 之间只是备选顺序变）；而同日早先 thinking 默认时它返回过真实分布（ok −0.000028，好的 −10.711）。说明该别名的 thinking disabled 路径/返回与其他路径不同。
- `deepseek/deepseek-v4.1-flash` 两次结果完全一致（sig 相同，包含 `<｜end▁of▁sentence｜>` token，logprobs 数值真实），`deepseek-flash` 两次不一致（ok logprob −0.000026 vs −0.000094；math 备选 −17.8155 vs −16.75；copy 的部分备选列表异常重复）——temperature 0 下仍非确定。
- 结论：API 能把这三个别名区分开，至少说明路由/响应模型/行为不同；不能证明权重身份。`deepseek-v4.1-flash` 的 response.model 不等于公开 id、且 disabled 下 logprobs 退化，值得继续追查。下一步：用 `NUAA_PROBE_THINKING=enabled|none` 重跑对照看 response.model/logprobs 是否变化，并打印三别名 model_info。`scripts/nuaa-fingerprint-compare.mjs` 已加 `NUAA_PROBE_THINKING` 和 model_info 输出。

### 同日后续：thinking=enabled 对照结果（用户终端输出）

- 三别名 `model_info`：`deepseek-v4.1-flash`（display DeepSeek V4.1 Flash，released 2026-09-10，1,000,000/384,000）；`deepseek/deepseek-v4.1-flash`（DeepSeek-V4.1-Flash，2026-09-10，1,024,000/1,024,000）；`deepseek-flash`（DeepSeek flash，2026-10-17，1,024,000/1,024,000）。全部 vendor deepseek、tags []、route_groups [default]。
- `deepseek-v4.1-flash`（thinking enabled）：response.model 仍是 `deepseek/deepseek-flash`；出现 reasoning（17–70 reasoning_tokens），prompt_tokens 从 disabled 的 7/17/17 变为 33/43/43，logprobs 恢复真实分布；logprobs 只含最终内容 token。
- `deepseek/deepseek-v4.1-flash`（thinking enabled）：reasoning_tokens 仍为 0，sig 与 disabled 完全相同（f18fffe1d893 / b5d0b2914321 / 633498564082），`thinking.type=enabled` 单独对这个别名没有可见效果。response.model 仍 `Deepseek-V4.1-Flash1017`。
- `deepseek-flash`（thinking enabled）：出现 reasoning（20–39 tokens），prompt_tokens 33/43，logprobs 开头是 reasoning 内容（The user …）；response.model 仍 `deepseek-v4.1-flash-1017`；重复仍不一致（sig 不同）。
- 新认识：`thinking.type=disabled` 下 A 的 0/−9999 logprobs 是 disabled 路径特有；A/C 会响应 thinking.enabled，B 在只用 thinking.enabled 时不响应（是否响应 `reasoning_effort` 尚未测）。三别名仍不是同一路由/响应模型。不能证明权重身份。


## 2026-12-14 · 19 模型接入 + 模型选择器 + 思考档位（v2.8.0 → v2.9.0）

**目标（用户直接请求）**：把 NUAA 提供的模型全部接入 DSH；增加一个按钮，右键（同时支持左键）弹出选择器选择哪些模型暴露到模型选单；UI 风格接近 DSH 原生；默认全部接入；加入思考档位选择。

**开工前调研/计划**：

- 对照 DSH 0.3.0-rc.2：`dsh-llm-pi-ai` 的 `models`/`reasoningEfforts`/provider `reasoning`、`dsh-llm` 的 `resolveCallConfig` 默认推理、`dsh-api-settings-controller` 的 `models.catalog`、`dsh-settings` 的 `describe()/mutate()` 与 volatile 路径、`dsh-client-ui-model-selection` 的模型选单（Effort 行来自 adapter `reasoning.defaultEffort`；`conversation.input.model.options` + pane 两个扩展席位）。
- 用本机已保存的 `NUAA_GATEWAY_KEY`（只读、不打印）请求实时 `GET /v1/models`：2026-12-14 为 **19** 个模型，含 `deepseek/…` 前缀别名；记录 id、display_name、vendor、context_window、max_tokens、input_modalities。
- 实时逐模型发极小 chat（`max_completion_tokens: 32`、`thinking.type: enabled`、`reasoning_effort: high`）：19/19 HTTP 200 且 `reasoning_tokens > 0`（1–32）；`finish_reason=length` 为 4 个（32 token 上限）。只证明接口接受与有推理 token，不证明档位强弱/稳定顺序。

**实现（按文件）**：

- `src/host/models.js`（新）：规范 `NUAA_MODELS`（19 项：id/name/vendor/容量/input/reasoningEfforts）、`NUAA_REASONING_EFFORTS`（7 档，`off:null`）、`NUAA_DEFAULT_REASONING=high`、`nuaaModelConfig`、`readNuaaModelState`、`saveNuaaModelSelection`。容量按 `min(目录 context,272144)` / `min(目录 max_tokens,131072)`；DSH 0.3.0-rc.2 只接受 text/image，忽略 audio/video/file。
- `src/host/models.js` 设置读写：优先通过 `ctx.llm.listConfigurableProviders()` 的 `provider === nuaa` 找 `settingsNs/settingsPath`（provider-row 支持 `[]`），否则扫描 `settings.describe()` 的 `providers.nuaa`；保存用 `settings.mutate(ns, [{op:set,path:[...settingsPath,models],value}], revision)`。`composeModels` 保留现有条目自定义字段与用户自定义模型；未勾选规范模型不写入；空/重复/未知 id 拒绝；revision 冲突/`SETTINGS_CONFLICT` 归一为 `STALE`；至少保留 1 个。不 monkeypatch DSH。
- `src/host/constants.js`：加 `GATEWAY_OUTPUT_TOKEN_CAP = 131072`；`src/host/routes.js`：新增 `/api/nuaa-gateway/models` GET/POST（状态码 200/400/409/503/500；不返回其它 settings 字段/凭证）；`src/host/testing.js`：导出新纯函数/常量。
- `cordis.patch.yml`：nuaa provider 从 1 个模型扩展为 19 个；`reasoning: high`；每个模型 `input` 仅 text/[text,image]、7 档 `reasoningEfforts`（`off:` 空值）、容量公式结果；默认模型仍是 `nuaa/deepseek-v4.1-flash`。注释说明 272144 是已实测 flash 的合计上限，其它模型保守封顶。
- `src/host/constants.js` 的 `GATEWAY_TOTAL_LIMIT` 保持 272144；`src/host/models.js` 与 `cordis.patch.yml` 是同一 19 项目录的两份表示（测试逐项比对）。
- Client 新增：`src/client/model-settings.cjs`（vendor 分组、名称/id/vendor 筛选、toggle、GET/POST、焦点返回模块变量、`nuaa-gateway:open-models` / `models-changed` 事件）、`model-styles.cjs`（`--dsw-*` 令牌样式）、`model-button.cjs`（`conversation.input.left` 的「NUAA 模型 x/19」按钮，左键 `onClick` + 右键 `onContextMenu` 打开）、`model-picker.cjs`（shell.overlay 弹窗，加载/筛选/全选/清空/保存/取消/错误提示/Escape/Tab 焦点捕获/焦点恢复；原生 `conversation.input.model.options` 的「NUAA 模型 · 管理…」入口，先 `dismiss()` 再打开同一弹窗）。
- `src/client/plugin.cjs`：现在注册 5 个 slot：shell.overlay（`nuaa-fallback-ask`、`nuaa-model-picker`）、conversation.input.left（`nuaa-campus`、`nuaa-model-button`）、conversation.input.model.options（`nuaa-models`）。`src/client/constants.cjs`：MODELS 路径与事件名。
- `model-settings.cjs` 的 `openModelPicker(trigger)` 记录打开前焦点（按钮或当前 activeElement），派发自定义事件；`notifyModelsChanged()` 在保存成功后让按钮计数刷新；`ModelPickerMount` 事件监听在 unmount 清理。
- 视觉：自写类名模仿 DSH `Modal`/`Menu`/`Checkbox` 的 token（`--dsw-alias-bg-layer-2`、`--dsw-alias-bg-mask-1`、`--dsw-mask-blur`、`--dsw-elevation-prominent`、`--dsw-radius-panel/md/sm/xs`、`--dsw-alias-interactive-bg-hover`、按钮 primary fill/foreground、focus ring 等），不引入 primitives 运行时模块、不改别的插件 DOM；文案仍中文硬编码。
- 测试：新增 `test/cases/models.mjs`（19 项、settings 读写/冲突/自定义保留/错误、HTTP 路由、Client helper）；扩展 `config.mjs`（19 项与 Host 逐项相同、7 档、reasoning high）、`host-surface.mjs`（三条路由）、`client.mjs`（五个 slot）、`live.mjs`（可选真实 `/v1/models` 包含全部内置 id）、`smoke.mjs`（10 个套件）。
- 文档：package 2.9.0；locale zh/en 描述；README/DEPLOY/API-KEY-GUIDE/ARCHITECTURE/AGENTS/CHANGELOG/CODE-REVIEW/HANDOFF 更新（本文件追加）；`docs/API-KEY-GUIDE.md` 的模型表从 17 个过时条目改为实时 19 个（加入 GLM-5.4、MiniMax M4、Step 5、MiMo 等，修正旧表漏项）。

**验证**：

- `npm test`：**79 passed / 0 failed**，exit 0（全离线；fake SettingsForms / 127.0.0.1 quota fixture；没有外网）。
- 实时 `GET /v1/models`（2026-12-14）：200，19 个模型。逐模型 high-thinking 小请求 19/19 HTTP 200，均有 reasoning_tokens；未逐模型验证 all levels/off/容量硬顶。
- 用安装包 `@deepseek-ai/dsh-llm-pi-ai` 的 `Config` 对补丁 providers 做一次性 schema 验证：`providers.get().nuaa` 存在、`reasoning === high`、19 models、`reasoningEfforts.off === null`（不是正式测试依赖，因为路径是安装机器特定的）。
- `node scripts/build-client.mjs`：`client.js` 生成 1193 行（build 前）；`test/cases/client.mjs` 校验源码一致，VM 沙箱加载并注册 5 个 slot。
- `node scripts/build.mjs`：**68 个文件，26.73 MB；zip `D:\CODING\WorkSpaces\dist\dsh-plugin-nuaa-gateway-2.9.0.zip`，26.19 MB，pwsh Compress-Archive**；`dist` 里保留旧的 `dsh-plugin-nuaa-gateway-2.8.0.zip`（构建脚本仅提示，不删）。
- 独立 schema/契约核对：DSH Client `conversation.input.model.options` 为 `kind:list, scope:session`，owner props `locked/reportFailure/dismiss/openPane`；`shell.overlay`/`conversation.input.left` 已由现有插件成功注册，新增 slot 同名使用。

**未验证/限制**：

- **未在真实浏览器/Dsh Desktop 里做视觉/焦点/IME/多标签页手测**：包括按钮计数刷新、右键事件、弹窗样式、Escape/Tab 焦点循环、关闭后返回焦点、原生模型选单入口。VM 测试只验证 5 个 slot 注册与 helper；选择器组件没有 fake-React 渲染测试。
- **未在运行中的 DSH 设置服务/真实 profile 上点击保存**：Host settings 读写由 fake `SettingsForms`（同 API 形状）覆盖，`ctx.settings.mutate` 路径/volatile 语义按 DSH 0.3.0-rc.2 源码核对；没有真实 settings 写入验证或真实 profile 持久化验证。
- **本轮未跑 `SMOKE_LIVE=1`**（pwsh 环境没有 `NUAA_GATEWAY_KEY` 环境变量；直接读取本机已存凭据只做了 `/v1/models` 与 19 条 tiny chat 探针，未调 `/v1/me`，未跑完整 live 套件）。
- **仅验证了请求被接受**：未穷举 19 个模型的全部 7 档、`off` 的逐模型效果、输出质量、档位单调性/稳定性；`hy:latest` 等 4 个模型在 32-token 预算下 `finish_reason=length`。其它模型的实际网关合计上下文上限未测，统一保守封顶 272144；`kimi-k2.7-code-highspeed` 标称 256000。
- **隐藏语义**：取消勾选 = 从 `providers.nuaa.models` 移除该规范模型，所以 DSH 目录/模型选单都没有它，已使用它的正在进行的会话下一次请求会 UNKNOWN_MODEL，需切换；未用真实会话验证。禁用后再启用会恢复规范默认字段（该模型之前被用户自定义过的字段会丢；在设置中手工加的额外模型保留）。
- **旧 DSH 0.2.x 未验证**；旧版 EasyConnect 成功/长时取消、真实 DNS 故障、真实 FallbackGate 队列 UI 等上轮边界仍在（见 HANDOFF/CODE-REVIEW）。

**下一步**：见 `docs/HANDOFF.md` 第 5 节（真实 UI 与 settings 手测、`SMOKE_LIVE=1`、必要时逐模型容量/档位验证）。

## 2026-12-14 · 安装链接修复 + JSON Schema type 数组修复（v2.9.0 → v2.9.1）

**用户请求**：「修复插件的安装问题，将链接指向这个目录」。

- 定位：desktop profile 的 `package.json` 和 `pnpm-lock.yaml` 里 `@local/dsh-nuaa-gateway` 是 `link:D:/CODING/WorkSpaces/default/plugins/dsh-plugin-nuaa-gateway`；该目录已空（只剩 `default\plugins`），`node_modules\@local\dsh-nuaa-gateway` junction 也指向那里 → `plugin_manager list_bundles` 里 `availability: missing`，报 `cannot resolve profile bundle "@local/dsh-nuaa-gateway"`。真实插件目录是本工作目录 `D:\CODING\WorkSpaces\dsh-plugin-nuaa-gateway`。
- 修 link：备份 `package.json.bak-20261214-nuaa-link` / `pnpm-lock.yaml.bak-20261214-nuaa-link` 后改为 `link:D:/CODING/WorkSpaces/dsh-plugin-nuaa-gateway`；用 DSH 运行时自带 pnpm 11.28.5 在 profile 下重装（`node_modules\@local\dsh-nuaa-gateway` junction → 当前目录，读到 2.9.0 package.json）。`list_bundles` 恢复 `availability: profile` / version 2.9.0。
- 继续启用：`list_plugins` 出现 `include:nuaa-gateway` 但 `fiberPhase: null`；`plugin_manager set_bundle @local/dsh-nuaa-gateway` 返回 `application: failed`，诊断 `JsonSchemaError: unsupported JSON schema: schema.properties.httpStatus.type must be a single type string (type arrays are not supported)`（DSH 0.3.0-rc.2 的 tools JSON Schema 子集只接受单 type 或 oneOf）。
- 修 schema：`src/host/tools/campus-tools.js` 的 `httpStatus`（status/connect）与 `resolve4`/`resolve6`/`lookup`/`lookupFamily4`（diag）的 type 数组改为 `oneOf: [{ type: ... }, { type: 'null' }]`；`test/cases/host-surface.mjs` 改旧断言并新增全工具 `parameters`/`output.schema` 无 type 数组的回归。
- 验证：`node test/smoke.mjs` → **80 passed / 0 failed**（原 79 条 + 1 条）；`plugin_manager set_bundle` → `application: applied`；`list_plugins` 的 `include:nuaa-gateway` `fiberPhase: active`；`cordis_inspect Tool.listTools` 列出 5 个 `nuaa_*` 工具。
- 文档/版本：package.json → 2.9.1；CHANGELOG 2.9.1；README/DEPLOY/AGENTS/ARCHITECTURE/HANDOFF/CODE-REVIEW 同步；重新构建 dist（2.9.1）。
- 未验证：没有在浏览器 UI 里点过模型选择器，也没有执行真实 settings 保存（同 2.9.0 的边界）。

## 2026-12-14 · 模型选择器入口收敛为右键校园状态灯（v2.9.1 → v2.10.0）

**用户请求**：从 DSH 模型选单中移除「NUAA 模型 · 管理…」；移除输入栏下方的「NUAA 模型」按钮；模型选单**只在右键校园状态灯（校内/校外按钮）时弹出**，左键保持原行为。

**改动**：

- `src/client/plugin.cjs`：删除 `createModelButton` 与 `nuaa-model-button`、`conversation.input.model.options/nuaa-models` 两个 slot 注册；`createModelPicker` 只取 `ModelPickerMount`。注册槽位由 5 个降为 3 个（`shell.overlay/nuaa-fallback-ask`、`shell.overlay/nuaa-model-picker`、`conversation.input.left/nuaa-campus`）。
- `src/client/campus-chip.cjs`：新增 `buttonRef`、`openModels(event)`（`preventDefault` + `stopPropagation` → `openModelPicker(buttonRef.current)`）；按钮加 `ref` 与 `onContextMenu`；`title` 末尾追加「右键管理 NUAA 模型」；`onClick` 不变（`look.action ? connect() : refresh()`）。
- `src/client/model-picker.cjs`：注释改为「由右键校园灯打开」；删除 `chevron()`、`ModelMenuOption` 与未用 import；只导出 `ModelPickerMount`。
- `src/client/model-styles.cjs`：删除 `triggerCss`、`menuOptionCss`，只导出 `modalCss`。
- 删除 `src/client/model-button.cjs`（输入栏按钮组件）。
- `npm run build:client` → `client.js` 重新生成（991 行，53764 bytes）。
- 测试：`test/cases/client.mjs` 注册数 5 → 3、slot 串改为三个；新增组件级回归（VM + 极简 React 桩）验证右键打开选择器且左键不打开。
- 文档/版本：`package.json` → 2.10.0；CHANGELOG 2.10.0；README/DEPLOY/AGENTS/ARCHITECTURE/CODE-REVIEW/HANDOFF 同步（入口描述、三个槽位、文件表去掉 model-button）；`locale/zh.json` / `locale/en.json` 描述改为右键状态灯。

**验证**：

- `npm test` → **81 passed / 0 failed**（原 80 条 + 1 条右键回归），exit 0；全离线。
- `node --check client.js` 通过。
- `node scripts/build.mjs` → `@local/dsh-nuaa-gateway@2.10.0`，67 个文件、26.74 MB；zip `D:\CODING\WorkSpaces\dist\dsh-plugin-nuaa-gateway-2.10.0.zip`（26.19 MB / 27,466,188 字节，pwsh Compress-Archive）。旧 2.8.0/2.9.0/2.9.1.zip 仍在 dist，脚本只提示不删除。

**未验证/限制**：

- **未在真实浏览器/Dsh Desktop 里手测**：右键校园状态灯是否真的弹出选择器、是否屏蔽浏览器右键菜单、弹窗视觉/位置、Escape/Tab 焦点陷阱与关闭后焦点返回；组件级用例只验证事件派发与 `preventDefault`，不覆盖真实渲染。
- 未在运行中的 DSH 里重新加载 bundle 复核 UI；HMR 只在 `pnpm run dev:web` 同时运行时热更，否则需刷新页面/重载插件。
- 未做真实 settings 保存验证（同 2.9.x 的边界）；`nuaa-gateway:models-changed` 仍会派发，但当前没有按钮订阅计数。

## 2026-12-14 · 用量/计价 API 实测（问答，无代码改动）

- 用本机已存 Key（只注入子进程环境，不打印）实测 `GET /v1/me` 200：`budget_max`、`budget_spent`（6 位小数）、`wallet_granted`、`wallet_spent`、`wallet_balance`、`total_remaining`、`budget_period: daily`、`budget_reset_at`（UTC）、`billing_currency: CNY`、`metadata: null`。没有时间序列、按模型或按请求的明细。
- `GET /v1/models` 的 `pricing_profile`（`deepseek-v4.1-flash`）：tier `input_price=1`、`output_price=4`、`cache_read_price=0.02`（CNY / 1M tokens）；`schedule` 工作日 09:00–12:00、14:00–18:00 `factor=2`；实测时段 22:30 的 `discounts.default.current.composite_factor=1`。不同别名价格不同（`deepseek/deepseek-v4.1-flash` 与 `deepseek-flash` 是 2/8）。
- 三次 before/after `/v1/me`：usage 7 prompt + 1 completion → `budget_spent` +0.000011；33 + 2 → +0.000041；66 + 74（其中 reasoning_tokens=69）→ +0.000362。后两次与 `(prompt_tokens*1 + completion_tokens*4)/1e6` 完全一致，说明 `completion_tokens` 已包含 reasoning_tokens，按输出价计费；`wallet_balance` 未变、先扣周期 budget；chat 返回后立即更新（再轮询 4×700ms 不变）。
- 流式请求带 `stream_options: { include_usage: true }` 时，SSE 末尾含同一套 `usage` 字段（prompt/completion/total + details）。
- 探测 11 个常见明细/用量端点（`/v1/usage`、`/v1/me/usage`、`/v1/me/requests`、`/v1/me/ledger`、`/v1/dashboard/billing/usage`、`/v1/dashboard/billing/subscription`、`/v1/usage/daily`、`/v1/me/usage/daily`、`/v1/request-logs`、`/v1/logs`、`/v1/me/summary`）均 404。未发现历史用量或按模型汇总接口。
- 未验证：cache 命中后的计费公式、高峰倍率是否实际作用于 `budget_spent`、其它模型的实际扣费、失败/重试请求是否计费。

## 2026-12-14 · 汇总 API 实测结论到文档

- 新增 `docs/NUAA-API-FINDINGS.md`：汇总并区分已验证/未验证，包含接口清单、`/v1/models` 字段与 19 模型价格快照、thinking / reasoning_effort 合法值与对照结果、模型指纹/别名差异、`/v1/me` 与 `usage` 计费实测（7+1、33+2、66+74 三笔）、实现建议与未验证边界、四个复现脚本的用法。
- 链接入口：`README.md` 文档索引、`AGENTS.md` 先读列表、`docs/HANDOFF.md` 下一轮与文件导航、`docs/API-KEY-GUIDE.md` §6 的 6 位小数/无明细 API 说明。
- 纯文档改动，未改代码、未跑测试（`npm test` 与构建不涉及这些文档内容）。

## 2026-12-14 · 4 个 DeepSeek 模型改用 1.02M 上下文（v2.10.0 → v2.11.0）

**用户请求**：把 `deepseek-flash`、`deepseek-v4-pro-0813`、`deepseek/deepseek-v4-pro-0813`、`deepseek/deepseek-v4.1-flash` 改为 1.02M 上下文（截图显示网站标称 1.02M）。

- `src/host/constants.js`：新增 `GATEWAY_LARGE_CONTEXT_LIMIT = 1024000`；`GATEWAY_TOTAL_LIMIT = 272144` 仍是默认/其它模型的保守上限。
- `src/host/models.js`：新增并导出 `NUAA_LARGE_CONTEXT_MODEL_IDS`（4 个 id）；`buildCatalog` 对这 4 个取 `min(entry.context, 1024000)`，其它仍 `min(entry.context, 272144)`；`maxTokens` 不变（`min(entry.output, 131072)` = 131072）。`src/host/testing.js` 导出新常量。
- `cordis.patch.yml`：4 个模型 `contextWindow` → 1024000（`maxTokens` 不动）；注释同步。默认 `deepseek-v4.1-flash` 仍为 272144/131072。
- 测试：`test/cases/models.mjs` 断言例外集合、4 个都为 1024000 且 maxTokens 131072，其它仍按 272144 上限；`test/cases/config.mjs` 新增一项校验；`npm test` → **82 passed / 0 failed**。
- 文档：README/AGENTS/DEPLOY/ARCHITECTURE/API-KEY-GUIDE/NUAA-API-FINDINGS/HANDOFF/CODE-REVIEW 同步；版本 → 2.11.0；`CHANGELOG.md` 新增 2.11.0。
- **未验证**：这四个模型的实际网关合计硬顶没有逐模型实测；当前按目录/网站标称 + 用户要求设置。若请求报 `CONTEXT_WINDOW_EXCEEDED`，需要重新核实并回调。未改 client 源码，未改输出上限 131072。
- 构建：`node scripts/build.mjs` → `@local/dsh-plugin-nuaa-gateway@2.11.0`，68 个文件，约 26.77 MB；zip `D:\CODING\WorkSpaces\dist\dsh-plugin-nuaa-gateway-2.11.0.zip` 26.21 MB（pwsh Compress-Archive）；第一次在 workspace-write 沙箱里写 client.js EPERM，经 sandbox 提升后成功。

## 2026-12-14 · 模型菜单扩展为三标签（计价 / 模型设置）— 开始

**用户请求**：在模型选择弹窗中增加「模型计价」与「模型设置」两个标签页；计价参考本仓库的另一会话总结（`docs/NUAA-API-FINDINGS.md`）在本地计算，设置可调整各模型默认参数（如思考强度）、上下文长度、最大输出长度。

**契约核对**：

- DSH 0.3.0-rc.2 的 `llm-pi-ai` 模型条目 schema 只有 `name/contextWindow/maxTokens/input/reasoningEfforts/compat`；默认思考档位只有 provider 级 `reasoning`，没有 per-model default effort 字段。
- 因此第三页提供 provider 级「默认思考档位」（作用于未显式指定档位的会话）和逐模型 `contextWindow` / `maxTokens`；**不添加、不伪造** DSH schema 不认识的 per-model reasoning 字段，也不 monkeypatch DSH。
- 计价使用 2026-12-14 的 `/v1/models` 价格快照；动态 discounts/时段倍率未逐模型实测，界面只列基准价并做本地估算，明确不作为实际账单。

**计划**：新增 Host 计价模块与 model settings 校验/保存；扩展 `/api/nuaa-gateway/models` GET 状态与 POST 原子写入；把 Client 弹窗改成三标签（模型选择 / 模型计价 / 模型设置），沿用现有入口与焦点/Escape 语义；补 Host + Client helper + 路由回归，更新版本 2.12.0 与全部文档/构建。

**完成（2026-12-14）**：

- **Host**：新增 `src/host/pricing.js`（100 行；2026-12-14 19 模型 CNY/1M tokens 基准价快照：input/output/cacheRead/cacheWrite + deepseek-v4.1-flash 工作日 09–12、14–18 ×2；`publicNuaaPricing` / `nuaaPricingFor` / `estimateNuaaCost`）。`src/host/models.js`（400 行）新增 `NUAA_MODEL_LIMITS`、`saveNuaaModelState`、state 的 `reasoning/settings/pricing` 与 public models 的 `limits`；`readNuaaModelState` 的 settings 对 19 个 id 给出当前有效值；`saveNuaaModelState` 校验空选择/重复/未知/未接入/非整数/上下文越界/输出越界/输出≥上下文/无效 reasoning，通过一次 `settings.mutate` 写 models 与可选 provider reasoning 两 op，保留字段和自定义模型；`saveNuaaModelSelection` 兼容 wrapper。
- **路由/测试缝**：`routes.js` 的 POST 改调 `saveNuaaModelState`，仍接收 `{enabled, revision}` 并新增可选 `reasoning/settings`；GET 返回新字段。`testing.js` 导出 pricing/limits/saveNuaaModelState。DSH 0.3.0-rc.2 `settings.mutate` 源码确认多 path op 顺序执行并共享 revision 校验。
- **Client**：新增 `model-pricing.cjs`（106 行）与 `model-preferences.cjs`（91 行）；`model-settings.cjs` 加 `writeModelConfig`；`model-picker.cjs`（702 行）改成三标签：`DIALOG_TABS` / ARIA tabs / 左右 Home End / 计价表与本地试算（未缓存输入、缓存读取、缓存写入、输出含思考、倍率）/ 设置 provider 级默认档位 + 逐模型上下文与最大输出 + 搜索/恢复默认/行内校验 / 共享保存取消；`model-styles.cjs`（114 行）加标签、价格表/试算卡、设置网格和窄屏样式。`client.js` 重新生成（1692 行，92,939 bytes）。
- **契约边界**：DSH `llm-pi-ai` model schema 只接受 `name/contextWindow/maxTokens/input/reasoningEfforts/compat`，没有 per-model 默认 thinking；provider `reasoning` 是唯一被 adapter 读取为 `defaultEffort` 的字段。设置页因此明确标注为所有 NUAA 模型共用的默认档位，未伪造字段。计价明确只做基准价估算、不含动态 discounts、以 `/v1/me` 实扣为准。
- **验证**：`npm test` → **89 passed / 0 failed**（新增 7 条：计价快照/公式、状态、设置保存、非法值零写入、扩展 HTTP、Client helper，及无 DOM React hooks 桩三标签交互保存测试）。实时 `GET /v1/models` 200、19 项；本地快照 19 项 base tiers/schedule 再次逐字段一致。`node --check` 通过。
- **构建**：`node scripts/build.mjs` → `@local/dsh-plugin-nuaa-gateway@2.12.0`，**71 个文件，约 26.89 MB**；zip `D:\CODING\WorkSpaces\dist\dsh-plugin-nuaa-gateway-2.12.0.zip`（26.24 MB，pwsh Compress-Archive）。旧 zip 保留，脚本只提示不删除。
- **文档**：README/DEPLOY/ARCHITECTURE/AGENTS/CODE-REVIEW/CHANGELOG/HANDOFF/API-KEY-GUIDE/MULTIMODAL-NOTICE/NUAA-API-FINDINGS 同步；版本 2.12.0。
- **未验证**：真实浏览器视觉/焦点/IME/多标签页；真实 DSH profile 的 settings 保存/目录刷新/持久化；动态 discounts/高峰/cache 实扣；其它模型的全部档位和真实容量硬顶；`SMOKE_LIVE=1` 整包仍未跑。hooks 桩渲染不是 DOM/browser 测试。

## 2026-12-15 · 缩短探测耗时（v2.12.0 → 开始）

**用户请求**：缩短「打开新对话 → 检测网络环境 → 左键拉起 EasyConnect」这段的探测等待；不得影响其它功能与安全边界，不引入 bug。

**现状分析（读源码所得）**：

- `probeEndpoint` 单次 6s、`PROBE_ATTEMPTS=2`、间隔 500ms：不可达（路径被黑洞）时一次 `campusState` 最坏 12.5s，且**完整超时后仍会重试一次**（重试对路径级黑洞没有收益，只翻倍等待）。
- `resolveCampus` 的 `resolve4`/`resolve6`/`lookup` 自身没有超时（只剩 `abortable` 包装），c-ares 超时可达十几秒；它们还串行排在 HTTPS 探测之前，等待会叠加。
- `campusStatus` 串行 `campusState` → `quotaStatus`（冷额度查询 6s 超时），GET 响应时间 = 两者相加；`launchCampusClient` 复用它，于是「左键 → EasyConnect 窗口」也先等额度查询。
- Client 状态灯 `AbortSignal.timeout(12000)` 与 Host 串行预算几乎相等，容易在响应返回前放弃（`setState` 丢失）。

**计划**：`constants.js` 加 `PROBE_TIMEOUT_MS=3000`、`DNS_QUERY_TIMEOUT_MS=3000`；`abort.js` 加 `raceTimeout`；`probes.js` 让 HTTPS 单次探测 3s、**只在快速瞬时错误时重试一次**，DNS 查询加超时并在校园路径内并发 A/AAAA、DNS 与探测并发；`campus.js` 抽出不含额度的 `campusProbe`，`campusStatus` 用 `Promise.all` 并发额度，`launchCampusClient` 只等探测；`test/cases/core.mjs` 补离线回归；同步 CHANGELOG/ARCHITECTURE/WORKLOG/HANDOFF 与版本号。

**完成（2026-12-15）**：

- **预算**：`src/host/constants.js` 新增 `PROBE_TIMEOUT_MS=3000`、`DNS_QUERY_TIMEOUT_MS=3000`；`src/host/abort.js` 新增 `raceTimeout(promise, ms, code)`（promise 结算即 `clearTimeout`，不拖住事件循环）。不可达时一次 `campusState` 从最坏 12.5s 降到约 3s。
- **probes.js**：`probeEndpoint` 默认 3s；`campusState` 的 DNS 与 HTTPS 探测并发启动（等较慢者），重试条件收紧为「`httpStatus===null` 且 error 不是 `TIMEOUT`/`ABORTED`」——完整超时说明路径被黑洞，不再重试；`resolveCampus` 并发启动 `resolve4`/`resolve6`（仍按 A→AAAA 报告），每条查询 `raceTimeout(deps.timeoutMs ?? 3000)`；`resolvePaths` 的每条 DNS 也套同一上限（超时记为 `<label>:TIMEOUT`，`resolve6` 缺失/超时仍静默为 null）。新增可选 `deps` 测试缝（假 DNS / `timeoutMs` / `probe`），生产默认行为不变。
- **campus.js**：抽出 `campusProbe(config, deps?)`（15s 缓存 + `existsSync` + `clientRunning`，**不查额度**）；`campusStatus` 用 `Promise.all([campusProbe, quotaStatus])`；`launchCampusClient` 只等探测，左键 `POST {action:'connect'}` 不再等 `/v1/me`，响应里没有 `quota` 字段（`campus-chip.cjs` 只读 `already/started/error/alreadyRunning`，启动后 1.5s 重新轮询，行为不变）。
- **测试**：`test/cases/core.mjs` 新增 7 条（超时上限常量、`raceTimeout`、TIMEOUT 不重试、瞬时错误重试一次、DNS 超时不挂起、A/AAAA 并发与顺序、DNS 与探测并发）；`test/cases/host-surface.mjs` 新增 2 条（`campusStatus` 探针+额度结构、`launchCampusClient` 客户端缺失且不含 `quota`）。
- **验证**：`npm test` → **98 passed / 0 failed**（基线 89 + 9），exit 0；`node --check` 通过（probes/abort/constants/campus/testing 与两个测试文件）；`src/client/*` 未改，`client.js` 与 `renderClientBundle()` 的字节一致断言仍通过。
- **版本/文档**：`package.json` → 2.13.0；`CHANGELOG.md` 新增 2.13.0；`docs/ARCHITECTURE.md`（§5 路由表、§6.1/§6.2、§10.2 测试表、§12 新增「探测预算」不变式）、`docs/CODE-REVIEW.md` §11、`docs/HANDOFF.md`（快照/2.13.0/验证状态/未验证边界）、`README.md`、`DEPLOY.md`、`AGENTS.md`、`docs/MULTIMODAL-NOTICE.md` 版本同步。
- **未做/未验证**：没有重新构建 `../dist`（2.13.0 的目录/zip 未生成，dist 仍是 2.12.0 产物；`../dist` 在会话 workspace 之外，需要批准）；真实黑洞/慢 DNS/慢 EasyConnect 的墙钟秒数、真实浏览器观感、`SMOKE_LIVE=1` 整包仍未验证。

## 2026-12-15 · 模型计价页接入本地用量与真实单价推断（v2.13.0 → 2.14.0）

**用户请求**：修改「模型计价」标签页，根据本地监测到的用量（token 请求与所消耗的额度）显示价格图表并算出其真实价格（按时段显示），分模型计算。用户指出：返回的只是总消耗，但理论上可通过不同轮次消耗的缓存命中输入、缓存未命中输入和输出 token 的比例与对应消耗总额度，解出三者价格；只在短期有效，因为模型可能有峰谷价格、跨天也可能调价。

**计划**：新增 Host 用量 meter（在 `llm/stream` 捕获 `usage` chunk，按模型累计互斥的 input/cacheRead/cacheWrite/output；用 `/v1/me` 的 `budget_spent` 增量配对成观测；处理混合模型/周期重置/零增量；可选 JSON 文件持久化）与 `price-inference.js`（按 Asia/Shanghai 日期 + 模型 schedule 时段分桶，做带非负约束的最小二乘反推四类单价，报告秩/欠定/残差）；新增 `GET /api/nuaa-gateway/usage` 并在 `plugin.apply` 接线；新增 Client `model-usage.cjs`，把计价页改为「本地监测推断」SVG 柱状图 + 按时段推断单价表 + 状态/说明，并保留原试算与基准快照；补测试、构建 client.js、更新文档版本。

**完成（2026-12-15）**：

- **Host 用量**：`src/host/usage.js`（555 行）新增 `createUsageMeter` / `monitorUsageStream` / `createFileUsageStore`。`monitorUsageStream` 只包 NUAA provider 的流：第一次尝试由 `withFallback` 的 `next` 包装，重试通过 `__nuaaRetry` 在源头再包一次；官方回退与 `__nuaaProbe` 不记录。捕获 DSH `TokenUsage` 互斥计数（`inputTokens` 未缓存输入、`cacheReadTokens/cacheWriteTokens` 另计、`outputTokens` 已含 reasoning；已核对 `dsh-llm/src/types.ts` 与 pi-ai `parseChunkUsage`）。meter 在请求开始（基线缺失/超过 30s）与请求结束后约 250ms 读取 `/v1/me`，将 `budget_spent` 增量与 pending token 向量配对；混合模型、`budget_reset_at` 变化/spent 回退、零增量（重试后）丢弃并计入 `monitor.dropped`；无 pending 的正增量记 `unattributedCost`。默认仅内存（14 天/2000 条），插件行可选 `usageStorePath` 写 JSON（原子 rename；不含 prompt/响应/Key；损坏/写失败不影响流）。`recordUsage` 在 finish/流结束只记最后一个 usage chunk；包装层对监测异常做了隔离。
- **Host 推断**：`src/host/price-inference.js`（425 行）新增 `zonedTimeParts` / `periodForModel` / `solveComponentPrices` / `inferPriceBuckets`。观测按模型 + 本地日期 + schedule 时段分桶（当前只有 `deepseek-v4.1-flash` 工作日 09–12、14–18 ×2；其它「全天」；`mixedPeriods` 不参与求解）。只把有 token 的分量作为活动列；列归一化后算秩；秩不足返回 `underdetermined` + `needed` 且 `prices` 全 null；满秩时枚举活动列子集做 NNLS（正规方程 + 部分主元高斯消元），取最小 SSE，返回 `prices`（未观测分量为 null）/`activeColumns`/`rank`/`samples`/`rmseCny`/`maxResidualCny`/`status`（`ok`/`boundary`/`inconsistent`，残差阈值 3e-6 CNY）。
- **路由/插件**：`src/host/routes.js` 新增 `GET /api/nuaa-gateway/usage`（owner-only、只读；返回当前 report，不主动请求额度；无 meter 时返回 empty report）；`src/host/plugin.js` 创建 meter 并接入 stream 包装（`__nuaaRetry` 单独走 monitor，非重试走 `withFallback` + monitoredNext）；`src/host/testing.js` 导出新常量/函数；`cordis.patch.yml` 注释说明 `usageStorePath`。
- **Client**：新增 `src/client/model-usage.cjs`（183 行）；`constants.cjs` 加 `USAGE_PATH`；`model-picker.cjs`（947 行）在计价页新增「查看模型 + 刷新用量」、usage 读取/状态/空态、`buildChartBars` SVG 柱状图（高峰着色）、按「日期 · 时段」推断真实单价表（4 分量、基准倍率、样本、RMSE/状态/欠定提示）、监测来源/基线/错误/未归属/跳过计数与求解式/短期有效说明；原「本地费用试算」与 2026-12-14 基准快照保留在下；`model-styles.cjs`（150 行）补对应样式与窄屏适配。`npm run build:client` 重建 `client.js`（2160 行 / 121,344 bytes；workspace-write 首次 EPERM，经更宽权限重试成功）。
- **测试**：新增 `test/cases/usage.mjs`（472 行，13 条）：Client helper、时区/时段/跨 UTC 日界、4 分量 NNLS 与未观测列 null、共线 underdetermined/单列、噪声 inconsistent、日期+时段分桶/跨时段排除、meter 基线/配对、混合模型丢弃、周期重置、零增量重试丢弃、`monitorUsageStream` 透传/只记最后 usage/finish 后 break、JSON 文件往返/损坏/新 meter 载入、127.0.0.1 假 `/v1/me` 端到端 `usage chunk → meter → GET /usage`。`client.mjs` hooks 桩新增 3 根 SVG 柱、时段表/基准倍率/欠定提示/刷新断言；`host-surface.mjs` 更新四条路由（usage 仅 GET）。`npm test` → **111 passed / 0 failed**，exit 0。
- **版本/文档**：`package.json` → 2.14.0；`CHANGELOG.md` 新增 2.14.0；`docs/ARCHITECTURE.md`（§1/§2 文件表/§3.6/§5 路由/§8.4/§10.2/§11 契约/§12 不变量）、`docs/HANDOFF.md`、`docs/CODE-REVIEW.md` §12、`README.md`、`DEPLOY.md`、`AGENTS.md`、`docs/NUAA-API-FINDINGS.md` 同步；`WORKLOG` 本条为追加。

**未验证/限制**：

- **没有用真实 Key 在真实扣费下验证推断价**。本次验证的是合成观测的数学解、127.0.0.1 假 `/v1/me` 配额配对、时区/时段、欠定/噪声状态与无 DOM hooks 渲染。真实环境中共享同一 Key 的其它客户端消费、失败请求计费、重试计费、`/v1/me` 只有 6 位小数、动态折扣、采样时间与扣费入账时序都会影响推断；界面与文档都写明「推断价不是账单，以 /v1/me 实扣为准」。
- **真实浏览器/Dsh Desktop 没有手测**：新图表/表格视觉、刷新交互、窄屏横向滚动、焦点/IME/多标签页等沿用原有未验证边界。hooks 桩测试不等于 DOM/browser 测试。
- **真实 DSH profile 的 `usageStorePath` 持久化未验证**：文件往返/损坏忽略只在临时目录单测，没有验证真实 profile 权限、长时间运行、并发写与重启载入。
- `../dist` 未重新构建/打包（仍为 2.12.0 产物；workspace 外，需要批准）；`SMOKE_LIVE=1` 整包仍未跑。

## 2026-12-16 · 模型计价页移除试算并加入可编辑的本地价格表（v2.14.0 → 2.15.0）

**用户请求**：把模型计价页里的「价格试算」删除，新增「记录价格」功能方便把已获取的时段价格记录下来，并允许编辑价格表，包括不同时段不同价格。

**完成（2026-12-16）**：

- **Host 价格表**：新增 `src/host/price-book.js`（249 行）——`createPriceBook({store?,now?})` 内存表与可选 `createFilePriceStore(path)`（原子 rename、version=1、损坏/版本不符忽略）；`replace(entries)` 整表校验后原子替换（≤500 条；id 缺省生成且唯一；model 必须为 19 项 NUAA 目录 id；slot 非空 ≤80；window ≤160；note ≤200；四项单价为 null 或非负数字，至少一项非 null），错误码 `INVALID_ENTRIES/INVALID_ENTRY/UNKNOWN_MODEL/INVALID_SLOT/INVALID_PRICE/EMPTY_PRICES/DUPLICATE_ID`，非法请求不改变旧表；快照含 `persistent/lastStoreError/updatedAt/currency/unitTokens/note`。
- **路由/插件**：`src/host/routes.js` 新增 `GET/POST /api/nuaa-gateway/prices`（owner-only）；`plugin.js` 读取可选 `priceStorePath` 配置创建价格表并传入 `registerRoutes`；`cordis.patch.yml` 注释说明；`testing.js` 导出价格表函数/常量。
- **Client**：新增 `src/client/model-price-book.cjs`（248 行）——字符串草稿、`parsePriceInput`（留空→null）、`validatePriceDrafts`、`bucketHasRecordablePrice`、`recordBucketPrice`（同模型+时段 upsert，否则新增；带 date/推断/样本备注与 schedule 说明）、`readPriceBook`/`writePriceBook`、`describePriceBookFailure`；`constants.cjs` 增加 `PRICE_BOOK_PATH`。`model-pricing.cjs` 删除试算解析/估算 helper，仅保留 `DEFAULT_PRICE_MODEL/priceDigit/scheduleLabel`。`model-picker.cjs`（1201 行）计价页删除本地费用试算卡，推断表每行新增「记录价格」按钮（欠定/无可记录价禁用），新增「已记录的价格」表（模型/时段/时段说明/四项单价/备注，新增/删除/编辑/保存价格表，行内校验、独立保存中禁用、与主保存互锁），只读基准价快照保留；`model-styles.cjs` 移除试算卡样式、增加价格表输入/行内错误样式（窄屏仍横向滚动）。
- **测试**：新增 `test/cases/price-book.mjs`（7 条，覆盖 Host 校验/存储/路由/插件 `priceStorePath` 与 Client helper）；`host-surface.mjs` 改五条路由；`models.mjs` 更新 Client 计价 helper 断言；`client.mjs` hooks 桩更新为：试算区不存在、价格表空态、记录推断价（欠定按钮禁用）、编辑时段/单价并保存、新增/删除行。`npm run build:client` 重建 `client.js`（2592 行 / 144,325 bytes）；`npm test` → **118 passed / 0 failed**，exit 0。
- **版本/文档**：`package.json` → 2.15.0；`CHANGELOG.md` 新增 2.15.0；`README.md`、`AGENTS.md`（新增本地价格表不变量 16）、`docs/ARCHITECTURE.md`（§3.5/§3.7/§5 路由/§8.4/§10.2/§12）、`docs/HANDOFF.md`、`docs/CODE-REVIEW.md` §13、`DEPLOY.md`、`docs/MULTIMODAL-NOTICE.md`、`docs/NUAA-API-FINDINGS.md` 同步。

**未验证/限制**：

- 没有在真实浏览器/Dsh Desktop 手测新价格表的编辑/新增/删除/保存交互、焦点、IME、窄屏横向滚动与多标签页并发；hooks 桩不是浏览器/DOM 测试。
- 没有在真实 DSH profile 验证 `priceStorePath` 持久化（仅临时目录往返/损坏忽略与跨 Host 实例离线测试）；没有跑 `SMOKE_LIVE=1`。
- 价格表是用户记录（推断或手填），不是账单/实扣验证；推断价与 `/v1/me` 实扣的偏差边界同 2.14.0。
- `../dist` 未重新构建/打包（仍是 2.12.0 产物；在 workspace 外需另行批准）。

## 2026-12-17 · 实时 API 模型目录检查（问答，无代码改动）

- 用本机 DSH 凭证库中的 `NUAA_GATEWAY_KEY`（只读、不打印）请求实时 `GET /` 与 `GET /v1/models`：`GET /` 200，网关版本 `octafuse-proxy 2.22.0`（2026-12-14 记录为 2.21.0）；`GET /v1/models` 200，仍为 **19 个模型**，与内置目录相比新增 0、缺失 0。
- 19 项 `pricing_profile` 的 base tier（input/output/cache_read/cache_write）与 `deepseek-v4.1-flash` 的工作日 09:00–12:00、14:00–18:00 ×2 schedule 与 2026-12-14 本地快照一致；`deepseek-flash` 的 `display_name` 变为 `DeepSeek flash（最新1214版）`（插件内显示名仍为 `DeepSeek Flash`），其余容量/模态/发布日未发现需要改内置目录的变化。
- 实时 `discounts.default.current.composite_factor`：`deepseek-v4.1-flash` 当前为 2（处于高峰时段），`glm-5.3`/`glm-5.3-flash`/`kimi-k2.7-code-highspeed`/`kimi-k2.8-preview`/`kimi-k3`/`mimo-v2.6-flash`/`mimo-v2.6-pro`/`minimax-m3.1-flash`/`step-5-preview` 等当前为 3.4；这些动态折扣仍按设计不写入本地基准价快照。
- 部分模型的 `inbound` 只列 `openai/chat` 或列有 `responses`/`anthropic/messages`；插件当前只走 OpenAI chat completions，不影响接入。
- 结论：插件模型目录是硬编码（`src/host/models.js` 的 `ADVERTISED`、`cordis.patch.yml` 的 `providers.nuaa.models`），价格是 `src/host/pricing.js` 的静态快照；运行时不会调用 `/v1/models` 自动发现模型（只有 `test/cases/live.mjs` 与 `scripts/nuaa-*.mjs` 探测脚本会请求）。本次没有新增/下线模型，未改代码。

### 追问：上下文长度能否动态获取

- API 能提供：实时 `/v1/models` 每个条目有 `model_info.context_window` 与 `model_info.max_tokens`（顶层只有 `id/object/owned_by/model_info`，没有顶层容量字段）。当前插件未使用这些字段，仍由 `src/host/models.js` 的 `ADVERTISED` 和 `cordis.patch.yml` 静态声明。
- DSH 模型目录由 `llm-pi-ai` 的配置/settings 决定，不是插件按请求动态返回；要改容量需经 `ctx.settings.mutate` 写入 `providers.nuaa.models` 并触发配置重载，或改补丁。
- 核对当前安装的 `dsh-llm-pi-ai 0.3.0-rc.3`：`src/discovery.ts` 的模型发现会请求 `GET {baseURL}/models`，但只从条目顶层读 `context_window`/`max_tokens`/`display_name` 等字段；NUAA 把容量放在 `model_info` 下，通用发现拿不到容量和显示名。并且发现结果只是候选，需显式采用，不会自动改配置。
- 目录标称值不等于实际硬顶：`deepseek-v4.1-flash` 标称 `context_window=1000000`、`max_tokens=384000`，但实测网关「输入 + max_completion_tokens」合计硬顶为 272144；动态同步必须保留有效上限策略/人工覆盖，不能直接照抄。
- 未改代码；若要实现，倾向在模型设置页增加「从网关刷新目录」显式动作，解析 `model_info` 后预览差异并经官方 settings 写入，保留静态默认与离线回退。

## 2026-12-17 · 网关拉取模型/上下文与设置锁（v2.15.0 → 开始）

**用户请求**：在模型选择页增加「拉取模型」按钮，在模型设置页增加「拉取模型设置」按钮；从网关拉取当前模型与上下文长度，同时不影响原有功能，方便用户自定义上下文长度；为每个模型增加「设置锁」，锁定后对应设置不会被自动替换。

**已确认决策**：

- 「拉取模型」合并网关新模型并允许接入；内置 19 个保留；新模型默认不勾选；网关未返回的模型保留并标记。
- 「拉取模型设置」填入网关标称 `context_window` / `max_tokens`；未锁定草稿直接覆盖并提示；`max_tokens >= context_window` 时钳制为 `context_window - 1`。
- 设置锁只防「拉取模型设置」「恢复全部默认」等自动替换，仍可手动编辑。
- 锁保存在 Host 本地 JSON（可选插件行配置 `modelLockStorePath`，未配置仅内存）；DSH 模型 schema 没有锁字段，不伪造。
- 内置 19 模型默认目录、默认模型 272144/131072 与 4 个 1.02M 例外不变；模型计价页本次不扩展。

**计划**：新增 `src/host/gateway-catalog.js` 与 `src/host/model-locks.js`；让 `models.js` 支持动态目录读写；新增 `POST /api/nuaa-gateway/models/fetch`、`GET/POST /api/nuaa-gateway/models/locks` 并让 `/models` 响应带锁；Client 增加拉取按钮、锁按钮、合并/覆盖/钳制 helper 与提示；补 Host/Client 回归测试并重建 `client.js`；同步版本 2.16.0 与文档。

**完成（2026-12-17）**：

- **Host 目录**：新增 `src/host/gateway-catalog.js`——`gatewayModelsUrl`、`parseGatewayModels`（读取嵌套 `model_info`，容量仅正安全整数，模态过滤为 text/image，始终含 text，跳过空/重复条目）、`fetchGatewayModels`（复用 Key 解析、Bearer、family 4、10s 超时、4 MiB 上限、错误码）、`createGatewayCatalog`（内置 19 + 网关新增运行期 overlay，缺失标记，默认容量 `min(标称,272144)` / `min(标称,131072,context-1)`，limits 取标称，重名追加 id）。
- **Host 模型/锁**：`src/host/models.js` 的 `publicNuaaModels` / `readNuaaModelState` / `validateModelSettings` / `composeModels` / `saveNuaaModelState` 接受可选 catalog；当前 catalog 的新 id 可保存且只写 DSH schema 6 字段；无 catalog 调用保持原 19 模型行为。新增 `src/host/model-locks.js`（`createModelLockBook` / `createFileModelLockStore`，version=1、原子 rename、损坏忽略、未知 id 允许、最多 500 条、写失败 `lastStoreError`）。
- **路由/装配**：`src/host/routes.js` 新增 `POST /api/nuaa-gateway/models/fetch`（400/502/503）与 `GET/POST /api/nuaa-gateway/models/locks`（非法 400），现有 `/models` GET/POST 响应带 `locks` 快照；`plugin.js` 读取可选 `modelLockStorePath` 并装配 catalog/lockBook；`testing.js` 导出新测试缝；`cordis.patch.yml` 注释说明。
- **Client**：`constants.cjs` 新增 fetch/locks 路径；`model-settings.cjs` 新增 `fetchGatewayCatalog` / `readModelLocks` / `writeModelLocks`；`model-preferences.cjs` 新增 `mergeCatalogState` / `applyFetchedSettings` / `toggleLockId` / 锁快照 helper；`model-picker.cjs` 增加「拉取模型」「拉取模型设置」按钮、每行「锁定/已锁定」、覆盖/钳制/跳过提示、锁元数据与恢复默认跳过锁定；`model-styles.cjs` 增加中性提示、网关新增/未返回标记、锁按钮样式与操作列加宽。
- **测试/构建**：新增 `test/cases/catalog.mjs` 8 条；`host-surface.mjs` 改七条路由（fetch 仅 POST）；`client.mjs` 新增拉取/锁 hooks 桩渲染用例；`smoke.mjs` 注册新套件。`npm test` → **127 passed / 0 failed**，exit 0；`node --check client.js` 通过；`client.js` 与源码字节一致（168,042 bytes）。本机 `npm run build:client` 写 `client.js` 两次 EPERM，改用 `renderClientBundle(root)` 经文件工具写入，内容与构建函数一致。
- **版本/文档**：`package.json` → 2.16.0；`CHANGELOG.md` 2.16.0；`README.md`、`DEPLOY.md`、`AGENTS.md`（不变量 1/12/14/18 与已知未验证）、`docs/ARCHITECTURE.md`（§3.8、路由、测试表、§11/§12）、`docs/HANDOFF.md`、`docs/CODE-REVIEW.md` §14、`docs/NUAA-API-FINDINGS.md`、`locale/zh.json`/`en.json` 同步。

- **真实只读拉取验证**：用本机已存 `NUAA_GATEWAY_KEY` 调 `fetchGatewayModels` 请求真实 `GET /v1/models`（未打印 Key）：200，19 个模型，嵌套 `model_info` 解析成功（如 `deepseek-flash` 的 `display_name=DeepSeek flash（最新1214版）`、`context_window/max_tokens=1024000/1024000`）；本次网关没有新增模型，新模型合并/保存分支仍由 127.0.0.1 假服务测试覆盖。

**未验证/限制**：

- 真实浏览器/Dsh Desktop 的拉取按钮、锁按钮、提示/窄屏视觉、焦点恢复、IME、多标签页未手测；hooks 桩不是 DOM/浏览器测试。
- 没有在真实 DSH 上点「拉取模型/拉取模型设置」，也没有验证新模型写入后 DSH 模型选单/目录的刷新或重启持久化；没有在真实 profile 验证 `modelLockStorePath` 重启持久化；`SMOKE_LIVE=1` 整包未跑。
- 目录快照只在当前插件运行期保留；重启后已保存的新模型仍在 DSH settings 中，但需再点「拉取模型」重新发现并自动勾选。`modelLockStorePath` 未配置时锁只在内存。
- 新模型不进入模型计价页的 19 项基准价快照；新模型的本地用量仍会被 meter 记录，但计价页选择器/基准表本次未扩展。
- `../dist` 未重新构建/打包（仍是 2.12.0 产物）。

## 2026-12-17 · 拉取后更新内置模型显示名（v2.16.0 → v2.16.1）

**用户反馈**：拉取模型后模型名称和之前一样；确认 2.16.0 只给新增模型使用网关 `display_name`，内置 19 个保留规范名称。用户要求拉取后也更新名称。

**完成（2026-12-17）**：

- `src/host/gateway-catalog.js` 的 `builtinEntry` 使用网关 `display_name` 作为有效 `name`（重名追加 id）；`models.js` 的 `composeModels` 对本次已从网关拉取的模型在保存时覆盖 `name`，网关未返回的模型保持原名，未拉取时行为不变；其它字段与未识别自定义模型保留。
- 测试：`catalog.mjs` fixture 增加 `deepseek-flash` 的显示名变化（`DeepSeek flash（最新1214版）`），覆盖解析/目录合并/read/save/Client 合并；`client.mjs` hooks 桩断言拉取后选择列表/设置行显示新名称，并更新依赖名称的 aria-label。`npm test` → **127 passed / 0 failed**。
- 版本/文档：`package.json` → 2.16.1；`CHANGELOG.md` 2.16.1；`README.md`、`DEPLOY.md`、`AGENTS.md`（不变量 1/18 名称规则）、`docs/ARCHITECTURE.md`（§3.4/§3.8 名称更新）、`docs/HANDOFF.md`、`docs/CODE-REVIEW.md` §15 同步。
- **未验证**：真实浏览器视觉/焦点、真实 DSH 保存后模型选单/目录刷新、真实 profile 的 `modelLockStorePath` 重启持久化、`SMOKE_LIVE=1` 整包。

## 2026-12-17 · 模型名称持久化到设置锁 JSON（v2.16.1 → v2.16.2）

**用户请求**：模型名称持久保存；抓取模型名称后写入之前保存设置锁的 JSON 文件；每次启动从文件读取，不直接使用硬编码值。

**完成（2026-12-17）**：

- `model-locks.js` 的同一个 `modelLockStorePath` JSON 增加 `names`（id→显示名）与 `namesUpdatedAt`；`createModelLockBook` 增加 `nameMap()`/`replaceNames()`，兼容无 `names` 的旧文件；`snapshot()` 也带 `names`。
- `plugin.js` 启动时先创建 lockBook，再 `createGatewayCatalog({ names: lockBook.nameMap() })`；`routes.js` 的 `/models/fetch` 成功后调用 `locks.replaceNames(catalog.names())` 持久化。`gateway-catalog.js` 的 `builtinEntry` 使用持久化名称并标 `nameFromGateway`，`models.js` 的 `composeModels` 据此覆盖 `name`；未配置 `modelLockStorePath` 时仍仅内存。
- 测试：`catalog.mjs` 覆盖名称写入锁文件、跨实例读取、`createGatewayCatalog({names})` 启动注入；`npm test` → **127 passed / 0 failed**。
- 版本/文档：`package.json` → 2.16.2；`CHANGELOG.md` 2.16.2；`README.md`、`DEPLOY.md`、`AGENTS.md`、`docs/ARCHITECTURE.md`、`docs/HANDOFF.md`、`docs/CODE-REVIEW.md` §16 同步。
- **未验证**：真实浏览器视觉/焦点、真实 DSH 保存后模型选单/目录刷新、真实 profile 的 `modelLockStorePath` 重启持久化、`SMOKE_LIVE=1` 整包。

## 2026-12-17 · 修复重启后模型名回退硬编码（v2.16.2 → v2.16.3）

**用户反馈**：重启 DSH 后模型菜单仍显示硬编码名称，而不是之前获取并保存的名称。

**排查**：读取本机 profile `C:\Users\Hunter-CHCL\.dsh\profiles\desktop\cordis.patch.yml`：没有 `nuaa-gateway` 插件行，也没有 `modelLockStorePath`；profile 目录及 `.dsh` 下没有锁 JSON 文件。按 2.16.2 实现，未配置路径时锁与名称只在内存，所以重启后丢失。DSH settings 中已保存 3 个已接入模型的 `name`（含 `deepseek-flash` 的 `DeepSeek flash（最新1214版）`），但插件此前不会从 settings 回填名称。

**修复（2026-12-17）**：

- `src/host/model-locks.js`：新增 `MODEL_LOCK_STORE_FILE_NAME` 与 `defaultModelLockStorePath(env, home)`，优先 `DSH_PROFILE_DIR/nuaa-gateway-model-locks.json`，否则 `~/.dsh/nuaa-gateway-model-locks.json`；更新文件头注释。
- `src/host/plugin.js`：`modelLockStorePath` 未配置时使用默认路径；显式字符串优先；`false` 关闭持久化。
- `src/host/gateway-catalog.js`：新增 `seedNames(map)`（只补锁文件缺失的 id，不覆盖锁文件/本次网关名称）；构造注入与 `names()` 均按锁文件 id ≤200、名称 ≤300 过滤。
- `src/host/models.js`：`readNuaaModelState` / `saveNuaaModelState` 读取 profile 的 `providers.nuaa.models[].name` 并回填 catalog。
- `src/host/testing.js`：导出 `MODEL_LOCK_STORE_FILE_NAME`、`defaultModelLockStorePath`。
- `test/fixtures/host.mjs`：默认注入 `modelLockStorePath: false` 避免离线测试读写真实 profile；需要测试默认路径时传 `defaultModelLockStore: true`。
- `test/cases/catalog.mjs`：新增 3 条回归（默认路径解析、settings 回填与优先级、未配置默认持久化跨实例及 `false` 仅内存）。

**验证**：`npm test` → **130 passed / 0 failed**。本轮未改 Client 源码，未重建 `client.js`。

**未验证**：真实 DSH 重启后的默认锁文件写入与真实浏览器界面；升级后需重启 DSH 加载新代码，已保存到 DSH settings 的名称会立即回填，其他模型需点一次「拉取模型」才会写入完整名称映射。

## 2026-12-17 · 模型计价高峰时段编辑页（计划，v2.16.3 → v2.17.0）

**用户请求（已确认范围）**：把「模型计价」页里的计价高峰时段从只读识别文字改为点击后进入独立编辑页；页面按周一至周日选择，并逐天用钟表形式选择多个起止时段；保存后影响本地用量推断分桶，不再是普通价格表备注。

**计划要动的文件与验证方式**：

- Host：新增 `src/host/price-schedules.js`（规则校验/签名/覆盖存储与默认持久化路径）；改 `price-inference.js`（显式规则分类；签名不匹配的旧观测不参与推断）、`usage.js`（记录批次规则签名、报告 `skippedStaleSchedules`、支持注入有效规则）、`routes.js`（`GET/POST /api/nuaa-gateway/schedules`）、`plugin.js`、`testing.js`、`test/fixtures/host.mjs`、`cordis.patch.yml`、`test/smoke.mjs`。
- Client：新增 `model-schedule.cjs`（草稿/校验/摘要/HTTP）与 `model-clock.cjs`（24 小时钟面时间选择器）；改 `model-picker.cjs`（入口按钮、独立编辑页、星期与逐日时段、保存/恢复默认、焦点与 Escape 层级）、`model-styles.cjs`、`constants.cjs`、`model-usage.cjs` 及生成的 `client.js`。
- 测试：新增 `test/cases/price-schedules.mjs`；扩展 `usage.mjs`、`host-surface.mjs`、`client.mjs`；默认离线运行 `npm test`，并运行 `npm run build:client` 与 `node --check client.js`。
- 边界：规则只影响本机推断与记录说明，不改变网关实际扣费；旧规则观测保留但不参与新规则推断，恢复默认后可重新使用；`priceScheduleStorePath` 默认写入 profile JSON（`false` 仅内存）；不含 prompt/响应/Key。真实浏览器视觉/焦点与真实 profile 重启持久化未手测前不写成已验证。

## 2026-12-17 · 模型计价高峰时段编辑页（完成，v2.16.3 → v2.17.0）

**范围（经用户确认）**：调整对象是模型计价的高峰时段规则（驱动本机推断分桶），不是「已记录的价格」表自由文本；页面含周一至周日与每天钟表形式时段选择。

**完成**：

- Host：新增 `src/host/price-schedules.js`（规则校验/规范化/稳定签名/覆盖调度簿/文件存储与默认 profile 路径）；`price-inference.js` 抽出 `periodForSchedule` 并让 `inferPriceBuckets` 接受显式规则；`usage.js` 记录 `scheduleKey`、支持注入 `scheduleFor`、旧规则观测计入 `skippedStaleSchedules` 并从推断/公开观测排除、跨规则混合批次计入 `skippedMixedPeriods`；`routes.js` 新增 `GET/POST /api/nuaa-gateway/schedules`；`plugin.js` 装配 `priceScheduleStorePath`（默认 `<DSH_PROFILE_DIR>/nuaa-gateway-price-schedules.json`，无环境变量回退 `~/.dsh/...`，`false` 仅内存）并注入 meter；`testing.js`、`test/fixtures/host.mjs`、`cordis.patch.yml` 同步。
- Client：新增 `src/client/model-schedule.cjs`（按天草稿/校验/合并/复制/等价/摘要/HTTP）与 `src/client/model-clock.cjs`（24 小时钟面两步选择 + 上午/下午 + 分钟刻度/输入 + `24:00`）；`model-picker.cjs` 增加计价页顶部与基准表入口、隐藏标签的独立编辑页、逐日多时段、倍率、复制、行内错误、实时预览、恢复默认、保存后刷新用量，Escape 层级与保存中禁用；`model-styles.cjs`、`constants.cjs` 同步；`client.js` 由 `npm run build:client` 重新生成（236,828 bytes）。
- 测试：新增 `test/cases/price-schedules.mjs` 12 条；`test/smoke.mjs` 加入套件；`host-surface.mjs` 改八条路由；`client.mjs` 计价桩增加 `/schedules` 处理并新增编辑页 hooks 桩用例（7 星期、空时段报错、钟表子时段回写、倍率校验、保存 payload、刷新用量、自定义标记、恢复默认 `null`、Escape 三层）。
- 验证：`npm run build:client` 成功；`npm test` → **143 passed / 0 failed**，exit 0；`node --check client.js` 通过。
- 文档/版本：`package.json`/CHANGELOG 2.17.0；README、DEPLOY、ARCHITECTURE（§3.6/§3.9/§8.4/§12）、CODE-REVIEW §18、HANDOFF、AGENTS 同步。

**未验证**：真实浏览器/Dsh Desktop 钟表弹层视觉、焦点/键盘/IME/窄屏与多标签页；真实 profile 的 `priceScheduleStorePath` 重启持久化；真实网关扣费下按自定义规则推断。hooks 桩不是 DOM 测试；未运行 `SMOKE_LIVE=1`，未重建 workspace 外 `dist`。

## 2026-12-25 · max_completion_tokens 超限报错修复（v2.17.0 → v2.17.1）

**用户反馈**：有时出现 `INVALID_REQUEST 400: ... {"code":"invalid_parameter_error","message":"Range of max_completion_tokens should be [1, 393216]","type":"invalid_request_error"}`。

**定位**：

- 解压并搜索本机 DSH 会话日志（`~/.dsh/sessions/*/*/session.v4.jsonl.zstd`，多帧 zstd），在 `CKYF-2027` 与 `JLC-Sourcing-MCP` 历史会话的 `assistant/attempt` / `turn/end` 中找到同一报错；对应 `request/header.config` 均为 `{provider:'nuaa', model:'deepseek-flash', maxTokens:1023999}`，当前 profile 的 `providers.nuaa.models` 也保存了该值。
- DSH `llm-pi-ai` 会把模型条目显式 `maxTokens` 物化为请求默认 `max_completion_tokens`；`pi-ai` 仅在 `model.contextWindow` 内钳制。用户 profile 中 `deepseek-flash.contextWindow=1024000`，因此实际发送接近 102 万 tokens。
- 用本机已存 Key 直连真实网关（不打印 Key）探测：`deepseek-flash` 的 `max_completion_tokens=1023999` 有时返回 200（含完整 system/tools 形状），部分请求/会话报 `[1,393216]`，与「有时报错」一致；另测 `deepseek-v4.1-flash` 报最多 272144，`minimax-m4` 报最多 262144。未逐一探测所有 19 模型的所有路由。

**修改（计划与实际一致）**：

- Host：`src/host/constants.js` 新增 `GATEWAY_MAX_COMPLETION_TOKENS=393216` 与 `CLAMPED='__nuaaClamped'`；`src/host/models.js` 收紧 `NUAA_MODEL_LIMITS`，新增 `clampNuaaRequestMaxTokens`、`repairNuaaModelMaxTokens`；`src/host/gateway-catalog.js` 的 `limits.maxTokensMax` 收紧；`src/host/plugin.js` 在 `apply` 中触发启动修复，并以 `{prepend:true}` 注册 `llm/stream`，对超限 `maxTokens` 使用副本递归一次并带标记，不修改 DSH 冻结请求；`src/host/testing.js` 导出新函数。
- Client：`src/client/model-preferences.cjs` 的 `applyFetchedSettings` 除 `max >= context` 外再按 `limitOf(model,'maxTokens')` 钳制（去重计数）；校验错误改为「不能超过上限」；`src/client/model-picker.cjs` 的拉取/设置提示补充 393216 硬顶；重新生成 `client.js`（237,201 bytes）。
- 测试：`test/fixtures/host.mjs` 记录 `ctx.on` 的 options 并返回 `apply` 的 Promise；`test/cases/models.mjs` 新增 4 条覆盖硬顶 limits/拒绝保存 393217、启动修复 1023999 与 `contextWindow - 1` 钳制/只读跳过/幂等、`plugin.apply` 自动修复与 `prepend`、`llm/stream` 超限副本递归与未超限直通；`test/cases/catalog.mjs` 与 `test/cases/client.mjs` 更新拉取设置期望为 393216。
- 文档/版本：`package.json` → 2.17.1；CHANGELOG、README、DEPLOY、AGENTS 不变量 1/18、ARCHITECTURE（§3.1/§3.5/§8.4/§12 与验证边界）、HANDOFF、NUAA-API-FINDINGS、API-KEY-GUIDE 同步。

**验证**：

- `npm run build:client` → `client.js` 237,201 bytes；`npm test` → **147 passed / 0 failed**（exit 0，默认离线）；`npm test` 中 `client.js` 与源码字节一致。测试数由 143 增至 147。
- 真实网关探测（2026-12-25，只读/极小 chat，未打印 Key）：会话日志确认失败配置；直连验证 `deepseek-flash` 的 1023999 请求在部分路由 200、用户会话中报 `[1,393216]`；`deepseek-v4.1-flash` 与 `minimax-m4` 分别给出 272144 / 262144 上限。
- **未验证**：真实 DSH 重启后 `plugin.apply` 内 `repairNuaaModelMaxTokens` 是否在 settings 服务可用时成功写入 profile 并立即重载 `llm-pi-ai`；真实浏览器设置提示与保存；`SMOKE_LIVE=1` 整包；`../dist` 未重建（仍在 workspace 之外，dist 文件仍是 2.12.0）。当前真实 profile 的 `deepseek-flash.maxTokens` 仍需用户重启 DSH/重载插件触发起始修复，或手动在模型设置保存一次，才会永久变为 393216。

## 2026-12-26 · 修复启动期 settings 写入死锁（v2.17.1 → v2.17.2）

**用户反馈**：DSH 桌面端启动后进程挂在后台、无法打开界面。

**定位**：

- 读取 `~/AppData/Roaming/@deepseek-ai/dsh-desktop/logs/crash-*`：启动阶段 `dsh desktop host stopped`，宿主未发送 `ready`；真实 Electron 进程中 `MainWindowHandle = 0`，宿主存活并监听端口但 `boot` RPC 一直等待。
- 按主进程参数直接拉起 dsh-desktop-host：停在 `runProfile` 阶段；Node inspector 显示仅剩 2 个本地服务、5 个文件监听与一个保持的 TLS 连接（lcsc-agent），无挂起请求。
- 用 profile 副本二分 bundle：核心官方插件 1.5s 内 ready；仅加回 `@local/dsh-nuaa-gateway` 即挂起（`dsh-claude-preset`、`dsh-firmware`、lcsc-agent MCP、dsh-pocket 等均排除）。
- 源码链路：`plugin.apply()` 是 `async` 且末尾 `await repairNuaaModelMaxTokens(ctx)`；profile 的 `deepseek-flash.maxTokens=1023999` 超限触发 `settings.mutate → configEditor.edit → hmr.runExclusive`，而启动期 HMR 配置刷新操作正在等 `loader.await()`（等各插件 `apply` 返回），形成死锁。副本中仅把 1023999 改为 393216 或移除该 bundle 后即可 ready（验证根因，非正式修复）。

**修改（计划与实际一致）**：

- Host：`src/host/plugin.js` 的 `apply` 恢复同步，改用 `scheduleNuaaModelMaxTokenRepair(ctx)` 并经 `ctx.effect` 注册清理；`src/host/models.js` 新增 `STARTUP_REPAIR_DELAY_MS=1000` 与 `scheduleNuaaModelMaxTokenRepair(ctx,{delayMs})`（`setTimeout` + `unref`，返回取消函数），到期调用原有 `repairNuaaModelMaxTokens`（保留字段/revision/只读跳过不变）；`repairNuaaModelMaxTokens` 注释写明禁在 `apply` 内等待；`src/host/testing.js` 导出新函数/常量。
- 测试：`test/cases/models.mjs` 更新 apply 用例（`apply` 非 async/返回 `undefined`、apply 期间 `mutate` 0 次、延迟后修复一次并钳到 393216、`prepend` 保持），新增定时器取消测试与源码静态守卫（禁止 `async function apply`、`await repairNuaaModelMaxTokens`、`settings.mutate(`）。
- 防复发文档：`AGENTS.md` 新增不变量 20「启动期禁止配置写入（HMR 死锁）」与常见坑条目；`docs/ARCHITECTURE.md` §11/§12 与验证边界更新；`docs/CODE-REVIEW.md` §20；`docs/HANDOFF.md`；`README.md` / `DEPLOY.md` / `package.json` → 2.17.2。

**验证**：

- `node --check` 通过；`npm test` → **149 passed / 0 failed**（默认离线；新增 2 条）。
- 真实 DSH 0.3.0-rc.4 宿主 + profile 副本（未触碰真实用户配置）：约 2s 内发出 `ready`；约 1s 后副本 `cordis.patch.yml` 的 `deepseek-flash.maxTokens` 从 `1023999` 变为 `393216`，宿主保持正常。

**未验证**：真实 Electron 窗口点击；真实用户 profile（下次启动 DSH 时由延迟修复写入）；真实浏览器设置提示；`SMOKE_LIVE=1` 整包；`../dist` 未重建（仍为 2.12.0 产物）。

## 2026-12-26 · DSH 0.4.0-alpha.1 兼容性更新（v2.17.2 → v2.18.0）

**背景/检查**：本机 DSH Desktop Runtime 已是 **0.4.0-alpha.1**；profile 的 `@local/dsh-nuaa-gateway@2.17.2`（link 到本仓库）因 `engines.dsh: ^0.3.0-rc.2` 被 DSH 以 `incompatible-version` 整包跳过（`rows: []`）。已读 0.4.0-alpha.1 安装包 `docs/upgrade-guide/README.md` 与 v0.3.0-rc.2→rc.3→rc.4→v0.4.0-alpha.1 的相关指南，并核对 `llm/stream`/GenerateOptions/StreamChunk/TokenUsage、`tools.register` 与 JSON Schema 子集、`dsh-llm-pi-ai.Config`、`settings.describe/mutate` 与 volatile 路径、`connection.fetch.register` owner-only 路由、`sessionController.selectModel`/`agentDefaultModel`/`credentials.resolve`、compaction 默认值与自愈 code、Client `shell.overlay`/`conversation.input.left` slot 与模块加载格式：0.4.0-alpha.1 接口均兼容，5 个工具 schema 与 `cordis.patch.yml` 已通过 DSH 0.4 对应 schema/校验；插件运行逻辑不需要改动。

**计划（开始时的范围）**：

- `package.json`：版本 → 2.18.0；`engines.dsh` → `^0.3.0-rc.2 || ^0.4.0-alpha.1`；`dsh.client.inject` 补 `@deepseek-ai/dsh-client-ui-conversation`。
- `src/client/model-picker.cjs`：设置页 provider 级默认思考档位提示去掉硬编码 `0.3.0-rc.2`；`npm run build:client` 重建 `client.js`。
- 注释/测试：`src/host/models.js`、`cordis.patch.yml`、`test/cases/models.mjs` 版本注释；`test/cases/build.mjs` 更新 engines 期望并断言 client.inject 两个包。
- 文档：同步 `AGENTS.md`、`README.md`、`DEPLOY.md`、`docs/ARCHITECTURE.md`、`docs/CODE-REVIEW.md`、`docs/HANDOFF.md`、`CHANGELOG.md`、`docs/API-KEY-GUIDE.md`、`docs/NUAA-API-FINDINGS.md` 的当前版本/目标 DSH 表述，保留历史。
- 验证：`npm run build:client`、`node --check client.js`、`npm test`；用 DSH 0.4 的 semver/兼容性判断与 schema 校验复核；通过 `plugin_manager` 重排/激活 linked bundle 并确认插件行/工具/Client 注册；不重建 `../dist`、不发付费模型请求。

**实际（与计划一致）**：

- `package.json` → 2.18.0；`engines.dsh` → `^0.3.0-rc.2 || ^0.4.0-alpha.1`；`dsh.client.inject` 补 `@deepseek-ai/dsh-client-ui-conversation`。
- Client：`src/client/model-picker.cjs` 设置页提示改为「DSH 当前只提供 provider 级默认，作用于全部 NUAA 模型；会话里显式选择会覆盖它。」；`npm run build:client` → `client.js` 237,196 bytes / 4318 行。
- 注释/测试：`src/host/models.js`、`cordis.patch.yml`、`test/cases/models.mjs` 版本注释更新；`test/cases/build.mjs` 更新 engines 期望并断言 client.inject 两包。
- 文档：`AGENTS.md`、`README.md`、`DEPLOY.md`、`docs/ARCHITECTURE.md`（新增 §11.1）、`docs/CODE-REVIEW.md`（新增 §21）、`docs/HANDOFF.md`（快照与 2.18.0 小节）、`CHANGELOG.md`（2.18.0）、`docs/API-KEY-GUIDE.md`、`docs/NUAA-API-FINDINGS.md` 同步；保留历史。

**验证**：

- `npm run build:client` → `client.js` 237,196 bytes；`node --check client.js` 通过；`npm test` → **149 passed / 0 failed**（exit 0，默认离线；断言扩充在既有 check 内，数量不变）。
- DSH 0.4 semver 复核：`^0.3.0-rc.2 || ^0.4.0-alpha.1` 接受 0.3.0-rc.2、0.3.0-rc.4、0.3.0、0.3.9、0.4.0-alpha.1、0.4.0-alpha.2、0.4.0、0.4.1；拒绝 0.4.0-alpha.0、0.5.0-alpha.1。
- DSH 0.4 schema 复核：5 个工具 `parameters`/`output.schema` 均通过 `dsh-tools.assertObjectJsonSchema`（0.4.0-alpha.1）；`cordis.patch.yml` 的 `llm-pi-ai` config 通过 `dsh-llm-pi-ai.Config`（0.4.0-alpha.1）。
- 运行中 DSH 0.4.0-alpha.1：`plugin_manager list_bundles` 显示 `@local/dsh-nuaa-gateway` 2.18.0、无 `incompatible-version`、rows 含 `nuaa-gateway`；`set_bundle` 返回 `{"stage":"enable","target":"@local/dsh-nuaa-gateway","enabled":true,"changed":false,"application":"applied","warnings":[]}`；`list_plugins`（offset 240）total 269 含 `include:nuaa-gateway` 且 `fiberPhase: active`；`cordis_inspect` Host `Tool.listTools` 含 `nuaa_gateway_health`、`nuaa_gateway_route`、`nuaa_campus_status`、`nuaa_campus_diag`、`nuaa_campus_connect`；Client `Slots.listSubTree` 显示 `shell.overlay` 的 `nuaa-fallback-ask`/`nuaa-model-picker` 与 `conversation.input.left` 的 `nuaa-campus` 均 active。
- 额外源码核对：DSH 0.4.0-alpha.1 的 `dsh-llm-deepseek` 仍以 `deepseek-official` 为 provider，且 `src/serialize.ts:151` 仍合并 `options.system`。

**未验证**：真实浏览器视觉/焦点/IME/多标签页与设置页保存；真实模型请求/`SMOKE_LIVE=1`/真实 `/v1/me`；0.3.0-rc.2/rc.4 宿主本轮未重跑；`../dist` 未重建（仍 2.12.0 产物）；0.4.0-alpha.0 不支持。
