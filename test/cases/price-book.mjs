// Locally recorded price book: validation, persistence, HTTP route, and client helpers.
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import * as plugin from '../../index.js';
import { createHostFixture } from '../fixtures/host.mjs';

const t = plugin.__testing;
const require = createRequire(import.meta.url);
const clientBook = require('../../src/client/model-price-book.cjs');

const FIXED_NOW = Date.parse('2026-12-15T06:00:00.000Z');

function entry(overrides = {}) {
  return {
    model: 'deepseek-v4.1-flash',
    slot: '高峰 ×2',
    window: '工作日 09:00–12:00 ×2',
    note: '2026-12-15 · 推断 · 3 样本',
    inputPrice: 2,
    cacheReadPrice: 0.04,
    cacheWritePrice: null,
    outputPrice: 8,
    ...overrides,
  };
}

export async function run({ check, equal, assert, deepEqual }) {
  await check('Host 价格表：生成 ID、保留空单价，并原子拒绝未知模型/负价/空时段/重复 ID', () => {
    const book = t.createPriceBook({ now: () => FIXED_NOW });
    let snapshot = book.snapshot();
    equal(snapshot.ok, true);
    equal(snapshot.entries.length, 0);
    equal(snapshot.persistent, false);
    equal(snapshot.unitTokens, 1000000);

    const saved = book.replace([
      entry(),
      { id: 'fixed-id', model: 'glm-5.3', slot: '全天', inputPrice: 8, outputPrice: 28 },
    ]);
    equal(saved.ok, true);
    equal(saved.entries.length, 2);
    equal(saved.updatedAt, new Date(FIXED_NOW).toISOString());
    assert(typeof saved.entries[0].id === 'string' && saved.entries[0].id !== '', '缺省 id 应由 Host 生成');
    equal(saved.entries[0].cacheWritePrice, null, '未记录的缓存写入价应保持 null');
    equal(saved.entries[1].id, 'fixed-id');

    const badModel = book.replace([entry({ model: 'not-a-nuaa-model' })]);
    equal(badModel.ok, false);
    equal(badModel.error, 'UNKNOWN_MODEL');
    equal(book.snapshot().entries.length, 2, '非法写入不能改变内存中的价格表');

    const badPrice = book.replace([entry({ inputPrice: -1 })]);
    equal(badPrice.ok, false);
    equal(badPrice.error, 'INVALID_PRICE');
    equal(badPrice.field, 'inputPrice');

    const stringPrice = book.replace([entry({ inputPrice: '2' })]);
    equal(stringPrice.error, 'INVALID_PRICE');

    const noPrice = book.replace([entry({ inputPrice: null, cacheReadPrice: null, cacheWritePrice: null, outputPrice: null })]);
    equal(noPrice.error, 'EMPTY_PRICES');

    const noSlot = book.replace([entry({ slot: '   ' })]);
    equal(noSlot.error, 'INVALID_SLOT');

    const duplicate = book.replace([entry({ id: 'x' }), entry({ id: 'x', slot: '平时' })]);
    equal(duplicate.error, 'DUPLICATE_ID');

    const notArray = book.replace({ entries: [] });
    equal(notArray.error, 'INVALID_ENTRIES');

    equal(book.clear().entries.length, 0, '空数组应清空价格表');
  });

  await check('价格表文件存储：原子往返、跨实例载入、坏文件忽略且不含 Key', () => {
    const directory = mkdtempSync(join(tmpdir(), 'nuaa-price-book-'));
    const file = join(directory, 'prices.json');
    try {
      const store = t.createFilePriceStore(file);
      equal(store.load(), null, '缺失文件应返回 null');
      const first = t.createPriceBook({ store, now: () => FIXED_NOW });
      const saved = first.replace([entry(), entry({ slot: '平时', inputPrice: 1, outputPrice: 4 })]);
      equal(saved.ok, true);
      equal(saved.persistent, true);
      const text = readFileSync(file, 'utf8');
      assert(!text.includes('sk-'), '价格表文件不得包含 API Key');
      const second = t.createPriceBook({ store });
      const restored = second.snapshot();
      equal(restored.entries.length, 2);
      equal(restored.entries[0].slot, '高峰 ×2');
      equal(restored.entries[1].inputPrice, 1);
      equal(restored.persistent, true);
      writeFileSync(file, '{not json', 'utf8');
      equal(t.createPriceBook({ store }).snapshot().entries.length, 0, '损坏文件应忽略并保持空表');
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  await check('价格表 HTTP：GET 空表、POST 整表保存、非法条目 400 且不覆盖', async () => {
    const fixture = createHostFixture({});
    const route = fixture.routes.get('/api/nuaa-gateway/prices');
    assert(route !== undefined, '应注册 prices 路由');
    const url = 'http://127.0.0.1/api/nuaa-gateway/prices';
    let response = await route.fetch(new Request(url));
    let body = await response.json();
    equal(response.status, 200);
    equal(body.ok, true);
    equal(body.entries.length, 0);

    response = await route.fetch(new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entries: [entry()] }),
    }));
    body = await response.json();
    equal(response.status, 200);
    equal(body.ok, true);
    equal(body.entries.length, 1);
    equal(body.entries[0].model, 'deepseek-v4.1-flash');
    equal(body.entries[0].slot, '高峰 ×2');
    equal(body.entries[0].inputPrice, 2);
    equal(body.entries[0].outputPrice, 8);
    assert(typeof body.entries[0].id === 'string' && body.entries[0].id !== '', '应生成记录 id');

    response = await route.fetch(new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entries: [entry({ model: 'unknown-model' })] }),
    }));
    body = await response.json();
    equal(response.status, 400);
    equal(body.error, 'UNKNOWN_MODEL');
    response = await route.fetch(new Request(url));
    equal((await response.json()).entries.length, 1, '非法 POST 不应清空既有价格表');

    response = await route.fetch(new Request(url, {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ entries: 'nope' }),
    }));
    body = await response.json();
    equal(response.status, 400);
    equal(body.error, 'INVALID_ENTRIES');
  });

  await check('插件 config.priceStorePath 让价格表跨 Host 实例持久化', async () => {
    const directory = mkdtempSync(join(tmpdir(), 'nuaa-price-book-config-'));
    const file = join(directory, 'prices.json');
    try {
      const url = 'http://127.0.0.1/api/nuaa-gateway/prices';
      const first = createHostFixture({ config: { priceStorePath: file } });
      const response = await first.routes.get('/api/nuaa-gateway/prices').fetch(new Request(url, {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ entries: [entry()] }),
      }));
      equal(response.status, 200);
      const second = createHostFixture({ config: { priceStorePath: file } });
      const body = await second.routes.get('/api/nuaa-gateway/prices')
        .fetch(new Request(url)).then((result) => result.json());
      equal(body.entries.length, 1);
      equal(body.entries[0].slot, '高峰 ×2');
      equal(body.persistent, true);
    } finally {
      rmSync(directory, { recursive: true, force: true });
    }
  });

  await check('Client 价格表草稿：非负解析、空值保留、逐行校验与未知模型拒绝', () => {
    deepEqual(clientBook.parsePriceInput(''), { ok: true, value: null });
    deepEqual(clientBook.parsePriceInput(' 0.025 '), { ok: true, value: 0.025 });
    equal(clientBook.parsePriceInput('-1').ok, false);
    equal(clientBook.parsePriceInput('1,2').ok, false);
    const draft = clientBook.createPriceDraft('deepseek-v4.1-flash');
    equal(draft.model, 'deepseek-v4.1-flash');
    assert(draft.id !== '', '新建草稿应有本地 id');
    const filled = {
      ...draft,
      slot: '高峰 ×2',
      window: '工作日 09:00–12:00',
      note: '手工记录',
      inputPrice: '2',
      cacheReadPrice: '',
      cacheWritePrice: '',
      outputPrice: '8',
    };
    const validation = clientBook.validatePriceDrafts([filled], t.NUAA_MODEL_IDS);
    equal(validation.ok, true);
    equal(validation.values[0].inputPrice, 2);
    equal(validation.values[0].cacheReadPrice, null);
    equal(validation.values[0].slot, '高峰 ×2');

    const blank = clientBook.validatePriceDrafts([{ ...draft, model: '', inputPrice: '' }], t.NUAA_MODEL_IDS);
    equal(blank.ok, false);
    assert(blank.errors[draft.id].model.includes('选择'));
    assert(blank.errors[draft.id].slot.includes('时段'));
    assert(blank.errors[draft.id].prices.includes('至少'));
    const negative = clientBook.validatePriceDrafts([{ ...filled, inputPrice: '-1' }], t.NUAA_MODEL_IDS);
    equal(negative.ok, false);
    assert(negative.errors[draft.id].inputPrice.includes('非负'));
    const unknown = clientBook.validatePriceDrafts([{ ...filled, model: 'not-nuaa' }], t.NUAA_MODEL_IDS);
    equal(unknown.ok, false);
    assert(unknown.errors[draft.id].model.includes('未知'));

    const drafts = clientBook.entriesToDrafts([entry({ id: 'a' }), entry({ id: 'b', slot: '平时' })]);
    equal(drafts.length, 2);
    equal(drafts[0].inputPrice, '2');
    equal(drafts[0].cacheWritePrice, '');
  });

  await check('Client 记录推断价：同模型同时段更新、不同时段新增，欠定不可记录', () => {
    const peak = {
      date: '2026-12-15',
      slotLabel: '高峰 ×2',
      samples: 3,
      prices: { input: 2, cacheRead: 0.04, cacheWrite: null, output: 8 },
    };
    const recorded = clientBook.recordBucketPrice([], 'deepseek-v4.1-flash', peak, {
      window: '工作日 09:00–12:00 ×2',
    });
    equal(recorded.ok, true);
    equal(recorded.action, 'added');
    equal(recorded.entries.length, 1);
    equal(recorded.entries[0].slot, '高峰 ×2');
    equal(recorded.entries[0].inputPrice, '2');
    equal(recorded.entries[0].cacheWritePrice, '');
    equal(recorded.entries[0].window, '工作日 09:00–12:00 ×2');
    assert(recorded.entries[0].note.includes('2026-12-15'), '备注应带推断日期');
    assert(recorded.entries[0].note.includes('3 样本'), '备注应带样本数');

    const updated = clientBook.recordBucketPrice(recorded.entries, 'deepseek-v4.1-flash', {
      ...peak, samples: 5, prices: { ...peak.prices, input: 2.2 },
    }, { window: '工作日 09:00–12:00 ×2' });
    equal(updated.action, 'updated');
    equal(updated.entries.length, 1);
    equal(updated.entries[0].inputPrice, '2.2');
    assert(updated.entries[0].note.includes('5 样本'), '更新时应刷新样本数');

    const offPeak = clientBook.recordBucketPrice(updated.entries, 'deepseek-v4.1-flash', {
      date: '2026-12-15', slotLabel: '平时', samples: 2,
      prices: { input: 1, cacheRead: 0.02, cacheWrite: null, output: 4 },
    });
    equal(offPeak.action, 'added');
    equal(offPeak.entries.length, 2, '不同时段应新增一行');
    equal(offPeak.entries[1].slot, '平时');

    const underdetermined = clientBook.recordBucketPrice(offPeak.entries, 'deepseek-v4.1-flash', {
      date: '2026-12-15', slotLabel: '平时', samples: 1,
      prices: { input: null, cacheRead: null, cacheWrite: null, output: null },
    });
    equal(underdetermined.ok, false);
    equal(underdetermined.entries.length, 2);
    equal(clientBook.bucketHasRecordablePrice({ prices: { input: 0, output: null } }), true);
    equal(clientBook.bucketHasRecordablePrice({ prices: { input: null, output: null } }), false);
  });

  await check('Client 价格表读写 helper：路径/方法/载荷与错误响应', async () => {
    const entries = [entry()];
    let seen = null;
    const read = await clientBook.readPriceBook(async (url, init) => {
      equal(String(url), '/api/nuaa-gateway/prices');
      equal(init.cache, 'no-store');
      return { ok: true, status: 200, json: async () => ({ ok: true, entries }) };
    });
    equal(read.entries.length, 1);

    const written = await clientBook.writePriceBook(entries, async (url, init) => {
      seen = { url: String(url), method: init.method, payload: JSON.parse(init.body) };
      return { ok: true, status: 200, json: async () => ({ ok: true, entries }) };
    });
    equal(written.ok, true);
    equal(seen.url, '/api/nuaa-gateway/prices');
    equal(seen.method, 'POST');
    deepEqual(seen.payload.entries, entries);

    const failed = await clientBook.writePriceBook([], async () => ({
      ok: false, status: 400, json: async () => ({ ok: false, error: 'INVALID_ENTRIES', message: '价格表必须是条目数组。' }),
    }));
    equal(failed.ok, false);
    equal(failed.error, 'INVALID_ENTRIES');
    equal(clientBook.describePriceBookFailure(failed), '价格表必须是条目数组。');
    assert(clientBook.describePriceBookFailure({ error: 'UNKNOWN_MODEL' }).includes('未知'), '应映射未知模型错误');

    let thrown = null;
    try {
      await clientBook.readPriceBook(async () => ({ ok: false, status: 500, json: async () => ({}) }));
    } catch (error) {
      thrown = error;
    }
    assert(thrown !== null && thrown.status === 500, '读取失败应抛出带状态的错误');
  });
}
