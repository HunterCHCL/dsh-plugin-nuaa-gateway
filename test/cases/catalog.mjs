// Gateway model catalog fetch, dynamic catalog overlay, settings locks, and client helpers.
import http from 'node:http';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import * as plugin from '../../index.js';
import { createHostFixture } from '../fixtures/host.mjs';

const t = plugin.__testing;
const require = createRequire(import.meta.url);
const clientSettings = require('../../src/client/model-settings.cjs');
const clientPreferences = require('../../src/client/model-preferences.cjs');

function clone(value) {
  return JSON.parse(JSON.stringify(value));
}

function profileAt(value, path) {
  let cursor = value;
  for (const key of path) {
    if (cursor === null || cursor === undefined) return undefined;
    cursor = cursor[key];
  }
  return cursor;
}

function setAt(root, path, value) {
  let cursor = root;
  for (let index = 0; index < path.length - 1; index += 1) {
    const key = path[index];
    if (cursor[key] === null || cursor[key] === undefined || typeof cursor[key] !== 'object') cursor[key] = {};
    cursor = cursor[key];
  }
  cursor[path[path.length - 1]] = clone(value);
}

function baseProfile() {
  return {
    apiKeyEnv: 'NUAA_GATEWAY_KEY',
    compat: { thinkingFormat: 'deepseek', maxTokensField: 'max_completion_tokens' },
    reasoning: 'high',
    models: t.NUAA_MODELS.map(t.nuaaModelConfig),
  };
}

function makeSettingsFixture(options = {}) {
  const ns = 'llm-pi-ai';
  const settingsPath = ['providers', 'nuaa'];
  const profile = options.profile || baseProfile();
  const root = { providers: { nuaa: clone(profile) } };
  let revision = options.revision === undefined ? 7 : options.revision;
  const calls = [];
  const settings = {
    writable: options.writable === undefined ? true : options.writable,
    describe() {
      return [{ ns, revision, value: clone(root) }];
    },
    async mutate(requestedNs, ops, expected) {
      calls.push({ ns: requestedNs, ops: clone(ops), expected });
      if (expected !== undefined && expected !== revision) {
        const conflict = new Error('settings conflict');
        conflict.code = 'SETTINGS_CONFLICT';
        throw conflict;
      }
      for (const op of ops) {
        if (op.op === 'set') setAt(root, op.path, op.value);
      }
      revision += 1;
    },
  };
  const ctx = {
    get(name) { return name === 'settings' ? settings : undefined; },
    llm: { listConfigurableProviders() { return [{ provider: 'nuaa', settingsNs: ns, settingsPath }]; } },
  };
  return {
    ctx,
    settings,
    calls,
    raw: () => clone(root),
    profile: () => clone(profileAt(root, settingsPath)),
    models: () => clone((profileAt(root, settingsPath) || {}).models || []),
    revision: () => revision,
  };
}

function gatewayPayload() {
  return {
    data: [
      {
        id: 'deepseek-v4.1-flash',
        object: 'model',
        owned_by: 'octafuse',
        model_info: {
          display_name: 'DeepSeek V4.1 Flash',
          vendor: 'deepseek',
          context_window: 1000000,
          max_tokens: 384000,
          input_modalities: ['image', 'text', 'audio'],
        },
      },
      {
        id: 'deepseek-flash',
        object: 'model',
        owned_by: 'octafuse',
        model_info: {
          display_name: 'DeepSeek flash（最新1214版）',
          vendor: 'deepseek',
          context_window: 1024000,
          max_tokens: 1024000,
          input_modalities: ['image', 'text'],
        },
      },
      {
        id: 'gateway-new',
        object: 'model',
        owned_by: 'octafuse',
        model_info: {
          display_name: 'Gateway New',
          vendor: 'acme',
          context_window: 200000,
          max_tokens: 100000,
          input_modalities: ['text', 'image'],
        },
      },
      {
        id: 'gateway-equal',
        object: 'model',
        owned_by: 'octafuse',
        model_info: {
          display_name: 'Gateway Equal',
          vendor: 'acme',
          context_window: 64000,
          max_tokens: 64000,
          input_modalities: ['text'],
        },
      },
      { id: '', model_info: { display_name: 'ignored' } },
      { id: 'gateway-new', model_info: { display_name: 'duplicate' } },
    ],
  };
}

