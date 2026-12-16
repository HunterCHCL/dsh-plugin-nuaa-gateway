#!/usr/bin/env node
// 最简 NUAA 网关 API 能力探测脚本（零依赖，Node 20+）。
//
// 用法（PowerShell）：
//   $env:NUAA_GATEWAY_KEY = 'sk-...'   # 只放在当前终端，不要写进文件
//   node scripts/nuaa-api-probe.mjs
//
// 可选环境变量：
//   NUAA_PROBE_MODEL=deepseek-v4.1-flash
//   NUAA_PROBE_EFFORTS=low,medium,high
//   NUAA_PROBE_BASE_URL=https://token.nuaa.edu.cn/v1
//   NUAA_PROBE_TIMEOUT_MS=60000
//
// HTTP 200 只代表接口接受请求，不代表参数真的影响模型输出（可能被忽略）。
// 不打印 API Key，也不接受把 Key 写在命令行参数里。

const baseUrl = (process.env.NUAA_PROBE_BASE_URL ?? 'https://token.nuaa.edu.cn/v1').replace(/\/+$/, '');
const key = (process.env.NUAA_GATEWAY_KEY ?? '').trim();
const model = process.env.NUAA_PROBE_MODEL ?? 'deepseek-v4.1-flash';
const timeoutMs = Number(process.env.NUAA_PROBE_TIMEOUT_MS ?? 60000);
const effortList = (process.env.NUAA_PROBE_EFFORTS ?? 'low,medium,high')
  .split(',').map((value) => value.trim()).filter(Boolean);

if (!key) {
  console.error('缺少环境变量 NUAA_GATEWAY_KEY。请在当前终端临时设置后再运行（不要把 Key 写进脚本或对话）：');
  console.error("  $env:NUAA_GATEWAY_KEY = 'sk-...'");
  process.exit(2);
}
// HTTP 头只能放 ASCII；最常见的误用是把示例占位符“sk-你的Key”原样设进去。
if (!/^[\x21-\x7E]+$/.test(key)) {
  console.error('NUAA_GATEWAY_KEY 不是有效的 Key：它含有非 ASCII 字符或空白，可能仍是示例占位符“sk-你的Key”。');
  console.error('请换成你从 https://agent.nuaa.edu.cn/resource/mymodel 复制的真实 Key。');
  process.exit(2);
}

const redact = (text) => String(text).split(key).join('<NUAA_GATEWAY_KEY>').replace(/\s+/g, ' ').trim();
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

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
  try { json = JSON.parse(text); } catch { /* 不是 JSON 时保留原文，供错误摘要使用 */ }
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
  return redact(text ?? result.text).slice(0, 300);
}

async function main() {
  // 1) 模型目录：看看 API 自己能返回哪些字段。
  console.log(`[models] GET ${baseUrl}/models`);
  let modelsResult;
  try {
    modelsResult = await request('GET', '/models');
  } catch (error) {
    console.error('[models] 请求失败：' + redact(error?.message ?? error));
  }
  if (modelsResult?.ok) {
    const models = Array.isArray(modelsResult.json?.data) ? modelsResult.json.data : [];
    console.log(`[models] HTTP ${modelsResult.status}，共 ${models.length} 个模型`);
    const fieldNames = new Set();
    for (const entry of models) {
      const info = entry?.model_info ?? entry ?? {};
      for (const field of Object.keys(info)) fieldNames.add(field);
      const first = (...keys) => keys.map((name) => info[name]).find((value) => value !== undefined && value !== null);
      const input = info.input_modalities ?? info.inputModalities ?? info.input;
      console.log(`  - ${entry?.id ?? '?'}  context_window=${first('context_window', 'contextWindow', 'context_length') ?? 'n/a'}  max_tokens=${first('max_tokens', 'maxTokens', 'max_output_tokens') ?? 'n/a'}  input=${Array.isArray(input) ? input.join('/') : (input ?? 'n/a')}`);
    }
    console.log('  模型条目可获取字段：' + [...fieldNames].join(', '));
  } else if (modelsResult) {
    console.log(`[models] HTTP ${modelsResult.status}：${errorSummary(modelsResult)}`);
  }

  // 2) 请求级参数探测：统一发一条极短消息，max_completion_tokens 保持很小。
  const common = {
    model,
    messages: [{ role: 'user', content: '只回复 ok' }],
    max_completion_tokens: 32,
    stream: false,
  };
  const probes = [
    { label: 'baseline（不带思考参数）', extra: {} },
    { label: 'thinking.type=enabled（单独）', extra: { thinking: { type: 'enabled' } } },
    ...effortList.map((effort) => ({
      label: `reasoning_effort=${effort}（单独）`,
      extra: { reasoning_effort: effort },
      effort,
    })),
    { label: 'thinking.type=disabled（单独）', extra: { thinking: { type: 'disabled' } } },
    { label: 'temperature=0.2', extra: { temperature: 0.2 } },
    { label: 'top_p=0.9', extra: { top_p: 0.9 } },
  ];

  const acceptedEfforts = [];
  for (const probe of probes) {
    await sleep(300);
    let result;
    try {
      result = await request('POST', '/chat/completions', { ...common, ...probe.extra });
    } catch (error) {
      console.log(`[chat] ${probe.label.padEnd(36)} 请求失败：${redact(error?.message ?? error)}`);
      continue;
    }
    if (!result.ok) {
      console.log(`[chat] ${probe.label.padEnd(36)} HTTP ${result.status}：${errorSummary(result)}`);
      continue;
    }
    const choice = result.json?.choices?.[0] ?? {};
    const message = choice.message ?? {};
    const reasoning = message.reasoning_content ?? message.reasoning ?? '';
    const content = typeof message.content === 'string' ? message.content : '';
    const usage = result.json?.usage ?? {};
    const reasoningTokens = usage.completion_tokens_details?.reasoning_tokens ?? usage.reasoning_tokens ?? 'n/a';
    console.log(`[chat] ${probe.label.padEnd(36)} HTTP 200 finish=${choice.finish_reason ?? 'n/a'} content=${content.length} reasoning=${String(reasoning).length} out_tokens=${usage.completion_tokens ?? 'n/a'} reasoning_tokens=${reasoningTokens}`);
    if (probe.effort) acceptedEfforts.push(probe.effort);
  }

  // 3) DSH 配好 reasoningEfforts 后实际发送的形状：thinking enabled + reasoning_effort 同时带。
  for (const effort of acceptedEfforts) {
    await sleep(300);
    let result;
    try {
      result = await request('POST', '/chat/completions', {
        ...common,
        thinking: { type: 'enabled' },
        reasoning_effort: effort,
      });
    } catch (error) {
      console.log(`[chat] DSH shape ${effort} 请求失败：${redact(error?.message ?? error)}`);
      continue;
    }
    console.log(`[chat] DSH shape ${effort} ${result.ok ? 'HTTP 200（接受）' : `HTTP ${result.status}：${errorSummary(result)}`}`);
  }

  console.log('\n说明：HTTP 200 只说明接口接受该请求，不代表参数真的改变了模型行为；被忽略的字段也可能返回 200。');
}

await main();
