// Per-model peak pricing schedules: validation, storage, routes, inference, and client helpers.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import * as plugin from '../../index.js';
import { createHostFixture } from '../fixtures/host.mjs';

const t = plugin.__testing;
const require = createRequire(import.meta.url);
const clientSchedule = require('../../src/client/model-schedule.cjs');
const clientClock = require('../../src/client/model-clock.cjs');

const FIXED_NOW = Date.parse('2026-12-17T06:00:00.000Z');
const FLASH = 'deepseek-v4.1-flash';

const PEAK_OVERRIDE = {
  factor: 2,
  slots: [
    { days: [1, 2, 3, 4, 5], start: '08:00', end: '10:00' },
    { days: [1, 2, 3, 4, 5], start: '10:00', end: '12:00' },
  ],
};

function wait(ms) {
  return new Promise((resolve) => setTimeout(resolve, ms));
}

async function waitFor(predicate, timeoutMs = 3000, label = 'condition') {
  const started = Date.now();
  for (;;) {
    const value = await predicate();
    if (value) return value;
    if (Date.now() - started > timeoutMs) throw new Error('timed out waiting for ' + label);
    await wait(10);
  }
}

export async function run({ check, equal, assert, deepEqual }) {
  await check('Host 规则校验：星期/时间/倍率/重叠/24:00/空规则与规范化', () => {
    const valid = t.validateScheduleOverride({
      factor: 3,
      slots: [
        { days: [5, 1, 5, 2], start: '9:00', end: '12:00' },
        { days: [1, 2], start: '14:00', end: '24:00' },
      ],
    });
    equal(valid.ok, true);
    equal(valid.value.factor, 3);
    deepEqual(valid.value.slots[0].days, [1, 2, 5], '星期应去重排序');
    equal(valid.value.slots[0].start, '09:00', '时间应规范为 HH:MM');
    equal(valid.value.slots[1].end, '24:00');

    const empty = t.validateScheduleOverride({ factor: 2, slots: [] });
    equal(empty.ok, true, '空时段是合法的无高峰规则');
    equal(empty.value.slots.length, 0);

    equal(t.validateScheduleOverride({ factor: 1, slots: [] }).error, 'INVALID_FACTOR');
    equal(t.validateScheduleOverride({ factor: '2', slots: [] }).error, 'INVALID_FACTOR');
    equal(t.validateScheduleOverride({ factor: 2, slots: 'x' }).error, 'INVALID_SLOTS');
    equal(t.validateScheduleOverride({ factor: 2, slots: [{ days: [], start: '09:00', end: '10:00' }] }).error, 'INVALID_DAYS');
    equal(t.validateScheduleOverride({ factor: 2, slots: [{ days: [8], start: '09:00', end: '10:00' }] }).error, 'INVALID_DAYS');
    equal(t.validateScheduleOverride({ factor: 2, slots: [{ days: [1], start: '24:00', end: '24:00' }] }).error, 'INVALID_TIME');
    equal(t.validateScheduleOverride({ factor: 2, slots: [{ days: [1], start: '09:00', end: '25:00' }] }).error, 'INVALID_TIME');
    equal(t.validateScheduleOverride({ factor: 2, slots: [{ days: [1], start: '10:00', end: '10:00' }] }).error, 'INVALID_RANGE');
    equal(t.validateScheduleOverride({ factor: 2, slots: [{ days: [1], start: '12:00', end: '09:00' }] }).error, 'INVALID_RANGE');
    equal(t.validateScheduleOverride({
      factor: 2,
      slots: [
        { days: [1], start: '09:00', end: '12:00' },
        { days: [1], start: '11:30', end: '13:00' },
      ],
    }).error, 'OVERLAP');
    equal(t.validateScheduleOverride({
      factor: 2,
      slots: [
        { days: [1], start: '09:00', end: '12:00' },
        { days: [1], start: '12:00', end: '14:00' },
      ],
    }).ok, true, '相邻时段应允许');
    const tooMany = { factor: 2, slots: Array.from({ length: t.PRICE_SCHEDULE_MAX_SLOTS + 1 }, () => ({ days: [1], start: '09:00', end: '10:00' })) };
    equal(t.validateScheduleOverride(tooMany).error, 'TOO_MANY_SLOTS');
  });

  await check('Host 有效规则与签名：覆盖只影响目标模型，等价规则同签名', () => {
    const baselineFlash = t.baselineScheduleFor(FLASH);
    equal(baselineFlash.length, 2);
    const custom = t.effectiveScheduleFor(FLASH, PEAK_OVERRIDE);
    equal(custom.length, 2);
    equal(custom[0].factor, 2);
    equal(custom[0].start, '08:00');
    assert(t.baselineScheduleFor('glm-5.3').length === 0, '其它模型基准无高峰');

    const baselineKey = t.scheduleSignature(baselineFlash);
    const sameKey = t.scheduleSignature([
      { days: [1, 2, 3, 4, 5], start: '14:00', end: '18:00', factor: 2 },
      { days: [5, 4, 3, 2, 1], start: '09:00', end: '12:00', factor: 2 },
    ]);
    equal(sameKey, baselineKey, '顺序或星期顺序不影响签名');
    assert(t.scheduleSignature(custom) !== baselineKey, '自定义规则应产生不同签名');
  });

  await check('Host 调度簿：内存覆盖、恢复默认、非法写入不改旧值、19 模型快照', () => {
    const book = t.createPriceScheduleBook({ now: () => FIXED_NOW });
    let snapshot = book.snapshot();
    equal(snapshot.ok, true);
    equal(snapshot.items.length, 19);
    equal(snapshot.items.find((item) => item.id === FLASH).customized, false);
    equal(snapshot.items.find((item) => item.id === FLASH).custom, null);
    equal(snapshot.persistent, false);
    equal(snapshot.timeZone, 'Asia/Shanghai');

    const saved = book.set(FLASH, { factor: 3, slots: [{ days: [1, 2], start: '08:00', end: '09:30' }] });
    equal(saved.ok, true);
    equal(saved.item.customized, true);
    equal(saved.item.effective[0].factor, 3);
    equal(saved.item.updatedAt, new Date(FIXED_NOW).toISOString());
    const resolved = book.effectiveFor(FLASH);
    equal(resolved.schedule[0].start, '08:00');
    equal(resolved.key, t.scheduleSignature(resolved.schedule));

    const invalid = book.set(FLASH, { factor: 1, slots: [] });
    equal(invalid.ok, false);
    equal(invalid.error, 'INVALID_FACTOR');
    equal(book.snapshot().items.find((item) => item.id === FLASH).effective[0].start, '08:00',
      '非法写入不能覆盖已保存规则');
    equal(book.set('not-a-model', null).error, 'UNKNOWN_MODEL');

    const noPeak = book.set(FLASH, { factor: 2, slots: [] });
    equal(noPeak.ok, true);
    equal(noPeak.item.effective.length, 0, '空规则覆盖基准高峰');
    const reset = book.set(FLASH, null);
    equal(reset.ok, true);
    equal(reset.item.customized, false);
    equal(reset.item.effective.length, 2, '重置应恢复基准规则');
  });

  await check('时段文件存储：默认路径、原子往返、损坏忽略、写失败可报告且不含 Key', () => {
    equal(t.defaultPriceScheduleStorePath({ DSH_PROFILE_DIR: 'C:\\prof' }, 'C:\\home'),
      join('C:\\prof', t.PRICE_SCHEDULE_STORE_FILE_NAME));
    equal(t.defaultPriceScheduleStorePath({}, 'C:\\home'),
      join('C:\\home', '.dsh', t.PRICE_SCHEDULE_STORE_FILE_NAME));
    equal(t.defaultPriceScheduleStorePath({}, ''), '');

    const directory = mkdtempSync(join(tmpdir(), 'nuaa-price-schedules-'));
    const file = join(directory, 'schedules.json');
    try {
      const store = t.createFilePriceScheduleStore(file);
      equal(store.load(), null, '缺失文件返回 null');
      const first = t.createPriceScheduleBook({ store, now: () => FIXED_NOW });
      first.set(FLASH, PEAK_OVERRIDE);
      const text = readFileSync(file, 'utf8');
      assert(!text.includes('sk-'), '时段文件不得包含 API Key');
      const parsed = JSON.parse(text);
      equal(parsed.version, 1);
      equal(parsed.overrides[FLASH].factor, 2);

      const second = t.createPriceScheduleBook({ store });
      equal(second.snapshot().items.find((item) => item.id === FLASH).customized, true);
      equal(second.snapshot().items.find((item) => item.id === FLASH).effective[0].start, '08:00');
      equal(second.snapshot().persistent, true);

      writeFileSync(file, '{broken', 'utf8');
      equal(t.createPriceScheduleBook({ store }).snapshot().items.find((item) => item.id === FLASH).customized, false,
        '损坏文件应按无覆盖载入');

      const badStore = {
        load() { return null; },
        save() { throw new Error('disk full'); },
      };
      const failing = t.createPriceScheduleBook({ store: badStore });
      const result = failing.set(FLASH, PEAK_OVERRIDE);
      equal(result.ok, true);
      equal(result.item.customized, true, '写盘失败仍保留内存规则');
      equal(failing.snapshot().lastStoreError, 'disk full');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  await check('schedules 路由：GET/POST、非法请求 400 不覆盖、POST null 恢复默认', async () => {
    const fixture = createHostFixture({});
    const route = fixture.routes.get('/api/nuaa-gateway/schedules');
    assert(route !== undefined, '应注册 schedules 路由');
    const url = 'http://127.0.0.1/api/nuaa-gateway/schedules';
    let response = await route.fetch(new Request(url));
    let body = await response.json();
    equal(response.status, 200);
    equal(body.ok, true);
    equal(body.items.length, 19);
    equal(body.persistent, false);

    response = await route.fetch(new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: FLASH, schedule: PEAK_OVERRIDE }),
    }));
    body = await response.json();
    equal(response.status, 200);
    equal(body.ok, true);
    equal(body.model, FLASH);
    equal(body.items.find((item) => item.id === FLASH).custom.slots[0].start, '08:00');

    response = await route.fetch(new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: FLASH, schedule: { factor: 0.5, slots: [] } }),
    }));
    body = await response.json();
    equal(response.status, 400);
    equal(body.error, 'INVALID_FACTOR');
    response = await route.fetch(new Request(url));
    equal((await response.json()).items.find((item) => item.id === FLASH).custom.slots[0].start, '08:00',
      '非法 POST 不得覆盖已有规则');

    response = await route.fetch(new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: FLASH }),
    }));
    body = await response.json();
    equal(response.status, 400);
    equal(body.error, 'INVALID_SCHEDULE');

    response = await route.fetch(new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ model: FLASH, schedule: null }),
    }));
    body = await response.json();
    equal(response.status, 200);
    equal(body.items.find((item) => item.id === FLASH).customized, false);
  });

  await check('插件 config.priceScheduleStorePath 跨实例持久化；false 仅内存', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nuaa-price-schedules-config-'));
    const file = join(directory, 'schedules.json');
    const url = 'http://127.0.0.1/api/nuaa-gateway/schedules';
    try {
      const first = createHostFixture({ config: { priceScheduleStorePath: file } });
      const response = await first.routes.get('/api/nuaa-gateway/schedules').fetch(new Request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ model: FLASH, schedule: PEAK_OVERRIDE }),
      }));
      equal(response.status, 200);
      const second = createHostFixture({ config: { priceScheduleStorePath: file } });
      const body = await second.routes.get('/api/nuaa-gateway/schedules').fetch(new Request(url))
        .then((result) => result.json());
      equal(body.persistent, true);
      equal(body.items.find((item) => item.id === FLASH).customized, true);
      equal(body.items.find((item) => item.id === FLASH).effective[0].start, '08:00');

      const memoryOnly = createHostFixture({ config: { priceScheduleStorePath: false } });
      const memoryBody = await memoryOnly.routes.get('/api/nuaa-gateway/schedules').fetch(new Request(url))
        .then((result) => result.json());
      equal(memoryBody.persistent, false);
      equal(memoryBody.items.find((item) => item.id === FLASH).customized, false);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  await check('推断使用自定义规则分桶；无规则时参数行为不变', () => {
    const peakWindow = [{ days: [1, 2, 3, 4, 5], start: '08:00', end: '10:00', factor: 3 }];
    const at = Date.parse('2026-12-14T00:30:00Z'); // 08:30 Asia/Shanghai Monday
    const customPeriod = t.periodForSchedule(peakWindow, at);
    equal(customPeriod.slotKey, 'peak:3');
    equal(customPeriod.factor, 3);
    const baselinePeriod = t.periodForModel(FLASH, at);
    equal(baselinePeriod.slotKey, 'base', '基准 08:30 不在 09:00–12:00 高峰');

    const observations = [
      { at, firstAt: at, requests: 1, input: 1000000, output: 0, cost: 3 },
    ];
    const custom = t.inferPriceBuckets(FLASH, observations, undefined, { schedule: peakWindow });
    equal(custom.buckets.length, 1);
    equal(custom.buckets[0].slotKey, 'peak:3');
    equal(custom.buckets[0].slotLabel, '高峰 ×3');
    const baseline = t.inferPriceBuckets(FLASH, observations);
    equal(baseline.buckets.length, 1);
    equal(baseline.buckets[0].slotKey, 'base');
  });

  await check('meter：规则签名变化后旧观测不参与推断，恢复默认后重新可用', async () => {
    const baseline = t.baselineScheduleFor(FLASH);
    let current = baseline;
    let spent = 10;
    const meter = t.createUsageMeter({
      readQuota: async () => ({ ok: true, account: { budget_spent: spent, budget_reset_at: 'p' } }),
      scheduleFor: () => ({ schedule: current, key: t.scheduleSignature(current) }),
      quotaDelayMs: 1,
      quotaRetryMs: 1,
      baselineFreshMs: 0,
    });
    try {
      meter.noteRequestStart(Date.now());
      await waitFor(() => meter.report().monitor.baseline !== null, 1000, 'baseline');
      spent = 10.001;
      meter.recordUsage({ model: FLASH, usage: { inputTokens: 1000000, outputTokens: 0 } });
      const firstReport = await waitFor(() => {
        const report = meter.report();
        const item = report.items.find((entry) => entry.id === FLASH);
        return item !== undefined && item.observations.length === 1 ? report : null;
      }, 1000, 'recorded observation');
      equal(firstReport.items[0].skippedStaleSchedules, 0);

      current = t.effectiveScheduleFor(FLASH, PEAK_OVERRIDE);
      const stale = meter.report().items.find((entry) => entry.id === FLASH);
      equal(stale.observations.length, 0, '旧规则观测不应出现在当前图表');
      equal(stale.skippedStaleSchedules, 1);
      equal(stale.buckets.length, 0);

      current = baseline;
      const restored = meter.report().items.find((entry) => entry.id === FLASH);
      equal(restored.skippedStaleSchedules, 0, '恢复默认规则后旧观测重新可用');
      equal(restored.observations.length, 1);
    } finally {
      meter.dispose();
    }
  });

  await check('meter 报告：缺签名旧观测按基准处理，旧规则混合批次计入 skippedMixedPeriods', () => {
    const baseline = t.baselineScheduleFor(FLASH);
    const custom = t.effectiveScheduleFor(FLASH, PEAK_OVERRIDE);
    const at = Date.parse('2026-12-14T02:00:00Z');
    const legacy = {
      model: FLASH, at, firstAt: at, requests: 1, input: 1000000, output: 0, cost: 2,
      mixedPeriods: false,
    };
    const oldMixed = {
      ...legacy, mixedPeriods: true, scheduleKey: t.scheduleSignature(baseline),
    };
    function reportWith(schedule) {
      const store = {
        load() { return { observations: [legacy, oldMixed] }; },
        save() {},
      };
      const meter = t.createUsageMeter({
        store,
        now: () => Date.parse('2026-12-17T06:00:00Z'),
        scheduleFor: () => ({ schedule, key: t.scheduleSignature(schedule) }),
      });
      const report = meter.report();
      meter.dispose();
      return report.items.find((item) => item.id === FLASH);
    }
    const baselineItem = reportWith(baseline);
    equal(baselineItem.skippedStaleSchedules, 0, '旧文件缺 scheduleKey 按基准规则可用');
    equal(baselineItem.skippedMixedPeriods, 1);
    const customItem = reportWith(custom);
    equal(customItem.skippedStaleSchedules, 1);
    equal(customItem.skippedMixedPeriods, 1, '旧规则混合批次应计入混合时段');
    equal(customItem.observations.length, 0, '旧规则观测不应泄漏到当前列表');
  });

  await check('Client 规则草稿：展开/合并/校验/复制/与基准等价', () => {
    const baseline = t.baselineScheduleFor(FLASH);
    const draft = clientSchedule.draftFromSchedule(baseline, null);
    equal(draft.factor, '2');
    equal(draft.days.length, 5, '基准工作日规则应展开到 5 天');
    equal(draft.days[0].ranges.length, 2);
    let validation = clientSchedule.validateScheduleDraft(draft);
    equal(validation.ok, true);
    equal(validation.value.slots.length, 2, '相同时间跨天应合并为两个时段');
    deepEqual(validation.value.slots[0].days, [1, 2, 3, 4, 5]);
    equal(clientSchedule.scheduleMatchesBaseline(validation.value, baseline), true);

    const custom = {
      ...draft,
      factor: '3',
      days: draft.days.map((entry) => ({
        ...entry,
        ranges: entry.ranges.map((range, index) => (
          index === 0 ? { ...range, start: '08:00', end: '10:00' } : range
        )),
      })),
    };
    validation = clientSchedule.validateScheduleDraft(custom);
    equal(validation.ok, true);
    equal(validation.value.factor, 3);
    equal(clientSchedule.scheduleMatchesBaseline(validation.value, baseline), false);

    const toggled = clientSchedule.toggleScheduleDay({ factor: '2', days: [] }, 6, true);
    equal(toggled.days.length, 1);
    equal(toggled.days[0].ranges.length, 1);
    let invalid = clientSchedule.validateScheduleDraft(toggled);
    equal(invalid.ok, false, '新选星期默认空时间应报错');
    assert(invalid.errors.ranges[toggled.days[0].ranges[0].id].includes('完整'));

    const filled = clientSchedule.updateScheduleRange(toggled, 6, toggled.days[0].ranges[0].id, {
      start: '09:00', end: '10:00',
    });
    const added = clientSchedule.addScheduleRange(filled, 6);
    const overlap = clientSchedule.updateScheduleRange(
      added, 6, added.days[0].ranges[1].id, { start: '09:30', end: '11:00' },
    );
    invalid = clientSchedule.validateScheduleDraft(overlap);
    equal(invalid.ok, false);
    assert(Object.values(invalid.errors.ranges).some((message) => message.includes('重叠')));
    equal(clientSchedule.validateScheduleDraft({ ...filled, factor: '1' }).ok, false);
    const endDay = clientSchedule.validateScheduleDraft({
      factor: '2',
      days: [{ day: 7, ranges: [{ id: 'r1', start: '22:00', end: '24:00' }] }],
    });
    equal(endDay.ok, true, '结束时间允许 24:00');
    deepEqual(endDay.value.slots, [{ days: [7], start: '22:00', end: '24:00' }]);

    const twoDays = {
      factor: '2',
      days: [
        { day: 1, ranges: [{ id: 'a', start: '09:00', end: '10:00' }] },
        { day: 2, ranges: [{ id: 'b', start: '', end: '' }] },
      ],
    };
    const copied = clientSchedule.copyScheduleDay(twoDays, 1);
    deepEqual(copied.days[1].ranges.map((range) => [range.start, range.end]), [['09:00', '10:00']]);
    assert(copied.days[1].ranges[0].id !== 'b', '复制应生成新的范围 id');

    const empty = clientSchedule.validateScheduleDraft({ factor: '2', days: [] });
    equal(empty.ok, true);
    equal(empty.value.slots.length, 0);
    equal(clientSchedule.describeSchedule([]), '未设置高峰时段（全天基础价）');
    assert(clientSchedule.describeSchedule(baseline).includes('工作日 09:00–12:00 ×2'));
  });

  await check('Client 钟表选择器 helper：24 小时换算、默认值、预览与 24:00', () => {
    equal(clientClock.hour24From('am', 12), 0);
    equal(clientClock.hour24From('am', 9), 9);
    equal(clientClock.hour24From('pm', 12), 12);
    equal(clientClock.hour24From('pm', 2), 14);
    deepEqual(clientClock.splitHour24(0), { ampm: 'am', hour12: 12, hour24: 0 });
    deepEqual(clientClock.splitHour24(14).ampm, 'pm');
    const start = clientClock.clockPickerFromValue('09:30', 'start');
    equal(start.ampm, 'am');
    equal(start.hour12, 9);
    equal(start.minute, 30);
    equal(clientClock.clockPreview(start), '09:30');
    const blankEnd = clientClock.clockPickerFromValue('', 'end');
    equal(clientClock.clockPreview(blankEnd), '10:00', '未设置的结束时间默认 10:00');
    const endOfDay = clientClock.clockPickerFromValue('24:00', 'end');
    equal(endOfDay.endOfDay, true);
    equal(clientClock.clockPreview(endOfDay), '24:00');
    equal(clientClock.hourDialItems().length, 12);
    equal(clientClock.minuteDialItems()[7].minute, 35);
  });

  await check('Client 时段 HTTP helper：读写路径、错误文案', async () => {
    const calls = [];
    const fakeFetch = async (url, init = {}) => {
      calls.push({ url, init });
      if (init.method === 'POST') {
        return { ok: true, status: 200, json: async () => ({ ok: true, items: [] }) };
      }
      return { ok: true, status: 200, json: async () => ({ ok: true, items: [{ id: FLASH }] }) };
    };
    const body = await clientSchedule.readPriceSchedules(fakeFetch);
    equal(body.items[0].id, FLASH);
    equal(calls[0].url, '/api/nuaa-gateway/schedules');
    const result = await clientSchedule.writePriceSchedule(FLASH, PEAK_OVERRIDE, fakeFetch);
    equal(result.ok, true);
    equal(calls[1].init.method, 'POST');
    deepEqual(JSON.parse(calls[1].init.body), { model: FLASH, schedule: PEAK_OVERRIDE });
    assert(clientSchedule.describeScheduleFailure({ error: 'OVERLAP' }).includes('重叠'));
    assert(clientSchedule.describeScheduleFailure({ message: '磁盘错误' }) === '磁盘错误');

    const badFetch = async () => ({ ok: false, status: 503, json: async () => ({ ok: false }) });
    let failed = false;
    try { await clientSchedule.readPriceSchedules(badFetch); } catch (error) { failed = true; }
    assert(failed, '非法响应应抛出错误');
  });
}