async function startGatewayServer() {
  const server = http.createServer((req, res) => {
    if (req.url === '/v1/models') {
      if (req.headers.authorization !== 'Bearer test-key') {
        res.writeHead(401, { 'content-type': 'application/json' });
        res.end('{}');
        return;
      }
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify(gatewayPayload()));
      return;
    }
    if (req.url === '/bad/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end('not json');
      return;
    }
    if (req.url === '/subset/v1/models') {
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(JSON.stringify({ data: [gatewayPayload().data[0]] }));
      return;
    }
    if (req.url === '/error/v1/models') {
      res.writeHead(483, { 'content-type': 'application/json' });
      res.end('{}');
      return;
    }
    res.writeHead(404, { 'content-type': 'application/json' });
    res.end('{}');
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  return { server, port, baseURL: 'http://127.0.0.1:' + String(port) + '/v1' };
}

export async function run({ check, equal, assert, deepEqual }) {
  await check('解析网关 /v1/models 的嵌套 model_info：容量、显示名、vendor 与 DSH 模态过滤', () => {
    const parsed = t.parseGatewayModels(gatewayPayload());
    equal(parsed.ok, true);
    equal(parsed.models.length, 4);
    equal(parsed.ignored, 2);
    const flash = parsed.models.find((model) => model.id === 'deepseek-v4.1-flash');
    deepEqual(flash, {
      id: 'deepseek-v4.1-flash',
      displayName: 'DeepSeek V4.1 Flash',
      vendor: 'deepseek',
      contextWindow: 1000000,
      maxTokens: 384000,
      input: ['text', 'image'],
    });
    const fresh = parsed.models.find((model) => model.id === 'gateway-new');
    equal(fresh.contextWindow, 200000);
    equal(fresh.maxTokens, 100000);
    equal(t.parseGatewayModels({ data: [] }).error, 'EMPTY_CATALOG');
    equal(t.parseGatewayModels({ nope: true }).error, 'BAD_RESPONSE');
  });

  await check('fetchGatewayModels 访问自定义 127.0.0.1 /v1/models，并区分 401/483/坏 JSON/无 Key', async () => {
    const gateway = await startGatewayServer();
    try {
      const ok = await t.fetchGatewayModels({}, { baseURL: gateway.baseURL, apiKey: 'test-key' }, {
        now: () => Date.parse('2026-12-17T00:00:00Z'),
      });
      equal(ok.ok, true);
      equal(ok.fetchedAt, '2026-12-17T00:00:00.000Z');
      equal(ok.models.length, 4);

      const unauthorized = await t.fetchGatewayModels({}, { baseURL: gateway.baseURL, apiKey: 'wrong' });
      equal(unauthorized.ok, false);
      equal(unauthorized.error, 'HTTP 401');
      equal(unauthorized.status, 401);

      const badJson = await t.fetchGatewayModels({}, { baseURL: 'http://127.0.0.1:' + String(gateway.port) + '/bad/v1', apiKey: 'test-key' });
      equal(badJson.error, 'BAD_JSON');

      const blocked = await t.fetchGatewayModels({}, { baseURL: 'http://127.0.0.1:' + String(gateway.port) + '/error/v1', apiKey: 'test-key' });
      equal(blocked.error, 'HTTP 483');
      equal(blocked.status, 483);

      const noKey = await t.fetchGatewayModels({}, { baseURL: gateway.baseURL, apiKeyEnv: 'NUAA_TEST_MISSING_KEY' });
      equal(noKey.error, 'NO_KEY');
      const badUrl = await t.fetchGatewayModels({}, { baseURL: 'ftp://example.test/v1', apiKey: 'test-key' });
      equal(badUrl.error, 'BAD_BASE_URL');
      equal(t.gatewayModelsUrl({ baseURL: 'http://127.0.0.1:8080/v1/' }).href, 'http://127.0.0.1:8080/v1/models');
    } finally {
      await new Promise((resolve) => gateway.server.close(resolve));
    }
  });

  await check('catalog 合并内置 19 与网关新增模型：默认容量、limits、重名、缺失与再次拉取', async () => {
    const gateway = await startGatewayServer();
    try {
      const catalog = t.createGatewayCatalog();
      const initial = catalog.models();
      equal(initial.length, 19);
      equal(initial[0].source, 'builtin');
      equal(initial[0].gateway, null);

      const first = await catalog.refresh({}, { baseURL: gateway.baseURL, apiKey: 'test-key' }, {
        now: () => Date.parse('2026-12-17T00:00:00Z'),
      });
      equal(first.ok, true);
      equal(first.summary.gatewayCount, 4);
      equal(first.summary.catalogTotal, 21);
      deepEqual(first.summary.added, ['gateway-new', 'gateway-equal']);
      assert(first.summary.missing.length === 17, '未返回的 17 个内置模型应标记缺失');
      const merged = catalog.models();
      equal(merged.length, 21);
      equal(merged.find((model) => model.id === 'deepseek-flash').name, 'DeepSeek flash（最新1214版）');
      const flash = merged.find((model) => model.id === 'deepseek-v4.1-flash');
      equal(flash.gateway.contextWindow, 1000000);
      equal(flash.gateway.maxTokens, 384000);
      equal(flash.limits.contextWindowMax, 1000000);
      equal(flash.limits.maxTokensMax, 384000);
      equal(merged.find((model) => model.id === 'deepseek-flash').limits.maxTokensMax, 393216,
        '标称 max_tokens 超过网关硬顶时应收紧 limits');
      equal(flash.gatewayMissing, false);
      const fresh = merged.find((model) => model.id === 'gateway-new');
      equal(fresh.name, 'Gateway New');
      equal(fresh.vendor, 'acme');
      equal(fresh.contextWindow, 200000);
      equal(fresh.maxTokens, 100000);
      equal(fresh.source, 'gateway');
      deepEqual(fresh.input, ['text', 'image']);
      deepEqual(Object.keys(fresh.reasoningEfforts), ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
      const equalish = merged.find((model) => model.id === 'gateway-equal');
      equal(equalish.contextWindow, 64000);
      equal(equalish.maxTokens, 63999, '默认最大输出必须小于上下文');
      const glm = merged.find((model) => model.id === 'glm-5.3');
      equal(glm.gatewayMissing, true, '未返回的内置模型应保留并标记缺失');

      const subset = await catalog.refresh({}, {
        baseURL: 'http://127.0.0.1:' + String(gateway.port) + '/subset/v1', apiKey: 'test-key',
      });
      equal(subset.ok, true);
      assert(subset.summary.missing.includes('gateway-new'), '本次未返回的新模型应标记缺失');
      assert(subset.summary.missing.includes('gateway-equal'), '本次未返回的新模型应标记缺失');
      equal(catalog.models().find((model) => model.id === 'gateway-new').gatewayMissing, true);
      assert(catalog.models().some((model) => model.id === 'gateway-new'), '缺失的新模型仍应保留在当前运行期目录');

      const second = await catalog.refresh({}, { baseURL: gateway.baseURL, apiKey: 'test-key' });
      equal(second.ok, true);
      assert(second.summary.added.length === 0, '重复拉取不应重复新增');
      assert(second.summary.missing.includes('gateway-equal') === false, '返回的模型不应缺失');
      equal(catalog.models().find((model) => model.id === 'gateway-new').gatewayMissing, false);
      catalog.reset();
      equal(catalog.models().length, 19);
      const seeded = t.createGatewayCatalog({ names: { 'deepseek-flash': 'Persisted Flash' } });
      equal(seeded.models().find((model) => model.id === 'deepseek-flash').name, 'Persisted Flash');
      equal(seeded.models().find((model) => model.id === 'deepseek-flash').nameFromGateway, true);
    } finally {
      await new Promise((resolve) => gateway.server.close(resolve));
    }
  });

  await check('动态目录的 readNuaaModelState / saveNuaaModelState：新模型可保存、字段合法、自定义模型保留', async () => {
    const gateway = await startGatewayServer();
    try {
      const catalog = t.createGatewayCatalog();
      await catalog.refresh({}, { baseURL: gateway.baseURL, apiKey: 'test-key' });
      const profile = baseProfile();
      profile.models.push({
        id: 'user-extra-model', name: 'User Extra', contextWindow: 8192, maxTokens: 1024, input: ['text'],
      });
      const fx = makeSettingsFixture({ profile });
      const before = t.readNuaaModelState(fx.ctx, catalog);
      equal(before.ok, true);
      equal(before.models.length, 21);
      equal(before.enabled.length, 19);
      equal(before.models.some((model) => model.id === 'gateway-new'), true);
      equal(before.models.find((model) => model.id === 'deepseek-flash').name, 'DeepSeek flash（最新1214版）');
      deepEqual(before.settings['gateway-new'], { contextWindow: 200000, maxTokens: 100000 });
      assert(before.models.every((model) => model.limits !== undefined), '每个模型都应有 limits');

      const saved = await t.saveNuaaModelState(fx.ctx, {
        enabled: [...t.NUAA_MODEL_IDS, 'gateway-new'],
        settings: { 'gateway-new': { contextWindow: 150000, maxTokens: 50000 } },
      }, 7, catalog);
      equal(saved.ok, true);
      equal(saved.enabled.includes('gateway-new'), true);
      deepEqual(saved.settings['gateway-new'], { contextWindow: 150000, maxTokens: 50000 });
      const stored = fx.models().find((model) => model.id === 'gateway-new');
      assert(stored !== undefined, '新模型应写入 DSH models');
      equal(stored.name, 'Gateway New');
      equal(stored.contextWindow, 150000);
      equal(stored.maxTokens, 50000);
      deepEqual(stored.input, ['text', 'image']);
      deepEqual(Object.keys(stored.reasoningEfforts), ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max']);
      equal(fx.models().find((model) => model.id === 'deepseek-flash').name, 'DeepSeek flash（最新1214版）',
        '保存时应把内置模型 name 更新为网关 display_name');
      assert(fx.models().some((model) => model.id === 'user-extra-model'), '用户自定义模型应保留');

      const unknown = await t.saveNuaaModelState(fx.ctx, { enabled: ['gateway-new'] }, 8);
      equal(unknown.ok, false);
      equal(unknown.error, 'UNKNOWN_MODEL', '未拉取目录时新模型仍应拒绝');
    } finally {
      await new Promise((resolve) => gateway.server.close(resolve));
    }
  });

  await check('设置锁 JSON 存储：整表校验、原子拒绝、跨实例载入与写失败上报', () => {
    const dir = mkdtempSync(join(tmpdir(), 'nuaa-locks-'));
    const file = join(dir, 'locks.json');
    try {
      let now = Date.parse('2026-12-17T00:00:00Z');
      const store = t.createFileModelLockStore(file);
      const book = t.createModelLockBook({ store, now: () => now });
      equal(book.snapshot().persistent, true);
      const replaced = book.replace(['deepseek-v4.1-flash', 'gateway-new', 'deepseek-v4.1-flash']);
      equal(replaced.ok, true);
      deepEqual(replaced.ids, ['deepseek-v4.1-flash', 'gateway-new']);
      equal(replaced.updatedAt, '2026-12-17T00:00:00.000Z');
      assert(existsSync(file), '应写入锁文件');
      const raw = JSON.parse(readFileSync(file, 'utf8'));
      equal(raw.version, 1);
      deepEqual(raw.ids, ['deepseek-v4.1-flash', 'gateway-new']);
      assert(!readFileSync(file, 'utf8').includes('sk-'), '锁文件不应含 Key');
      const named = book.replaceNames({
        'deepseek-flash': 'DeepSeek flash（最新1214版）',
        'gateway-new': 'Gateway New',
      });
      equal(named.ok, true);
      deepEqual(named.names, { 'deepseek-flash': 'DeepSeek flash（最新1214版）', 'gateway-new': 'Gateway New' });
      equal(named.namesUpdatedAt, '2026-12-17T00:00:00.000Z');
      const rawWithNames = JSON.parse(readFileSync(file, 'utf8'));
      deepEqual(rawWithNames.names, { 'deepseek-flash': 'DeepSeek flash（最新1214版）', 'gateway-new': 'Gateway New' });

      const loaded = t.createModelLockBook({ store: t.createFileModelLockStore(file) });
      deepEqual(loaded.snapshot().ids, ['deepseek-v4.1-flash', 'gateway-new']);
      deepEqual(loaded.snapshot().names, { 'deepseek-flash': 'DeepSeek flash（最新1214版）', 'gateway-new': 'Gateway New' });
      deepEqual(loaded.nameMap(), { 'deepseek-flash': 'DeepSeek flash（最新1214版）', 'gateway-new': 'Gateway New' });
      equal(book.replaceNames('bad').ok, false);

      const invalid = book.replace('not-an-array');
      equal(invalid.ok, false);
      equal(invalid.error, 'INVALID_LOCKS');
      deepEqual(book.snapshot().ids, ['deepseek-v4.1-flash', 'gateway-new'], '非法请求不应改变旧锁');
      equal(book.replace(['', 'x']).ok, false);
      equal(book.replace([1]).ok, false);

      const failing = t.createModelLockBook({
        store: { load() { return null; }, save() { throw new Error('disk denied'); } },
      });
      const failed = failing.replace(['deepseek-flash']);
      equal(failed.ok, true);
      assert(failed.lastStoreError.includes('disk denied'), '写失败应上报 lastStoreError');
      deepEqual(failed.ids, ['deepseek-flash']);

      writeFileSync(file, '{not-json', 'utf8');
      const corrupt = t.createModelLockBook({ store: t.createFileModelLockStore(file) });
      deepEqual(corrupt.snapshot().ids, [], '损坏文件应忽略并按空锁启动');
    } finally {
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await check('默认锁文件路径：DSH_PROFILE_DIR 优先、~/.dsh 回退、空白回退', () => {
    const file = t.MODEL_LOCK_STORE_FILE_NAME;
    equal(t.defaultModelLockStorePath({ DSH_PROFILE_DIR: '/tmp/profile' }, '/home/x'),
      join('/tmp/profile', file));
    equal(t.defaultModelLockStorePath({}, '/home/x'), join('/home/x', '.dsh', file));
    equal(t.defaultModelLockStorePath({ DSH_PROFILE_DIR: '   ' }, '/home/x'), join('/home/x', '.dsh', file));
    equal(t.defaultModelLockStorePath({}, ''), '');
  });

  await check('读取 DSH settings 时回填已保存模型名称，不覆盖锁文件或网关名称', () => {
    const profile = baseProfile();
    profile.models.find((model) => model.id === 'deepseek-flash').name = 'DeepSeek flash（最新1214版）';
    const fx = makeSettingsFixture({ profile });
    const catalog = t.createGatewayCatalog();
    const state = t.readNuaaModelState(fx.ctx, catalog);
    equal(state.models.find((model) => model.id === 'deepseek-flash').name, 'DeepSeek flash（最新1214版）');
    equal(state.models.find((model) => model.id === 'deepseek-flash').nameFromGateway, true,
      '从 DSH settings 回填的名称应视为已保存名称');

    const fromLock = t.createGatewayCatalog({ names: { 'deepseek-flash': 'Lock Name' } });
    const locked = t.readNuaaModelState(fx.ctx, fromLock);
    equal(locked.models.find((model) => model.id === 'deepseek-flash').name, 'Lock Name',
      '锁文件中的名称应优先于 DSH settings 旧名称');
    fromLock.seedNames({ 'deepseek-flash': 'Settings Name' });
    equal(fromLock.models().find((model) => model.id === 'deepseek-flash').name, 'Lock Name');

    const saved = t.createGatewayCatalog();
    t.readNuaaModelState(fx.ctx, saved);
    equal(saved.names()['deepseek-flash'], 'DeepSeek flash（最新1214版）');
  });

  await check('未配置 modelLockStorePath 时默认写入 DSH_PROFILE_DIR 并跨实例载入；false 仅内存', async () => {
    const gateway = await startGatewayServer();
    const dir = mkdtempSync(join(tmpdir(), 'nuaa-default-lock-'));
    const oldProfileDir = process.env.DSH_PROFILE_DIR;
    process.env.DSH_PROFILE_DIR = dir;
    try {
      const fx = makeSettingsFixture();
      const config = { baseURL: gateway.baseURL, apiKey: 'test-key' };
      const llm = { stream() { throw new Error('not used'); }, listProviders() { return []; } };
      const url = 'http://127.0.0.1/api/nuaa-gateway/models';
      const fixture = createHostFixture({ get: fx.ctx.get, config, defaultModelLockStore: true, llm });
      let response = await fixture.routes.get('/api/nuaa-gateway/models').fetch(new Request(url));
      let body = await response.json();
      equal(response.status, 200);
      equal(body.locks.persistent, true, '未显式配置路径时应默认启用本地持久化');

      response = await fixture.routes.get('/api/nuaa-gateway/models/fetch').fetch(
        new Request(url + '/fetch', { method: 'POST' }));
      body = await response.json();
      equal(response.status, 200);
      equal(body.ok, true);
      const file = join(dir, t.MODEL_LOCK_STORE_FILE_NAME);
      assert(existsSync(file), '拉取成功后应写入默认锁文件');
      equal(JSON.parse(readFileSync(file, 'utf8')).names['deepseek-flash'], 'DeepSeek flash（最新1214版）');

      const second = createHostFixture({ get: fx.ctx.get, config, defaultModelLockStore: true, llm });
      response = await second.routes.get('/api/nuaa-gateway/models').fetch(new Request(url));
      body = await response.json();
      equal(body.models.find((model) => model.id === 'deepseek-flash').name, 'DeepSeek flash（最新1214版）',
        '新 Host 实例应读取默认路径中的持久化名称');

      const memory = createHostFixture({
        get: fx.ctx.get,
        config: { baseURL: gateway.baseURL, apiKey: 'test-key', modelLockStorePath: false },
        llm,
      });
      response = await memory.routes.get('/api/nuaa-gateway/models/locks').fetch(new Request(url + '/locks'));
      body = await response.json();
      equal(body.persistent, false, 'modelLockStorePath: false 应保持仅内存');
    } finally {
      if (oldProfileDir === undefined) delete process.env.DSH_PROFILE_DIR;
      else process.env.DSH_PROFILE_DIR = oldProfileDir;
      await new Promise((resolve) => gateway.server.close(resolve));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await check('HTTP：/models/fetch、/models/locks 与 /models 响应带锁；插件 modelLockStorePath 跨实例持久化', async () => {
    const gateway = await startGatewayServer();
    const dir = mkdtempSync(join(tmpdir(), 'nuaa-lock-plugin-'));
    const lockPath = join(dir, 'locks.json');
    try {
      const fx = makeSettingsFixture();
      const config = { baseURL: gateway.baseURL, apiKey: 'test-key', modelLockStorePath: lockPath };
      const fixture = createHostFixture({
        get: fx.ctx.get,
        config,
        llm: { stream() { throw new Error('not used'); }, listProviders() { return []; } },
      });
      const url = 'http://127.0.0.1/api/nuaa-gateway/models';
      let response = await fixture.routes.get('/api/nuaa-gateway/models').fetch(new Request(url));
      let body = await response.json();
      equal(response.status, 200);
      deepEqual(body.locks.ids, []);
      equal(body.models.length, 19);

      response = await fixture.routes.get('/api/nuaa-gateway/models/fetch').fetch(new Request(url + '/fetch', { method: 'POST' }));
      body = await response.json();
      equal(response.status, 200);
      equal(body.ok, true);
      equal(body.models.length, 21);
      equal(body.summary.added.includes('gateway-new'), true);
      deepEqual(body.locks.ids, []);
      const lockWithNames = JSON.parse(readFileSync(lockPath, 'utf8'));
      equal(lockWithNames.names['deepseek-flash'], 'DeepSeek flash（最新1214版）', '拉取后应把名称写入锁 JSON 文件');

      response = await fixture.routes.get('/api/nuaa-gateway/models/locks').fetch(new Request(url + '/locks', {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ ids: ['deepseek-v4.1-flash', 'gateway-new'] }),
      }));
      body = await response.json();
      equal(response.status, 200);
      deepEqual(body.ids, ['deepseek-v4.1-flash', 'gateway-new']);

      response = await fixture.routes.get('/api/nuaa-gateway/models/locks').fetch(new Request(url + '/locks', {
        method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ nope: true }),
      }));
      equal(response.status, 400);
      equal((await response.json()).error, 'INVALID_LOCKS');

      response = await fixture.routes.get('/api/nuaa-gateway/models').fetch(new Request(url));
      body = await response.json();
      deepEqual(body.locks.ids, ['deepseek-v4.1-flash', 'gateway-new']);

      response = await fixture.routes.get('/api/nuaa-gateway/models').fetch(new Request(url, {
        method: 'POST', headers: { 'content-type': 'application/json' },
        body: JSON.stringify({
          enabled: [...t.NUAA_MODEL_IDS, 'gateway-new'], revision: 7,
          settings: { 'gateway-new': { contextWindow: 180000, maxTokens: 60000 } },
        }),
      }));
      body = await response.json();
      equal(response.status, 200);
      equal(body.ok, true);
      equal(fx.models().some((model) => model.id === 'gateway-new'), true);

      const second = createHostFixture({
        get: fx.ctx.get,
        config,
        llm: { stream() { throw new Error('not used'); }, listProviders() { return []; } },
      });
      response = await second.routes.get('/api/nuaa-gateway/models').fetch(new Request(url));
      body = await response.json();
      equal(body.models.find((model) => model.id === 'deepseek-flash').name, 'DeepSeek flash（最新1214版）',
        '新 Host 实例启动时应从锁文件读取持久化名称');
      response = await second.routes.get('/api/nuaa-gateway/models/locks').fetch(new Request(url + '/locks'));
      body = await response.json();
      deepEqual(body.ids, ['deepseek-v4.1-flash', 'gateway-new'], '新 Host 实例应载入锁文件');

      const failing = createHostFixture({
        get: fx.ctx.get,
        config: { baseURL: 'http://127.0.0.1:' + String(gateway.port) + '/error/v1', apiKey: 'test-key' },
        llm: { stream() { throw new Error('not used'); }, listProviders() { return []; } },
      });
      response = await failing.routes.get('/api/nuaa-gateway/models/fetch').fetch(new Request(url + '/fetch', { method: 'POST' }));
      equal(response.status, 502);
      equal((await response.json()).error, 'HTTP 483');
    } finally {
      await new Promise((resolve) => gateway.server.close(resolve));
      rmSync(dir, { recursive: true, force: true });
    }
  });

  await check('Client 目录合并与拉取设置：保留选择/草稿、新模型默认不勾选、锁定跳过、max>=context 钳制', () => {
    const currentModels = t.publicNuaaModels();
    const currentEnabled = ['deepseek-v4.1-flash', 'glm-5.3'];
    const currentDraft = {
      'deepseek-v4.1-flash': { contextWindow: '333333', maxTokens: '22222' },
      'glm-5.3': { contextWindow: '272144', maxTokens: '128000' },
    };
    const fetched = {
      models: currentModels.map((model) => {
        if (model.id === 'deepseek-v4.1-flash') {
          return {
            ...model,
            gateway: { contextWindow: 1000000, maxTokens: 384000, inputModalities: ['text', 'image'], missing: false },
          };
        }
        if (model.id === 'deepseek-flash') {
          return {
            ...model,
            name: 'DeepSeek flash（最新1214版）',
            gateway: { contextWindow: 1024000, maxTokens: 1024000, inputModalities: ['text', 'image'], missing: false },
          };
        }
        if (model.id === 'glm-5.3') {
          return { ...model, gateway: { contextWindow: 1000000, maxTokens: 128000, inputModalities: ['text'], missing: false } };
        }
        return model;
      }).concat([{
        id: 'gateway-new', name: 'Gateway New', vendor: 'acme', contextWindow: 200000, maxTokens: 100000,
        input: ['text', 'image'], reasoningEfforts: { ...t.NUAA_REASONING_EFFORTS }, source: 'gateway',
        gateway: { contextWindow: 200000, maxTokens: 100000, inputModalities: ['text', 'image'], missing: false },
        limits: { contextWindowMax: 200000, maxTokensMax: 100000 }, gatewayMissing: false,
      }]),
      enabled: ['deepseek-v4.1-flash'],
      settings: { 'gateway-new': { contextWindow: 180000, maxTokens: 60000 } },
    };
    const merged = clientPreferences.mergeCatalogState(currentModels, currentEnabled, currentDraft, fetched);
    deepEqual(merged.enabled, ['deepseek-v4.1-flash', 'glm-5.3']);
    equal(merged.models.length, 20);
    equal(merged.models.find((model) => model.id === 'deepseek-flash').name, 'DeepSeek flash（最新1214版）',
      '拉取后的模型列表应使用网关 display_name');
    deepEqual(merged.addedIds, ['gateway-new']);
    equal(merged.draft['deepseek-v4.1-flash'].contextWindow, '333333', '已有未保存草稿应保留');
    equal(merged.draft['gateway-new'].contextWindow, '180000', '已保存新模型应使用 Host 设置');
    equal(merged.draft['gateway-new'].maxTokens, '60000');

    const savedEnabled = clientPreferences.mergeCatalogState(currentModels, currentEnabled, currentDraft, {
      ...fetched,
      enabled: ['deepseek-v4.1-flash', 'gateway-new'],
    });
    assert(savedEnabled.enabled.includes('gateway-new'), 'Host settings 已存在的新模型应自动勾选');

    const applied = clientPreferences.applyFetchedSettings(
      currentDraft,
      merged.models,
      ['deepseek-v4.1-flash', 'deepseek-flash', 'glm-5.3', 'gateway-new', 'missing-model'],
      ['deepseek-v4.1-flash'],
    );
    equal(applied.applied, 3);
    equal(applied.skippedLocked, 1);
    equal(applied.skippedMissing, 1);
    equal(applied.clamped, 1);
    equal(applied.draft['deepseek-v4.1-flash'].contextWindow, '333333', '锁定模型不应被覆盖');
    equal(applied.draft['deepseek-v4.1-flash'].maxTokens, '22222');
    equal(applied.draft['deepseek-flash'].contextWindow, '1024000');
    equal(applied.draft['deepseek-flash'].maxTokens, '393216', 'max>=context 或超过网关硬顶应钳制');
    equal(applied.draft['glm-5.3'].contextWindow, '1000000');
    equal(applied.draft['glm-5.3'].maxTokens, '128000');
    equal(applied.draft['gateway-new'].contextWindow, '200000');
    equal(applied.draft['gateway-new'].maxTokens, '100000');

    deepEqual(clientPreferences.toggleLockId(['a'], 'b'), ['a', 'b']);
    deepEqual(clientPreferences.toggleLockId(['a', 'b'], 'a'), ['b']);
    deepEqual(clientPreferences.lockIdsFromSnapshot({ ids: ['a', 'b'] }), ['a', 'b']);
    equal(clientPreferences.lockMetaFromSnapshot({ persistent: true, lastStoreError: '', updatedAt: 'x' }).persistent, true);
  });

  await check('Client fetchGatewayCatalog / writeModelLocks 的路径、方法、载荷与错误响应', async () => {
    let sent = null;
    const fetched = await clientSettings.fetchGatewayCatalog(async (url, init) => {
      sent = { url, method: init.method, body: init.body, cache: init.cache };
      return { ok: true, status: 200, json: async () => ({ ok: true, models: [] }) };
    });
    equal(fetched.ok, true);
    equal(sent.url, '/api/nuaa-gateway/models/fetch');
    equal(sent.method, 'POST');
    equal(sent.cache, 'no-store');

    let lockSent = null;
    const locked = await clientSettings.writeModelLocks(['a', 'b'], async (url, init) => {
      lockSent = { url, method: init.method, payload: JSON.parse(init.body) };
      return { ok: true, status: 200, json: async () => ({ ok: true, ids: ['a', 'b'] }) };
    });
    equal(locked.ok, true);
    equal(lockSent.url, '/api/nuaa-gateway/models/locks');
    equal(lockSent.method, 'POST');
    deepEqual(lockSent.payload, { ids: ['a', 'b'] });

    const bad = await clientSettings.fetchGatewayCatalog(async () => ({
      ok: false, status: 502, json: async () => ({ ok: false, error: 'HTTP 483' }),
    }));
    equal(bad.ok, false);
    equal(bad.error, 'HTTP 483');
  });
}
