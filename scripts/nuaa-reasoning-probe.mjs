#!/usr/bin/env node
// 思考强度对照探测：固定题目、固定 temperature:0、每个条件重复多次，
// 比较 reasoning_tokens 的分布，判断档位是否真的改变了行为。
//
// 用法（PowerShell）：
//   $env:NUAA_GATEWAY_KEY = 'sk-...'
//   node scripts/nuaa-reasoning-probe.mjs
//
// 可选环境变量：
//   NUAA_PROBE_TRIALS=3          # 每个条件重复次数（默认 3）
//   NUAA_PROBE_EFFORTS=low,medium,high   # 也可试 none,minimal,low,medium,high,xhigh,ultra,max
//   NUAA_PROBE_MODEL=deepseek-v4.1-flash
//   NUAA_PROBE_BASE_URL=https://token.nuaa.edu.cn/v1
//   NUAA_PROBE_TIMEOUT_MS=120000
//   NUAA_PROBE_MAX_TOKENS=512
//   NUAA_PROBE_PROMPT=...        # 默认是一道鸡兔同笼题
//
// 条件：baseline / thinking disabled / thinking enabled（不带档位）/
//       DSH 形状（thinking enabled + reasoning_effort=<e>，e 默认 low/medium/high，
//       可用 NUAA_PROBE_EFFORTS 改）/ 非法值 reasoning_effort=bogus（单次，看是否被校验拒绝）。
// 结果只是行为证据：样本少、上游路由与随机性都可能影响 reasoning_tokens。

const baseUrl = (process.env.NUAA_PROBE_BASE_URL ?? 'https://token.nuaa.edu.cn/v1').replace(/\/+$/, '');
const key = (process.env.NUAA_GATEWAY_KEY ?? '').trim();
const model = process.env.NUAA_PROBE_MODEL ?? 'deepseek-v4.1-flash';
const timeoutMs = Number(process.env.NUAA_PROBE_TIMEOUT_MS ?? 120000);
const maxTokens = Number(process.env.NUAA_PROBE_MAX_TOKENS ?? 512);
const trials = Math.max(1, Math.trunc(Number(process.env.NUAA_PROBE_TRIALS ?? 3)) || 1);
const prompt = process.env.NUAA_PROBE_PROMPT
  ?? '一个笼子里有鸡和兔共 35 只，共 94 只脚。问鸡、兔各多少只？只回复“鸡X兔Y”。';
const effortList = (process.env.NUAA_PROBE_EFFORTS ?? 'low,medium,high')
  .split(',').map((value) => value.trim()).filter(Boolean);

if (!key) {
  console.error('缺少环境变量 NUAA_GATEWAY_KEY。');
  console.error("  $env:NUAA_GATEWAY_KEY = 'sk-...'");
  process.exit(2);
}
if (!/^[\x21-\x7E]+$/.test(key)) {
  console.error('NUAA_GATEWAY_KEY 不是有效的 Key：它含有非 ASCII 字符或空白，可能仍是示例占位符“sk-你的Key”。');
  process.exit(2);
}

const redact = (text) => String(text).split(key).join('<NUAA_GATEWAY_KEY>').replace(/\s+/g, ' ').trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

async function request(body) {
  const response = await fetch(baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify(body),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* 非 JSON 响应保留原文 */ }
  return { status: response.status, ok: response.ok, json, text };
}

function errorSummary(result) {
  const payload = result.json ?? {};
  const error = payload.error ?? payload.message ?? payload;
  const text = typeof error === 'string'
    ? error
    : error && typeof error === 'object' && 'message' in error
      ? error.message
      : JSON.stringify(error);
  return redact(text ?? result.text).slice(0, 240);
}

const conditions = [
  { name: 'baseline', extra: {} },
  { name: 'thinking.disabled', extra: { thinking: { type: 'disabled' } } },
  { name: 'thinking.enabled', extra: { thinking: { type: 'enabled' } } },
  ...effortList.map((effort) => ({
    name: `DSH ${effort}`,
    extra: { thinking: { type: 'enabled' }, reasoning_effort: effort },
  })),
  { name: 'invalid effort', extra: { thinking: { type: 'enabled' }, reasoning_effort: 'bogus' }, once: true },
];

const common = {
  model,
  messages: [{ role: 'user', content: prompt }],
  max_completion_tokens: maxTokens,
  temperature: 0,
  stream: false,
};

console.log(`model=${model} trials=${trials} max_completion_tokens=${maxTokens} temperature=0`);
console.log(`prompt=${prompt}`);

for (const condition of conditions) {
  const count = condition.once ? 1 : trials;
  const reasoningCounts = [];
  const completionCounts = [];
  let okCount = 0;

  for (let trial = 1; trial <= count; trial += 1) {
    await sleep(500);
    let result;
    try {
      result = await request({ ...common, ...condition.extra });
    } catch (error) {
      console.log(`[${condition.name}] #${trial} 请求失败：${redact(error?.message ?? error)}`);
      continue;
    }
    if (!result.ok) {
      console.log(`[${condition.name}] #${trial} HTTP ${result.status}：${errorSummary(result)}`);
      continue;
    }
    okCount += 1;
    const choice = result.json?.choices?.[0] ?? {};
    const message = choice.message ?? {};
    const content = typeof message.content === 'string' ? message.content : '';
    const usage = result.json?.usage ?? {};
    const reasoningTokens = Number(usage.completion_tokens_details?.reasoning_tokens ?? usage.reasoning_tokens ?? 0) || 0;
    const completionTokens = Number(usage.completion_tokens ?? 0) || 0;
    reasoningCounts.push(reasoningTokens);
    completionCounts.push(completionTokens);
    console.log(`[${condition.name}] #${trial} HTTP 200 finish=${choice.finish_reason ?? 'n/a'} reasoning_tokens=${reasoningTokens} completion_tokens=${completionTokens} content=${JSON.stringify(content.slice(0, 40))}`);
  }

  if (okCount > 0) {
    const min = Math.min(...reasoningCounts);
    const max = Math.max(...reasoningCounts);
    const avg = reasoningCounts.reduce((sum, value) => sum + value, 0) / reasoningCounts.length;
    console.log(`  -> ${condition.name}: ok=${okCount}/${count} reasoning_tokens avg=${avg.toFixed(1)} min=${min} max=${max}`);
  } else {
    console.log(`  -> ${condition.name}: 没有成功的请求`);
  }
}

console.log('\n判读提示：如果 low/medium/high 的 reasoning_tokens 稳定递增，且 thinking.disabled 明显低于 thinking.enabled，');
console.log('较能说明档位生效；如果大家差不多或互相交叉，单凭这些样本不能证明档位有效（可能是随机或路由影响）。');
