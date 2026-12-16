#!/usr/bin/env node
// 探测 NUAA 网关是否暴露可用于“模型指纹”的 API 证据：
// 响应里的 model / system_fingerprint / id、响应头、usage 细项、logprobs 是否可用，
// 以及是否存在单模型详情接口。不判断“真实上游是谁”，只展示 API 能看到的字段。
//
// 用法（PowerShell）：
//   $env:NUAA_GATEWAY_KEY = 'sk-...'
//   node scripts/nuaa-fingerprint-probe.mjs
//
// 可选环境变量：
//   NUAA_PROBE_MODEL=deepseek-v4.1-flash
//   NUAA_PROBE_BASE_URL=https://token.nuaa.edu.cn/v1
//   NUAA_PROBE_TIMEOUT_MS=60000
//
// 不打印 API Key。

const baseUrl = (process.env.NUAA_PROBE_BASE_URL ?? 'https://token.nuaa.edu.cn/v1').replace(/\/+$/, '');
const key = (process.env.NUAA_GATEWAY_KEY ?? '').trim();
const model = process.env.NUAA_PROBE_MODEL ?? 'deepseek-v4.1-flash';
const timeoutMs = Number(process.env.NUAA_PROBE_TIMEOUT_MS ?? 60000);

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

async function request(method, path, body) {
  const response = await fetch(baseUrl + path, {
    method,
    headers: {
      Authorization: `Bearer ${key}`,
      ...(body === undefined ? {} : { 'Content-Type': 'application/json' }),
    },
    ...(body === undefined ? {} : { body: JSON.stringify(body) }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* 非 JSON 时保留原文 */ }
  const headers = [...response.headers].filter(([name]) => !/^(set-cookie|authorization)$/i.test(name));
  return { status: response.status, ok: response.ok, headers, json, text };
}

function errorSummary(result) {
  const payload = result.json ?? {};
  const error = payload.error ?? payload.message ?? payload;
  const text = typeof error === 'string'
    ? error
    : error && typeof error === 'object' && 'message' in error
      ? error.message
      : JSON.stringify(error);
  return redact(text ?? result.text).slice(0, 300);
}

function fields(value) {
  return value && typeof value === 'object' ? Object.keys(value).join(', ') || '(空对象)' : '(无)';
}

function printHeaders(result) {
  for (const [name, value] of result.headers) {
    console.log(`  ${name}: ${redact(value).slice(0, 200)}`);
  }
}

// 1) 目标模型在 /v1/models 里的元数据：看看有没有版本/厂商/路由线索。
const models = await request('GET', '/models');
if (!models.ok) {
  console.log(`[models] HTTP ${models.status}：${errorSummary(models)}`);
} else {
  const list = Array.isArray(models.json?.data) ? models.json.data : [];
  const entry = list.find((item) => item?.id === model);
  if (!entry) {
    console.log(`[models] 列表里找不到 ${model}（共 ${list.length} 个）`);
  } else {
    const info = entry.model_info ?? entry;
    console.log(`[models] ${model} 的 model_info 字段：${fields(info)}`);
    const pick = {
      id: entry.id,
      display_name: info.display_name,
      vendor: info.vendor,
      tags: info.tags,
      route_groups: info.route_groups,
      released_at: info.released_at,
      context_window: info.context_window,
      max_tokens: info.max_tokens,
      input_modalities: info.input_modalities,
      output_modalities: info.output_modalities,
      metadata: info.metadata,
      inbound: info.inbound,
    };
    console.log(JSON.stringify(pick).slice(0, 2000));
  }
}

// 2) 是否存在单模型详情接口（没有也不影响下面的响应字段检查）。
const detail = await request('GET', `/models/${encodeURIComponent(model)}`);
console.log(`\n[detail] GET /models/${model} → HTTP ${detail.status}`);
if (detail.ok) console.log('  顶层字段：' + fields(detail.json));
else console.log('  ' + errorSummary(detail));

// 3) 响应本身有哪些可用于指纹的字段；先尝试带 logprobs 的请求。
const baseBody = {
  model,
  messages: [{ role: 'user', content: '只回复 ok' }],
  max_completion_tokens: 16,
  temperature: 0,
  stream: false,
};
console.log('\n[chat] 请求带 logprobs: true, top_logprobs: 3');
let chat = await request('POST', '/chat/completions', { ...baseBody, logprobs: true, top_logprobs: 3 });
if (!chat.ok) {
  console.log(`  HTTP ${chat.status}：${errorSummary(chat)}`);
  console.log('[chat] 去掉 logprobs 再试一次，先看基本响应字段');
  chat = await request('POST', '/chat/completions', baseBody);
}
if (!chat.ok) {
  console.log(`[chat] HTTP ${chat.status}：${errorSummary(chat)}`);
  process.exit(1);
}

const json = chat.json ?? {};
console.log('响应顶层字段：' + fields(json));
for (const field of ['id', 'object', 'created', 'model', 'system_fingerprint', 'service_tier']) {
  if (field in json) console.log(`  ${field}: ${JSON.stringify(json[field])}`);
  else console.log(`  ${field}: （不存在）`);
}
if (json.model !== undefined) console.log(`  model 是否等于请求的 ${model}：${json.model === model}`);
console.log('响应头：');
printHeaders(chat);
console.log('usage：' + JSON.stringify(json.usage ?? null));
const choice = json.choices?.[0] ?? {};
console.log('choice 字段：' + fields(choice));
console.log('message 字段：' + fields(choice.message));
if (choice.logprobs == null) {
  console.log('logprobs：响应里没有（接口可能忽略了该参数或不支持）');
} else if (Array.isArray(choice.logprobs.content)) {
  console.log(`logprobs.content：${choice.logprobs.content.length} 个 token`);
  for (const token of choice.logprobs.content.slice(0, 3)) {
    console.log('  ' + JSON.stringify({
      token: token.token,
      logprob: token.logprob,
      top_logprobs: Array.isArray(token.top_logprobs) ? token.top_logprobs.slice(0, 5) : undefined,
    }));
  }
} else {
  console.log('logprobs：' + JSON.stringify(choice.logprobs).slice(0, 500));
}
