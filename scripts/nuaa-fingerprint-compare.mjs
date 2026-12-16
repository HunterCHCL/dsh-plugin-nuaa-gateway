#!/usr/bin/env node
// 固定探针 + logprobs 的别名对照：
// 看同一网关上的几个模型别名是否指向同一响应 model、同一答案、同一 token 概率。
// 这仍是“证据”，不是模型权重的密码学证明；需要参考来源才能真正判断身份。
//
// 用法（PowerShell）：
//   $env:NUAA_GATEWAY_KEY = 'sk-...'
//   node scripts/nuaa-fingerprint-compare.mjs
//
// 可选环境变量：
//   NUAA_PROBE_MODELS=deepseek-v4.1-flash,deepseek/deepseek-v4.1-flash,deepseek-flash
//   NUAA_PROBE_REPEATS=2          # 每个别名×题目的重复次数
//   NUAA_PROBE_MAX_TOKENS=64
//   NUAA_PROBE_TOP_LOGPROBS=5
//   NUAA_PROBE_THINKING=disabled   # disabled | enabled | none（不传 thinking 字段）
//   NUAA_PROBE_BASE_URL=https://token.nuaa.edu.cn/v1
//   NUAA_PROBE_TIMEOUT_MS=60000
//
// 所有请求：temperature:0、logprobs:true，thinking 由 NUAA_PROBE_THINKING 决定。

import { createHash } from 'node:crypto';

const baseUrl = (process.env.NUAA_PROBE_BASE_URL ?? 'https://token.nuaa.edu.cn/v1').replace(/\/+$/, '');
const key = (process.env.NUAA_GATEWAY_KEY ?? '').trim();
const timeoutMs = Number(process.env.NUAA_PROBE_TIMEOUT_MS ?? 60000);
const maxTokens = Number(process.env.NUAA_PROBE_MAX_TOKENS ?? 64);
const repeats = Math.max(1, Math.trunc(Number(process.env.NUAA_PROBE_REPEATS ?? 2)) || 1);
const topLogprobs = Math.max(1, Math.trunc(Number(process.env.NUAA_PROBE_TOP_LOGPROBS ?? 5)) || 1);
const thinkingMode = process.env.NUAA_PROBE_THINKING ?? 'disabled';
const models = (process.env.NUAA_PROBE_MODELS ?? 'deepseek-v4.1-flash,deepseek/deepseek-v4.1-flash,deepseek-flash')
  .split(',').map((value) => value.trim()).filter(Boolean);

if (!key) {
  console.error('缺少环境变量 NUAA_GATEWAY_KEY。');
  console.error("  $env:NUAA_GATEWAY_KEY = 'sk-...'");
  process.exit(2);
}
if (!/^[\x21-\x7E]+$/.test(key)) {
  console.error('NUAA_GATEWAY_KEY 不是有效的 Key（可能仍是示例占位符）。');
  process.exit(2);
}

const redact = (text) => String(text).split(key).join('<NUAA_GATEWAY_KEY>').replace(/\s+/g, ' ').trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

const probes = [
  { name: 'ok', prompt: '只回复 ok' },
  { name: 'math', prompt: '17 × 23 等于多少？只回复最终数字。' },
  { name: 'copy', prompt: '请原样输出：NUAA-2026-fingerprint' },
];

async function request(model, prompt) {
  const response = await fetch(baseUrl + '/chat/completions', {
    method: 'POST',
    headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({
      model,
      messages: [{ role: 'user', content: prompt }],
      max_completion_tokens: maxTokens,
      temperature: 0,
      stream: false,
      logprobs: true,
      top_logprobs: topLogprobs,
      ...(thinkingMode === 'none' ? {} : { thinking: { type: thinkingMode } }),
    }),
    signal: AbortSignal.timeout(timeoutMs),
  });
  const text = await response.text();
  let json;
  try { json = JSON.parse(text); } catch { /* 非 JSON 响应保留原文 */ }
  return { status: response.status, ok: response.ok, json, text };
}

