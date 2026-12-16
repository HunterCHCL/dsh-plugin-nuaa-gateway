// Local usage metering, quota pairing, per-period price inference, and plugin wiring.
import http from 'node:http';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import * as plugin from '../../index.js';
import { createHostFixture } from '../fixtures/host.mjs';

const t = plugin.__testing;
const require = createRequire(import.meta.url);
const clientUsage = require('../../src/client/model-usage.cjs');

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 3000, label = 'condition') {
  const started = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for ' + label);
    await wait(15);
  }
}

function approx(actual, expected, tolerance, label) {
  if (typeof actual !== 'number' || !Number.isFinite(actual)) {
    throw new Error(label + ': expected a finite number, got ' + JSON.stringify(actual));
  }
  if (Math.abs(actual - expected) > tolerance) {
    throw new Error(label + ': expected ' + expected + ' ± ' + tolerance + ', got ' + actual);
  }
}

function usageRow(input, cacheRead, cacheWrite, output, prices) {
  return {
    input, cacheRead, cacheWrite, output,
    cost: (input * prices.input + cacheRead * prices.cacheRead
      + cacheWrite * prices.cacheWrite + output * prices.output) / 1000000,
  };
}

export async function run({ check, equal, assert, deepEqual }) {
  await check('Client 用量图表 helper：有效价、格式化、状态文案与柱高归一化', () => {
    approx(clientUsage.effectiveUnitPrice({ input: 1000000, output: 1000000, cost: 5 }), 2.5, 1e-12, 'blended price');
    equal(clientUsage.effectiveUnitPrice({ input: 0, output: 0, cost: 1 }), null);
    equal(clientUsage.formatUnitPrice(0.0199999999), '0.02');
    equal(clientUsage.formatUnitPrice(2), '2');
    equal(clientUsage.formatTokenCount(1234567), '1,234,567');
    equal(clientUsage.formatMoney(0.000011), '¥0.000011');
    equal(clientUsage.factorText(2, 1), '×2');
    equal(clientUsage.factorText(8, null), '');
    equal(clientUsage.inferenceStatusLabel({ status: 'underdetermined', needed: 2 }), '样本不足（还差 2 个独立方向）');
    equal(clientUsage.inferenceStatusLabel({ status: 'inconsistent' }), '残差偏大');
    equal(clientUsage.inferenceStatusLabel({ status: 'ok' }), '');
    const chart = clientUsage.buildChartBars([
      { at: '2026-12-15T02:00:00Z', input: 1000000, output: 0, cost: 2, factor: 2 },
      { at: '2026-12-15T02:01:00Z', input: 1000000, output: 0, cost: 1, factor: 1 },
    ], { width: 200, height: 100, gap: 4 });
    equal(chart.bars.length, 2);
    approx(chart.maxPrice, 2, 1e-9, 'max effective price');
    approx(chart.bars[0].height, 100, 1e-9, 'tallest bar');
    approx(chart.bars[1].height, 50, 1e-9, 'half bar');
    approx(chart.bars[1].y, 50, 1e-9, 'bar y');
    equal(chart.bars[0].factor, 2);
  });

  await check('时区与时段判定：Asia/Shanghai 日期、高峰/平时/全天与跨 UTC 日界', () => {
    const peak = t.periodForModel('deepseek-v4.1-flash', Date.parse('2026-12-14T02:00:00Z'));
    equal(peak.date, '2026-12-14');
    equal(peak.slotKey, 'peak:2');
    equal(peak.slotLabel, '高峰 ×2');
    equal(peak.factor, 2);
    const noon = t.periodForModel('deepseek-v4.1-flash', Date.parse('2026-12-14T04:30:00Z'));
    equal(noon.slotKey, 'base');
    equal(noon.slotLabel, '平时');
    const saturday = t.periodForModel('deepseek-v4.1-flash', Date.parse('2026-12-19T02:00:00Z'));
    equal(saturday.slotKey, 'base');
    equal(saturday.slotLabel, '平时');
    const nextDay = t.periodForModel('deepseek-v4.1-flash', Date.parse('2026-12-14T16:30:00Z'));
    equal(nextDay.date, '2026-12-15');
    equal(nextDay.hour, 0);
    equal(nextDay.minute, 30);
    const allDay = t.periodForModel('glm-5.3', Date.parse('2026-12-14T02:00:00Z'));
    equal(allDay.slotKey, 'base');
    equal(allDay.slotLabel, '全天');
    equal(t.zonedTimeParts(Date.parse('2026-12-14T16:30:00Z')).date, '2026-12-15');
  });

  await check('非负最小二乘反推 4 类单价；未观测到的缓存写入列为 null', () => {
    const prices = { input: 1, cacheRead: 0.02, cacheWrite: 0.02, output: 4 };
    const rows = [
      usageRow(1000000, 0, 0, 0, prices),
      usageRow(0, 1000000, 0, 0, prices),
      usageRow(0, 0, 1000000, 0, prices),
      usageRow(0, 0, 0, 1000000, prices),
      usageRow(250000, 500000, 100000, 120000, prices),
    ];
    const solved = t.solveComponentPrices(rows);
    equal(solved.status, 'ok');
    equal(solved.samples, 5);
    equal(solved.activeColumns.join(','), 'input,cacheRead,cacheWrite,output');
    equal(solved.rank, 4);
    approx(solved.prices.input, 1, 1e-6, 'input price');
    approx(solved.prices.cacheRead, 0.02, 1e-6, 'cacheRead price');
    approx(solved.prices.cacheWrite, 0.02, 1e-6, 'cacheWrite price');
    approx(solved.prices.output, 4, 1e-6, 'output price');
    assert(solved.maxResidualCny <= t.PRICE_FIT_TOLERANCE_CNY, '精确样本残差应很小');

    const noWrite = t.solveComponentPrices(rows.filter((row) => row.cacheWrite === 0));
    equal(noWrite.status, 'ok');
    equal(noWrite.prices.cacheWrite, null, '没有缓存写入 token 时不应伪造其单价');
    equal(noWrite.activeColumns.join(','), 'input,cacheRead,output');
    approx(noWrite.prices.output, 4, 1e-6, 'output without cacheWrite');
  });

  await check('样本比例共线时返回 underdetermined，不给出伪唯一价格', () => {
    const sameRatio = [
      { input: 1000000, cacheRead: 1000000, cacheWrite: 0, output: 1000000, cost: 3 },
      { input: 2000000, cacheRead: 2000000, cacheWrite: 0, output: 2000000, cost: 6 },
      { input: 500000, cacheRead: 500000, cacheWrite: 0, output: 500000, cost: 1.5 },
    ];
    const solved = t.solveComponentPrices(sameRatio);
    equal(solved.status, 'underdetermined');
    equal(solved.rank, 1);
    equal(solved.needed, 2);
    equal(solved.prices.input, null);
    equal(solved.prices.output, null);
    const single = t.solveComponentPrices([
      { input: 0, cacheRead: 0, cacheWrite: 0, output: 500000, cost: 2 },
      { input: 0, cacheRead: 0, cacheWrite: 0, output: 1000000, cost: 4 },
    ]);
    equal(single.status, 'ok', '单列有正用量即可定出该列');
    approx(single.prices.output, 4, 1e-9, 'weighted single column');
    equal(single.prices.input, null);
  });

  await check('观测不一致/有噪声时保留价格但标记 inconsistent 与非零残差', () => {
    const prices = { input: 1, cacheRead: 0.02, cacheWrite: 0, output: 4 };
    const rows = [
      { ...usageRow(1000000, 0, 0, 0, prices), cost: 1 },
      { ...usageRow(0, 1000000, 0, 0, prices), cost: 0.02 },
      { ...usageRow(0, 0, 0, 1000000, prices), cost: 4 },
      { ...usageRow(500000, 500000, 0, 500000, prices), cost: 0.5 + 0.01 + 2 + 0.01 },
    ];
    const solved = t.solveComponentPrices(rows);
    assert(solved.status === 'inconsistent' || solved.status === 'boundary', '应标记不一致/边界');
    assert(solved.warnings.includes('inconsistent'), '应有 inconsistent 警告');
    assert(solved.maxResidualCny > t.PRICE_FIT_TOLERANCE_CNY, '应报告非零残差');
    assert(solved.prices.input !== null && solved.prices.output !== null, '仍应给出拟合价格');
  });

  await check('按日期 + 高峰时段分桶求解，跨时段批次的观测被排除', () => {
    const base = { input: 1, cacheRead: 0.02, cacheWrite: 0, output: 4 };
    const peakPrices = { input: 2, cacheRead: 0.04, cacheWrite: 0, output: 8 };
    function triplet(at, prices, startIndex = 0) {
      return [
        { at: at + startIndex, ...usageRow(1000000, 0, 0, 0, prices) },
        { at: at + startIndex + 1, ...usageRow(0, 1000000, 0, 0, prices) },
        { at: at + startIndex + 2, ...usageRow(0, 0, 0, 1000000, prices) },
      ];
    }
    const peakAt = Date.parse('2026-12-14T02:00:00Z');
    const baseAt = Date.parse('2026-12-14T05:00:00Z');
    const observations = [
      ...triplet(peakAt, peakPrices),
      ...triplet(baseAt, base),
      {
        at: baseAt + 10000, mixedPeriods: true,
        ...usageRow(1000000, 0, 0, 0, base),
      },
    ];
    const result = t.inferPriceBuckets('deepseek-v4.1-flash', observations);
    equal(result.buckets.length, 2);
    equal(result.skippedMixedPeriods, 1);
    const peak = result.buckets.find((bucket) => bucket.slotKey === 'peak:2');
    const off = result.buckets.find((bucket) => bucket.slotKey === 'base');
    assert(peak !== undefined && off !== undefined, '应有两个时段桶');
    equal(peak.status, 'ok');
    equal(off.status, 'ok');
    approx(peak.prices.input, 2, 1e-6, 'peak input');
    approx(peak.prices.output, 8, 1e-6, 'peak output');
    approx(peak.prices.cacheRead, 0.04, 1e-6, 'peak cacheRead');
    approx(off.prices.input, 1, 1e-6, 'base input');
    approx(off.prices.output, 4, 1e-6, 'base output');
    approx(off.prices.cacheRead, 0.02, 1e-6, 'base cacheRead');
    equal(peak.samples, 3);
    equal(off.samples, 3);
  });

  await check('meter：额度基线 + 单模型请求配对成观测，并进入报告', async () => {
    let spent = 1;
    const resetAt = '2026-12-16 00:00:00+08';
    let calls = 0;
    const meter = t.createUsageMeter({
      readQuota: async () => {
        calls += 1;
        return { ok: true, account: { budget_spent: spent, budget_reset_at: resetAt } };
      },
      quotaDelayMs: 1,
      quotaRetryMs: 2,
      baselineFreshMs: 0,
    });
    try {
      meter.noteRequestStart(Date.now());
      await waitFor(() => meter.report().monitor.baseline !== null, 1000, 'baseline');
      spent = 1.000362;
      const recorded = meter.recordUsage({
        model: 'deepseek-v4.1-flash',
        usage: { inputTokens: 66, cacheReadTokens: 0, outputTokens: 74 },
      });
      equal(recorded, true);
      const report = await waitFor(() => {
        const current = meter.report();
        return current.items.length > 0 ? current : null;
      }, 1000, 'observation');
      equal(report.items.length, 1);
      const item = report.items[0];
      equal(item.id, 'deepseek-v4.1-flash');
      equal(item.requests, 1);
      equal(item.observations.length, 1);
      equal(item.observations[0].input, 66);
      equal(item.observations[0].output, 74);
      approx(item.totals.cost, 0.000362, 1e-9, 'cost delta');
      approx(item.totals.tokens, 140, 0, 'tokens total');
      equal(item.buckets.length, 1);
      equal(item.buckets[0].status, 'underdetermined');
      assert(calls >= 2, '应先读基线、请求后再读额度');
      equal(meter.recordUsage({ model: '', usage: { inputTokens: 1 } }), false);
      equal(meter.recordUsage({ model: 'glm-5.3', usage: { inputTokens: 0, outputTokens: 0 } }), false);
    } finally {
      meter.dispose();
    }
  });

  await check('meter：同一批次混合模型不归属到任何单一模型', async () => {
    let spent = 2;
    const meter = t.createUsageMeter({
      readQuota: async () => ({ ok: true, account: { budget_spent: spent, budget_reset_at: 'period-a' } }),
      quotaDelayMs: 1,
      quotaRetryMs: 2,
      baselineFreshMs: 0,
    });
    try {
      meter.noteRequestStart(Date.now());
      await waitFor(() => meter.report().monitor.baseline !== null, 1000, 'baseline');
      spent = 2.05;
      meter.recordUsage({ model: 'deepseek-v4.1-flash', usage: { inputTokens: 1000, outputTokens: 10 } });
      meter.recordUsage({ model: 'glm-5.3', usage: { inputTokens: 2000, outputTokens: 20 } });
      const report = await waitFor(() => {
        const current = meter.report();
        return current.monitor.pending === null && current.monitor.dropped.mixedModels > 0 ? current : null;
      }, 1000, 'mixed batch drop');
      equal(report.items.length, 0);
      equal(report.monitor.dropped.mixedModels, 1);
      approx(report.monitor.baseline.spent, 2.05, 1e-9, 'baseline advanced');
    } finally {
      meter.dispose();
    }
  });

  await check('meter：/v1/me 周期重置或 spent 回退时丢弃待配对批次', async () => {
    let spent = 2;
    let resetAt = 'period-a';
    const meter = t.createUsageMeter({
      readQuota: async () => ({ ok: true, account: { budget_spent: spent, budget_reset_at: resetAt } }),
      quotaDelayMs: 1,
      quotaRetryMs: 2,
      baselineFreshMs: 0,
    });
    try {
      meter.noteRequestStart(Date.now());
      await waitFor(() => meter.report().monitor.baseline !== null, 1000, 'baseline');
      resetAt = 'period-b';
      spent = 0.05;
      meter.recordUsage({ model: 'glm-5.3', usage: { inputTokens: 500, outputTokens: 50 } });
      const report = await waitFor(() => {
        const current = meter.report();
        return current.monitor.dropped.resets > 0 ? current : null;
      }, 1000, 'reset drop');
      equal(report.items.length, 0);
      equal(report.monitor.dropped.resets, 1);
      approx(report.monitor.baseline.spent, 0.05, 1e-9, 'baseline after reset');
    } finally {
      meter.dispose();
    }
  });

  await check('meter：额度增量为 0 时按上限重试后丢弃，不写入零价观测', async () => {
    let spent = 3;
    let calls = 0;
    const meter = t.createUsageMeter({
      readQuota: async () => {
        calls += 1;
        return { ok: true, account: { budget_spent: spent, budget_reset_at: 'period-x' } };
      },
      quotaDelayMs: 1,
      quotaRetryMs: 1,
      quotaRetries: 1,
      baselineFreshMs: 0,
    });
    try {
      meter.noteRequestStart(Date.now());
      await waitFor(() => meter.report().monitor.baseline !== null, 1000, 'baseline');
      const baselineCalls = calls;
      meter.recordUsage({ model: 'mimo-v2.6-flash', usage: { inputTokens: 1000, outputTokens: 100 } });
      const report = await waitFor(() => {
        const current = meter.report();
        return current.monitor.dropped.unpriced > 0 ? current : null;
      }, 1000, 'zero delta drop');
      equal(report.items.length, 0);
      equal(report.monitor.dropped.unpriced, 1);
      assert(report.monitor.pending === null, '丢弃后不应残留待配对批次');
      assert(calls - baselineCalls >= 2, '应包含初次读取与至少一次重试');
    } finally {
      meter.dispose();
    }
  });

  await check('monitorUsageStream 透传 chunks，在 finish/结束时只记录一次最后 usage', async () => {
    const calls = { starts: 0, records: [] };
    const stub = {
      noteRequestStart() { calls.starts += 1; },
      recordUsage(record) { calls.records.push(record); },
    };
    async function* source() {
      yield { type: 'text-delta', index: 0, text: 'hi' };
      yield { type: 'usage', usage: { inputTokens: 10, outputTokens: 2 } };
      yield { type: 'usage', usage: { inputTokens: 20, outputTokens: 4, cacheReadTokens: 5 } };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
    const chunks = [];
    for await (const chunk of t.monitorUsageStream(stub, { model: 'glm-5.3' }, source())) chunks.push(chunk);
    equal(chunks.length, 4, '所有 chunks 都应透传');
    equal(chunks[0].text, 'hi');
    equal(calls.starts, 1);
    equal(calls.records.length, 1, '多个 usage chunk 只记录最后一个');
    equal(calls.records[0].model, 'glm-5.3');
    equal(calls.records[0].usage.inputTokens, 20);
    equal(calls.records[0].usage.cacheReadTokens, 5);

    calls.records.length = 0;
    const iterable = t.monitorUsageStream(stub, { model: 'glm-5.3' }, source());
    for await (const chunk of iterable) {
      if (chunk.type === 'finish') break;
    }
    equal(calls.records.length, 1, '消费方在 finish 后立即 break 也要记录');
  });

  await check('本地文件存储：可往返保存观测，坏文件不抛错，并可被新 meter 载入', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nuaa-usage-test-'));
    const file = join(directory, 'usage.json');
    try {
      const store = t.createFileUsageStore(file);
      equal(store.load(), null, '缺失文件应返回 null');
      const observation = {
        model: 'glm-5.3', at: Date.parse('2026-12-14T05:00:00Z'), firstAt: Date.parse('2026-12-14T05:00:00Z'),
        requests: 1, input: 1000, cacheRead: 0, cacheWrite: 0, output: 100, cost: 0.0108,
      };
      store.save({ version: t.USAGE_STORE_VERSION, observations: [observation] });
      deepEqual(store.load().observations, [observation]);
      const text = readFileSync(file, 'utf8');
      assert(!text.includes('sk-'), '存储内容不得包含 API Key');

      let spent = 1;
      const first = t.createUsageMeter({
        readQuota: async () => ({ ok: true, account: { budget_spent: spent, budget_reset_at: 'p' } }),
        store,
        quotaDelayMs: 1,
        quotaRetryMs: 2,
        baselineFreshMs: 0,
      });
      first.noteRequestStart(Date.now());
      await waitFor(() => first.report().monitor.baseline !== null, 1000, 'baseline');
      spent = 1.0108;
      first.recordUsage({ model: 'glm-5.3', usage: { inputTokens: 1000, outputTokens: 100 } });
      await waitFor(() => first.report().items.reduce((sum, item) => sum + item.observations.length, 0) >= 2,
        1000, 'persisted observation');
      first.dispose();

      const second = t.createUsageMeter({ readQuota: async () => ({ ok: false, error: 'NO_KEY' }), store });
      const restored = second.report();
      second.dispose();
      equal(restored.items.length, 1);
      assert(restored.items[0].observations.length >= 2, '新 meter 应载入已保存观测');
      writeFileSync(file, '{not json', 'utf8');
      equal(store.load(), null, '损坏文件应忽略');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  await check('插件接入：usage chunk -> 本地 meter -> GET /api/nuaa-gateway/usage', async () => {
    let spent = 5;
    const server = http.createServer((request, response) => {
      if (request.url === '/v1/me') {
        response.writeHead(200, { 'content-type': 'application/json' });
        response.end(JSON.stringify({
          budget_max: 10,
          budget_spent: spent,
          wallet_balance: 0,
          budget_period: 'daily',
          budget_reset_at: '2026-12-16 00:00:00+00',
          billing_currency: 'CNY',
        }));
        return;
      }
      response.writeHead(404, { 'content-type': 'application/json' });
      response.end('{}');
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const address = server.address();
    const baseURL = 'http://127.0.0.1:' + String(address.port) + '/v1';
    const previousKey = process.env.NUAA_GATEWAY_KEY;
    process.env.NUAA_GATEWAY_KEY = 'sk-test-local-usage-only';
    try {
      const fixture = createHostFixture({ config: { apiKeyEnv: 'NUAA_GATEWAY_KEY', baseURL } });
      const route = fixture.routes.get('/api/nuaa-gateway/usage');
      assert(route !== undefined, '应注册 usage 路由');
      async function getReport() {
        const response = await route.fetch(new Request('http://127.0.0.1/api/nuaa-gateway/usage'));
        return response.json();
      }
      // The meter starts its quota baseline on the first NUAA stream start.
      const warmup = fixture.streamHook({
        provider: 'nuaa', model: 'deepseek-v4.1-flash', messages: [],
      }, () => (async function* () {
        yield { type: 'finish', reason: { kind: 'stop' } };
      })());
      for await (const chunk of warmup) void chunk;
      const baselineReport = await waitFor(async () => {
        const report = await getReport();
        return report.monitor.baseline !== null && report.monitor.baseline.spent === 5 ? report : null;
      }, 3000, 'meter baseline');
      equal(baselineReport.ok, true);

      const chunks = [];
      const stream = fixture.streamHook({
        provider: 'nuaa',
        model: 'deepseek-v4.1-flash',
        messages: [],
      }, () => (async function* () {
        yield { type: 'usage', usage: { inputTokens: 66, outputTokens: 74 } };
        yield { type: 'finish', reason: { kind: 'stop' } };
      })());
      for await (const chunk of stream) chunks.push(chunk);
      equal(chunks.length, 2);
      spent = 5.000362;

      const report = await waitFor(async () => {
        const current = await getReport();
        return current.items.length > 0 && current.items[0].observations.length > 0
          && current.monitor.pending === null ? current : null;
      }, 3000, 'paired observation');
      const item = report.items.find((entry) => entry.id === 'deepseek-v4.1-flash');
      assert(item !== undefined, '应记录到请求模型');
      equal(item.requests, 1);
      equal(item.observations[0].input, 66);
      equal(item.observations[0].output, 74);
      approx(item.totals.cost, 0.000362, 1e-9, 'quota delta from /v1/me');
      equal(report.monitor.sampleCount, 1);
      equal(report.currency, 'CNY');
      equal(report.unitTokens, 1000000);
    } finally {
      if (previousKey === undefined) delete process.env.NUAA_GATEWAY_KEY;
      else process.env.NUAA_GATEWAY_KEY = previousKey;
      await new Promise((resolve) => server.close(resolve));
    }
  });
}