async function listModels() {
  const response = await fetch(baseUrl + '/models', {
    headers: { Authorization: `Bearer ${key}` },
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

function compactLogprobs(choice) {
  const tokens = choice.logprobs?.content ?? [];
  return tokens.slice(0, 4).map((token) => ({
    token: token.token,
    logprob: typeof token.logprob === 'number' ? Number(token.logprob.toFixed(6)) : null,
    top: (token.top_logprobs ?? []).slice(0, 3).map((alt) => ({
      token: alt.token,
      logprob: typeof alt.logprob === 'number' ? Number(alt.logprob.toFixed(4)) : null,
    })),
  }));
}

function shortHash(value) {
  return createHash('sha256').update(JSON.stringify(value)).digest('hex').slice(0, 12);
}

console.log(`models=${models.join(' | ')} repeats=${repeats} max_completion_tokens=${maxTokens} top_logprobs=${topLogprobs}`);
console.log(`固定参数：temperature=0, thinking=${thinkingMode === 'none' ? '(不传)' : thinkingMode}, logprobs=true`);

const listing = await listModels();
const modelInfo = new Map();
if (listing.ok) {
  for (const entry of listing.json?.data ?? []) modelInfo.set(entry.id, entry.model_info ?? entry);
} else {
  console.log(`[models] HTTP ${listing.status}：${errorSummary(listing)}`);
}
for (const model of models) {
  const info = modelInfo.get(model);
  if (!info) {
    console.log(`[models] ${model}: 不在 /v1/models 列表中`);
    continue;
  }
  console.log(`[models] ${model}: display_name=${JSON.stringify(info.display_name)} vendor=${JSON.stringify(info.vendor)} tags=${JSON.stringify(info.tags)} route_groups=${JSON.stringify(info.route_groups)} released_at=${JSON.stringify(info.released_at)} context_window=${info.context_window ?? 'n/a'} max_tokens=${info.max_tokens ?? 'n/a'}`);
}

for (const model of models) {
  console.log(`\n================ ${model} ================`);
  const modelFields = new Set();

  for (const probe of probes) {
    for (let repeat = 1; repeat <= repeats; repeat += 1) {
      await sleep(500);
      let result;
      try {
        result = await request(model, probe.prompt);
      } catch (error) {
        console.log(`[${probe.name} #${repeat}] 请求失败：${redact(error?.message ?? error)}`);
        continue;
      }
      if (!result.ok) {
        console.log(`[${probe.name} #${repeat}] HTTP ${result.status}：${errorSummary(result)}`);
        continue;
      }
      const json = result.json ?? {};
      if (json.model !== undefined) modelFields.add(json.model);
      const choice = json.choices?.[0] ?? {};
      const message = choice.message ?? {};
      const content = typeof message.content === 'string' ? message.content : '';
      const usage = json.usage ?? {};
      const lps = compactLogprobs(choice);
      const signature = shortHash({ content, lps, finish: choice.finish_reason ?? null });
      console.log(`[${probe.name} #${repeat}] HTTP 200 response_model=${JSON.stringify(json.model)} finish=${choice.finish_reason ?? 'n/a'} content=${JSON.stringify(content.slice(0, 80))} prompt_tokens=${usage.prompt_tokens ?? 'n/a'} completion_tokens=${usage.completion_tokens ?? 'n/a'} reasoning_tokens=${usage.completion_tokens_details?.reasoning_tokens ?? usage.reasoning_tokens ?? 'n/a'} sig=${signature}`);
      console.log('  logprobs=' + JSON.stringify(lps));
    }
  }

  console.log(`response.model 集合：${modelFields.size > 0 ? [...modelFields].map((item) => JSON.stringify(item)).join(', ') : '（无）'}`);
}

console.log('\n判读：');
console.log('- 如果不同别名返回的 response.model、答案、logprobs 完全一致（sig 相同），支持它们命中同一上游；');
console.log('- 如果 response.model 不同或 sig 显著不同，说明至少路由/模型/后端配置不同，需要进一步排查；');
console.log('- 这些只是行为证据，不是权重身份证明；同一模型的不同后端也可能产生不同 logprobs。');
