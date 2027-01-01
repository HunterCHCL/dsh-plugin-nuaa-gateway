// NUAA model catalog, settings-backed visibility, Host route, and Client helpers.
import { readFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import * as plugin from '../../index.js';
import { createHostFixture } from '../fixtures/host.mjs';

const t = plugin.__testing;
const require = createRequire(import.meta.url);
const clientModels = require('../../src/client/model-settings.cjs');
const clientPricing = require('../../src/client/model-pricing.cjs');
const clientPreferences = require('../../src/client/model-preferences.cjs');
const clientPicker = require('../../src/client/model-picker.cjs');

const LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];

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

/** A small in-memory SettingsForms fixture with the same shape as DSH 0.3.0-rc.2 / 0.4.0-alpha.1. */
function makeSettingsFixture(options = {}) {
  const ns = options.ns || 'llm-pi-ai';
  const settingsPath = options.settingsPath === undefined ? ['providers', 'nuaa'] : options.settingsPath;
  const profile = options.profile || baseProfile();
  const root = settingsPath.length === 0 ? clone(profile) : { providers: { nuaa: clone(profile) } };
  let revision = options.revision === undefined ? 7 : options.revision;
  const calls = [];
  const settings = {
    writable: options.writable === undefined ? true : options.writable,
    describe() {
      return [
        { ns: 'some-other', revision: 0, value: {} },
        { ns, revision, value: clone(root) },
      ];
    },
    async mutate(requestedNs, ops, expected) {
      calls.push({ ns: requestedNs, ops: clone(ops), expected });
      if (options.throwOnMutate !== undefined) throw options.throwOnMutate;
      if (requestedNs !== ns) throw new Error('unexpected settings namespace ' + requestedNs);
      if (expected !== undefined && expected !== revision) {
        const conflict = new Error('settings conflict');
        conflict.code = 'SETTINGS_CONFLICT';
        conflict.expected = expected;
        conflict.actual = revision;
        throw conflict;
      }
      for (const op of ops) {
        if (op.op === 'set') setAt(root, op.path, op.value);
      }
      revision += 1;
    },
  };
  const directory = [{ provider: 'nuaa', settingsNs: ns, settingsPath }];
  const ctx = {
    get(name) { return name === 'settings' ? settings : undefined; },
    llm: { listConfigurableProviders() { return directory; } },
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

export async function run({ check, equal, assert, deepEqual }) {
  await check('19 个 NUAA 模型目录：唯一 id/名称、安全容量（4 个 1.02M 例外）、文本图片模态与 7 档推理', () => {
    equal(t.NUAA_MODELS.length, 19);
    equal(new Set(t.NUAA_MODELS.map(model => model.id)).size, 19, 'id 应唯一');
    equal(new Set(t.NUAA_MODELS.map(model => model.name)).size, 19, '展示名应唯一');
    assert(t.NUAA_MODEL_IDS.includes('deepseek-v4.1-flash'), '默认模型缺失');
    equal(t.NUAA_DEFAULT_REASONING, 'high');
    deepEqual([...t.NUAA_LARGE_CONTEXT_MODEL_IDS].sort(), [
      'deepseek-flash',
      'deepseek-v4-pro-0813',
      'deepseek/deepseek-v4-pro-0813',
      'deepseek/deepseek-v4.1-flash',
    ].sort(), '1.02M 例外集合');
    for (const model of t.NUAA_MODELS) {
      const wide = t.NUAA_LARGE_CONTEXT_MODEL_IDS.includes(model.id);
      assert(model.contextWindow <= (wide ? t.GATEWAY_LARGE_CONTEXT_LIMIT : t.GATEWAY_TOTAL_LIMIT),
        model.id + ' contextWindow 超上限');
      assert(model.maxTokens <= t.GATEWAY_OUTPUT_TOKEN_CAP, model.id + ' maxTokens 超上限');
      assert(model.contextWindow > model.maxTokens, model.id + ' 必须给输入留余量');
      assert(model.input.includes('text'), model.id + ' 缺 text');
      assert(model.input.every(entry => entry === 'text' || entry === 'image'), model.id + ' 含 DSH 不支持的模态');
      deepEqual(Object.keys(model.reasoningEfforts), LEVELS, model.id + ' 档位');
      equal(model.reasoningEfforts.off, null, model.id + ' off');
    }
    for (const id of t.NUAA_LARGE_CONTEXT_MODEL_IDS) {
      const model = t.NUAA_MODELS.find(entry => entry.id === id);
      assert(model !== undefined, id + ' 缺失');
      equal(model.contextWindow, 1024000, id + ' contextWindow');
      equal(model.maxTokens, 131072, id + ' maxTokens 不应跟随 contextWindow 放宽');
    }
    const flash = t.NUAA_MODELS.find(model => model.id === 'deepseek-v4.1-flash');
    equal(flash.contextWindow, 272144);
    equal(flash.maxTokens, 131072);
    assert(flash.input.includes('image'));
    const code = t.NUAA_MODELS.find(model => model.id === 'kimi-k2.7-code-highspeed');
    equal(code.contextWindow, 256000, '不得突破模型标称上下文');
    equal(code.maxTokens, 131072);
    const preview = t.NUAA_MODELS.find(model => model.id === 'step-5-preview');
    equal(preview.maxTokens, 64000, '不得突破模型标称输出');
  });

  await check('从 DSH settings 读取当前暴露范围（默认全选，支持 provider 行独立配置）', () => {
    const all = makeSettingsFixture();
    const state = t.readNuaaModelState(all.ctx);
    equal(state.ok, true);
    equal(state.models.length, 19);
    equal(state.enabled.length, 19);
    equal(state.revision, 7);
    equal(state.writable, true);

    const only = makeSettingsFixture({
      profile: { ...baseProfile(), models: ['deepseek-v4.1-flash', 'glm-5.3'].map(id => t.nuaaModelConfig(t.NUAA_MODELS.find(model => model.id === id))) },
    });
    deepEqual(t.readNuaaModelState(only.ctx).enabled, ['deepseek-v4.1-flash', 'glm-5.3']);

    const row = makeSettingsFixture({ ns: 'nuaa-provider-row', settingsPath: [], profile: baseProfile() });
    const rowState = t.readNuaaModelState(row.ctx);
    equal(rowState.ok, true);
    equal(rowState.enabled.length, 19);
  });

  await check('保存选择走 settings.mutate 路径、更新 revision 并可重新启用全部模型', async () => {
    const fx = makeSettingsFixture();
    const picked = ['deepseek-v4.1-flash', 'glm-5.3'];
    const first = await t.saveNuaaModelSelection(fx.ctx, picked, 7);
    equal(first.ok, true);
    deepEqual(first.enabled, picked);
    equal(first.revision, 8);
    equal(fx.calls.length, 1);
    equal(fx.calls[0].ns, 'llm-pi-ai');
    equal(fx.calls[0].expected, 7);
    equal(fx.calls[0].ops.length, 1);
    equal(fx.calls[0].ops[0].op, 'set');
    deepEqual(fx.calls[0].ops[0].path, ['providers', 'nuaa', 'models']);
    equal(fx.models().length, 2);
    equal(fx.models()[0].id, 'deepseek-v4.1-flash');

    const second = await t.saveNuaaModelSelection(fx.ctx, t.NUAA_MODEL_IDS, 8);
    equal(second.ok, true);
    equal(second.revision, 9);
    equal(fx.models().length, 19);
    deepEqual(fx.models(), t.NUAA_MODELS.map(t.nuaaModelConfig));

    const row = makeSettingsFixture({ ns: 'nuaa-provider-row', settingsPath: [], profile: baseProfile() });
    const rowSaved = await t.saveNuaaModelSelection(row.ctx, ['deepseek-flash'], 7);
    equal(rowSaved.ok, true);
    deepEqual(row.calls[0].ops[0].path, ['models']);
  });

  await check('保存保留已有模型字段与用户自定义模型，重新启用的模型用规范配置补齐', async () => {
    const profile = baseProfile();
    profile.models[0] = { ...profile.models[0], name: 'My Custom Flash', maxTokens: 12345 };
    profile.models.push({
      id: 'user-extra-model', name: 'User Extra', contextWindow: 8192, maxTokens: 1024, input: ['text'],
    });
    const fx = makeSettingsFixture({ profile });
    const picked = ['deepseek-v4.1-flash', 'glm-5.3'];
    const saved = await t.saveNuaaModelSelection(fx.ctx, picked, 7);
    equal(saved.ok, true);
    const after = fx.models();
    equal(after.length, 3, '2 个选中的规范模型 + 1 个自定义模型');
    equal(after[0].id, 'deepseek-v4.1-flash');
    equal(after[0].name, 'My Custom Flash', '已有模型的自定义字段应保留');
    equal(after[0].maxTokens, 12345);
    assert(after.some(model => model.id === 'user-extra-model'), '自定义模型应保留');
    assert(after.some(model => model.id === 'glm-5.3'));
    assert(!after.some(model => model.id === 'deepseek-flash'), '未选中的规范模型不写入');
  });

  await check('空选择、重复/未知 id、过期 revision 和缺失设置都有明确错误', async () => {
    const fx = makeSettingsFixture();
    const empty = await t.saveNuaaModelSelection(fx.ctx, [], 7);
    equal(empty.ok, false);
    equal(empty.error, 'EMPTY_SELECTION');
    const duplicate = await t.saveNuaaModelSelection(fx.ctx, ['deepseek-flash', 'deepseek-flash'], 7);
    equal(duplicate.error, 'INVALID_SELECTION');
    const unknown = await t.saveNuaaModelSelection(fx.ctx, ['no-such-model'], 7);
    equal(unknown.error, 'UNKNOWN_MODEL');
    const stale = await t.saveNuaaModelSelection(fx.ctx, ['deepseek-flash'], 1);
    equal(stale.ok, false);
    equal(stale.error, 'STALE');
    equal(stale.enabled.length, 19, 'stale 响应应带上当前状态');
    equal(fx.calls.length, 0, '无效/过期选择不能写 settings');

    const missing = t.readNuaaModelState({ get() { return undefined; } });
    equal(missing.ok, false);
    equal(missing.error, 'SETTINGS_UNAVAILABLE');
    const missingSave = await t.saveNuaaModelSelection({ get() { return undefined; } }, ['deepseek-flash']);
    equal(missingSave.error, 'SETTINGS_UNAVAILABLE');
    const noProviderSettings = {
      writable: true,
      describe() { return [{ ns: 'llm-pi-ai', revision: 1, value: { providers: {} } }]; },
    };
    const noProviderCtx = { get(name) { return name === 'settings' ? noProviderSettings : undefined; } };
    equal(t.readNuaaModelState(noProviderCtx).error, 'PROVIDER_NOT_FOUND');

    const conflict = makeSettingsFixture({
      throwOnMutate: Object.assign(new Error('changed'), { code: 'SETTINGS_CONFLICT' }),
    });
    equal((await t.saveNuaaModelSelection(conflict.ctx, ['deepseek-flash'], 7)).error, 'STALE');
    const failed = makeSettingsFixture({ throwOnMutate: new Error('disk denied') });
    const failedResult = await t.saveNuaaModelSelection(failed.ctx, ['deepseek-flash'], 7);
    equal(failedResult.error, 'SAVE_FAILED');
    assert(failedResult.message.includes('disk denied')); 
  });

  await check('/api/nuaa-gateway/models GET/POST 与状态码', async () => {
    const fx = makeSettingsFixture();
    const fixture = createHostFixture({
      get: fx.ctx.get,
      llm: {
        stream() { throw new Error('not used'); },
        listProviders() { return []; },
      },
    });
    const route = fixture.routes.get('/api/nuaa-gateway/models');
    assert(route !== undefined, '缺少 models 路由');
    equal(route.methods.join(','), 'GET,POST');
    equal(route.requestBody, 'buffered');
    const url = 'http://127.0.0.1/api/nuaa-gateway/models';

    let response = await route.fetch(new Request(url, { method: 'GET' }));
    equal(response.status, 200);
    let body = await response.json();
    equal(body.ok, true);
    equal(body.models.length, 19);
    equal(body.enabled.length, 19);
    equal(body.revision, 7);

    response = await route.fetch(new Request(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: ['deepseek-flash'], revision: 7 }),
    }));
    equal(response.status, 200);
    body = await response.json();
    equal(body.ok, true);
    deepEqual(body.enabled, ['deepseek-flash']);
    equal(fx.models().length, 1);

    response = await route.fetch(new Request(url, {
      method: 'POST', headers: { 'content-type': 'application/json' }, body: 'not json',
    }));
    equal(response.status, 400);

    response = await route.fetch(new Request(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: [] }),
    }));
    equal(response.status, 400);
    equal((await response.json()).error, 'EMPTY_SELECTION');

    response = await route.fetch(new Request(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: ['deepseek-v4.1-flash'], revision: 7 }),
    }));
    equal(response.status, 409);
    body = await response.json();
    equal(body.error, 'STALE');
    deepEqual(body.enabled, ['deepseek-flash']);
  });

  await check('Client 模型分组、筛选、切换与事件辅助', async () => {
    const groups = clientModels.groupModelsByVendor(t.NUAA_MODELS);
    equal(groups.length, 7);
    equal(groups[0].vendor, 'deepseek');
    equal(groups[0].models.length, 5);
    equal(groups.reduce((sum, group) => sum + group.models.length, 0), 19);
    deepEqual(clientModels.filterModels(t.NUAA_MODELS, 'v4.1').map(model => model.id),
      ['deepseek-v4.1-flash', 'deepseek/deepseek-v4.1-flash']);
    equal(clientModels.filterModels(t.NUAA_MODELS, 'kimi').length, 3);
    equal(clientModels.filterModels(t.NUAA_MODELS, '   ').length, 19);
    deepEqual(clientModels.toggleModelId(['a', 'c'], 'b', true, ['a', 'b', 'c']), ['a', 'b', 'c']);
    deepEqual(clientModels.toggleModelId(['a', 'b', 'c'], 'b', false, ['a', 'b', 'c']), ['a', 'c']);

    const oldWindow = globalThis.window;
    let target = null;
    const events = [];
    globalThis.window = { dispatchEvent(event) { events.push(event.type); return true; } };
    try {
      const button = { focus() {} };
      equal(clientModels.openModelPicker(button), true);
      target = clientModels.takePendingReturnFocus();
      assert(target === button, '应记住返回焦点');
      clientModels.notifyModelsChanged();
      assert(events.includes('nuaa-gateway:open-models'), '缺少打开事件');
      assert(events.includes('nuaa-gateway:models-changed'), '缺少状态变更事件');
      equal(clientModels.takePendingReturnFocus(), null, '焦点目标只能领取一次');
    } finally {
      if (oldWindow === undefined) delete globalThis.window;
      else globalThis.window = oldWindow;
    }

    let sent = null;
    const body = await clientModels.writeModelState(['deepseek-flash'], 7, async (url, init) => {
      sent = { url, method: init.method, payload: JSON.parse(init.body) };
      return { ok: true, status: 200, json: async () => ({ ok: true, enabled: ['deepseek-flash'], revision: 8 }) };
    });
    equal(body.ok, true);
    equal(sent.url, '/api/nuaa-gateway/models');
    equal(sent.method, 'POST');
    deepEqual(sent.payload, { enabled: ['deepseek-flash'], revision: 7 });
  });

  await check('本地计价快照覆盖 19 个模型，并按基准公式估算 CNY', () => {
    const pricing = t.publicNuaaPricing();
    equal(pricing.capturedAt, t.NUAA_PRICING_CAPTURED_AT);
    equal(pricing.currency, 'CNY');
    equal(pricing.unitTokens, t.NUAA_PRICING_UNIT_TOKENS);
    equal(pricing.unitTokens, 1000000);
    deepEqual(pricing.items.map((item) => item.id), [...t.NUAA_MODEL_IDS]);
    for (const item of pricing.items) {
      assert(Number.isFinite(item.inputPrice) && item.inputPrice > 0, item.id + ' inputPrice');
      assert(Number.isFinite(item.outputPrice) && item.outputPrice > 0, item.id + ' outputPrice');
      assert(Number.isFinite(item.cacheReadPrice) && item.cacheReadPrice >= 0, item.id + ' cacheReadPrice');
    }
    const flash = t.nuaaPricingFor('deepseek-v4.1-flash');
    equal(flash.inputPrice, 1);
    equal(flash.outputPrice, 4);
    equal(flash.cacheReadPrice, 0.02);
    equal(flash.cacheWritePrice, null);
    deepEqual(flash.schedule, [
      { days: [1, 2, 3, 4, 5], start: '09:00', end: '12:00', factor: 2 },
      { days: [1, 2, 3, 4, 5], start: '14:00', end: '18:00', factor: 2 },
    ]);
    const first = t.estimateNuaaCost('deepseek-v4.1-flash', { input: 7, output: 1 });
    assert(Math.abs(first - 0.000011) < 1e-12, '7+1 应为 0.000011');
    const second = t.estimateNuaaCost('deepseek-v4.1-flash', { input: 66, output: 74 });
    assert(Math.abs(second - 0.000362) < 1e-12, '66+74 应为 0.000362');
    const cached = t.estimateNuaaCost('deepseek-v4.1-flash', { cacheRead: 1000000 });
    assert(Math.abs(cached - 0.02) < 1e-12, '缓存读取价 0.02/M');
    const full = t.estimateNuaaCost('deepseek-v4.1-flash', { input: 1000000, output: 1000000 });
    assert(Math.abs(full - 5) < 1e-12, '1M 输入 + 1M 输出应为 5 元');
    assert(Math.abs(t.estimateNuaaCost('deepseek-v4.1-flash', { input: 1000000, output: 1000000 }, 2) - 10) < 1e-12,
      '倍率应乘到基准费用上');
    equal(t.estimateNuaaCost('missing-model', { input: 1 }), null);
    const changed = flash.schedule[0].days;
    changed.push(6);
    deepEqual(t.nuaaPricingFor('deepseek-v4.1-flash').schedule[0].days, [1, 2, 3, 4, 5],
      '快照读取应返回独立副本');
  });

  await check('模型设置状态返回默认思考档位、当前上限、价格与逐模型 limits', () => {
    const base = t.readNuaaModelState(makeSettingsFixture().ctx);
    equal(base.ok, true);
    equal(base.reasoning, 'high');
    equal(Object.keys(base.settings).length, 19);
    deepEqual(base.settings['deepseek-v4.1-flash'], { contextWindow: 272144, maxTokens: 131072 });
    deepEqual(base.settings['glm-5.3'], { contextWindow: 272144, maxTokens: 128000 });
    equal(base.models.length, 19);
    equal(base.models[0].limits.contextWindowMax, 1000000);
    equal(base.models[0].limits.maxTokensMax, 384000);
    equal(base.pricing.items.length, 19);
    assert(typeof base.pricing.note === 'string' && base.pricing.note.includes('基准价'), '应说明基准价边界');

    const profile = baseProfile();
    profile.models[0].contextWindow = 333333;
    profile.models[0].maxTokens = 22222;
    const custom = t.readNuaaModelState(makeSettingsFixture({ profile }).ctx);
    deepEqual(custom.settings['deepseek-v4.1-flash'], { contextWindow: 333333, maxTokens: 22222 });
  });

  await check('maxTokens 硬顶 393216：模型 limits 收紧并拒绝保存超限设置', async () => {
    equal(t.GATEWAY_MAX_COMPLETION_TOKENS, 393216);
    equal(t.NUAA_MODEL_LIMITS['deepseek-flash'].maxTokensMax, 393216);
    equal(t.NUAA_MODEL_LIMITS['deepseek-v4.1-flash'].maxTokensMax, 384000);
    equal(t.NUAA_MODEL_LIMITS['minimax-m4'].maxTokensMax, 256000);
    equal(t.NUAA_MODEL_LIMITS['step-5-preview'].maxTokensMax, 64000);

    const fx = makeSettingsFixture();
    const rejected = await t.saveNuaaModelState(fx.ctx, {
      enabled: ['deepseek-flash'],
      settings: { 'deepseek-flash': { maxTokens: 393217 } },
    }, 7);
    equal(rejected.ok, false);
    equal(rejected.error, 'MAX_TOKENS_TOO_LARGE');
    equal(rejected.limit, 393216);
    equal(fx.calls.length, 0, '超限设置不能写入 settings');
  });

  await check('启动修复：自动钳制已保存的 1023999 等超限 maxTokens，保留其它字段且可重复执行', async () => {
    const profile = baseProfile();
    const flash = profile.models.find((model) => model.id === 'deepseek-flash');
    flash.contextWindow = 1024000;
    flash.maxTokens = 1023999;
    flash.name = 'DeepSeek flash（最新1214版）';
    profile.models.push({
      id: 'gateway-low-context', name: 'Low Context', contextWindow: 300000, maxTokens: 400000,
      input: ['text'],
    });
    const fx = makeSettingsFixture({ profile });
    const repaired = await t.repairNuaaModelMaxTokens(fx.ctx);
    equal(repaired.ok, true);
    equal(repaired.changed, 2);
    equal(fx.calls.length, 1);
    const storedFlash = fx.models().find((model) => model.id === 'deepseek-flash');
    equal(storedFlash.maxTokens, 393216);
    equal(storedFlash.contextWindow, 1024000);
    equal(storedFlash.name, 'DeepSeek flash（最新1214版）');
    const storedLow = fx.models().find((model) => model.id === 'gateway-low-context');
    equal(storedLow.maxTokens, 299999, '还必须小于上下文');
    const again = await t.repairNuaaModelMaxTokens(fx.ctx);
    equal(again.ok, true);
    equal(again.changed, 0);
    equal(fx.calls.length, 1, '没有变化时不应再次写入');

    const readOnly = makeSettingsFixture({ profile, writable: false });
    const skipped = await t.repairNuaaModelMaxTokens(readOnly.ctx);
    equal(skipped.ok, false);
    equal(skipped.error, 'READ_ONLY');
    equal(readOnly.calls.length, 0);
  });

  await check('插件 apply 同步返回且不在启动期间写 settings，启动后延迟修复超限值', async () => {
    const profile = baseProfile();
    profile.models.find((model) => model.id === 'deepseek-flash').maxTokens = 1023999;
    const fx = makeSettingsFixture({ profile });
    const fixture = createHostFixture({
      get: fx.ctx.get,
      llm: { stream() { throw new Error('not used'); }, listProviders() { return []; } },
    });
    equal(plugin.apply.constructor.name, 'Function', 'apply 不能是 async（禁止在启动关键路径 await）');
    equal(fixture.applied, undefined, 'apply 不得返回 Promise 阻塞 loader 等待');
    equal(fx.calls.length, 0, 'apply 期间不得调用 settings.mutate');
    assert(t.STARTUP_REPAIR_DELAY_MS > 0, '启动修复应延迟到 apply 返回之后');
    const deadline = Date.now() + t.STARTUP_REPAIR_DELAY_MS + 3000;
    while (fx.calls.length === 0 && Date.now() < deadline) {
      await new Promise((resolve) => setTimeout(resolve, 25));
    }
    equal(fx.calls.length, 1, '延迟定时器应在启动后触发一次修复');
    equal(fx.models().find((model) => model.id === 'deepseek-flash').maxTokens, 393216);
    deepEqual(fixture.streamHookOptions, { prepend: true });
  });

  await check('启动修复定时器可取消，取消后不写入 settings', async () => {
    const profile = baseProfile();
    profile.models.find((model) => model.id === 'deepseek-flash').maxTokens = 1023999;
    const fx = makeSettingsFixture({ profile });
    const cancel = t.scheduleNuaaModelMaxTokenRepair(fx.ctx, { delayMs: 20 });
    equal(typeof cancel, 'function');
    cancel();
    await new Promise((resolve) => setTimeout(resolve, 80));
    equal(fx.calls.length, 0, '已取消的启动修复不得写入 settings');
  });

  await check('静态守卫：plugin.apply 同步且不在启动路径直接等待 settings 写入', () => {
    const source = readFileSync(new URL('../../src/host/plugin.js', import.meta.url), 'utf8');
    assert(!/export\s+async\s+function\s+apply\b/.test(source), 'apply 不得为 async');
    assert(!/await\s+repairNuaaModelMaxTokens/.test(source), 'apply 不得等待启动修复写入');
    assert(!/settings\.mutate\s*\(/.test(source), 'apply 内不得直接写 settings');
    assert(source.includes('scheduleNuaaModelMaxTokenRepair(ctx)'), 'apply 应经 scheduleNuaaModelMaxTokenRepair 延迟修复');
  });

  await check('llm/stream 对未修复的超限 maxTokens 递归钳制并保留原请求对象', async () => {
    const fixture = createHostFixture({});
    const seen = [];
    let finalStreamCalls = 0;
    const finalStream = async function* () {
      finalStreamCalls += 1;
      yield { type: 'finish', reason: { kind: 'stop' } };
    };
    fixture.llm.stream = (options) => {
      seen.push(options);
      return fixture.streamHook(options, () => finalStream());
    };
    const original = Object.freeze({
      provider: 'nuaa', model: 'deepseek-flash', maxTokens: 1023999, messages: [],
      signal: new AbortController().signal,
    });
    const chunks = [];
    for await (const chunk of fixture.streamHook(original, () => {
      throw new Error('outer next must not be used for a clamped request');
    })) chunks.push(chunk);
    equal(seen.length, 1, '应通过 ctx.llm.stream 重新进入 waterfall 一次');
    equal(seen[0].maxTokens, 393216);
    equal(seen[0].__nuaaClamped, true);
    equal(original.maxTokens, 1023999, '原始冻结请求不能被修改');
    equal(finalStreamCalls, 1);
    equal(chunks.length, 1);

    const safe = Object.freeze({
      provider: 'nuaa', model: 'deepseek-flash', maxTokens: 393216, messages: [],
    });
    let safeChunks = 0;
    for await (const chunk of fixture.streamHook(safe, () => finalStream())) {
      if (chunk !== undefined) safeChunks += 1;
    }
    equal(seen.length, 1, '未超限请求不应再次进入 ctx.llm.stream');
    equal(safeChunks, 1);
  });

  await check('保存逐模型上限与默认思考档位，保留字段并支持 provider-row 路径', async () => {
    const profile = baseProfile();
    profile.models[0] = { ...profile.models[0], name: 'My Custom Flash' };
    profile.models.push({
      id: 'user-extra-model', name: 'User Extra', contextWindow: 8192, maxTokens: 1024, input: ['text'],
    });
    const fx = makeSettingsFixture({ profile });
    const saved = await t.saveNuaaModelState(fx.ctx, {
      enabled: t.NUAA_MODEL_IDS,
      reasoning: 'low',
      settings: {
        'deepseek-v4.1-flash': { contextWindow: 512000, maxTokens: 64000 },
        'glm-5.3': { maxTokens: 32768 },
      },
    }, 7);
    equal(saved.ok, true);
    equal(saved.revision, 8);
    equal(saved.reasoning, 'low');
    equal(saved.settings['deepseek-v4.1-flash'].contextWindow, 512000);
    equal(saved.settings['deepseek-v4.1-flash'].maxTokens, 64000);
    equal(fx.calls[0].ops.length, 2);
    deepEqual(fx.calls[0].ops[0].path, ['providers', 'nuaa', 'models']);
    deepEqual(fx.calls[0].ops[1], { op: 'set', path: ['providers', 'nuaa', 'reasoning'], value: 'low' });
    const flash = fx.models().find((model) => model.id === 'deepseek-v4.1-flash');
    equal(flash.name, 'My Custom Flash', '手工 name 字段应保留');
    equal(flash.contextWindow, 512000);
    equal(flash.maxTokens, 64000);
    equal(flash.reasoningEfforts.high, 'high', 'reasoningEfforts 应保留');
    const glm = fx.models().find((model) => model.id === 'glm-5.3');
    equal(glm.contextWindow, 272144, '未提供的 contextWindow 应保持原值');
    equal(glm.maxTokens, 32768);
    assert(fx.models().some((model) => model.id === 'user-extra-model'), '自定义模型应保留');
    equal(fx.profile().reasoning, 'low');

    const row = makeSettingsFixture({ ns: 'nuaa-provider-row', settingsPath: [], profile: baseProfile() });
    const rowSaved = await t.saveNuaaModelState(row.ctx, {
      enabled: ['deepseek-v4.1-flash'],
      reasoning: 'max',
      settings: { 'deepseek-v4.1-flash': { contextWindow: 300000, maxTokens: 50000 } },
    }, 7);
    equal(rowSaved.ok, true);
    deepEqual(row.calls[0].ops[0].path, ['models']);
    deepEqual(row.calls[0].ops[1].path, ['reasoning']);
    equal(row.profile().models[0].contextWindow, 300000);
    equal(row.profile().reasoning, 'max');
  });

  await check('逐模型设置和默认思考档位的非法值全部拒绝且不写 settings', async () => {
    const fx = makeSettingsFixture();
    const onlyFlash = ['deepseek-v4.1-flash'];
    const cases = [
      ['INVALID_SETTINGS', { enabled: onlyFlash, settings: 'bad' }],
      ['INVALID_SETTINGS', { enabled: onlyFlash, settings: null }],
      ['INVALID_SETTINGS', { enabled: onlyFlash, settings: { 'deepseek-v4.1-flash': 5 } }],
      ['INVALID_SETTINGS', { enabled: onlyFlash, settings: { 'deepseek-v4.1-flash': { bogus: 1 } } }],
      ['UNKNOWN_MODEL', { enabled: onlyFlash, settings: { 'no-such-model': { contextWindow: 1000 } } }],
      ['MODEL_NOT_ENABLED', { enabled: onlyFlash, settings: { 'glm-5.3': { maxTokens: 1000 } } }],
      ['INVALID_CONTEXT_WINDOW', { enabled: onlyFlash, settings: { 'deepseek-v4.1-flash': { contextWindow: 0 } } }],
      ['INVALID_MAX_TOKENS', { enabled: onlyFlash, settings: { 'deepseek-v4.1-flash': { maxTokens: 1.5 } } }],
      ['CONTEXT_WINDOW_TOO_LARGE', { enabled: onlyFlash, settings: { 'deepseek-v4.1-flash': { contextWindow: 1000001, maxTokens: 1000 } } }],
      ['MAX_TOKENS_TOO_LARGE', { enabled: onlyFlash, settings: { 'deepseek-v4.1-flash': { contextWindow: 1000000, maxTokens: 384001 } } }],
      ['MAX_TOKENS_EXCEEDS_CONTEXT', { enabled: onlyFlash, settings: { 'deepseek-v4.1-flash': { contextWindow: 1000, maxTokens: 1000 } } }],
      ['INVALID_REASONING', { enabled: onlyFlash, reasoning: 'ultra' }],
    ];
    for (const [expected, request] of cases) {
      const result = await t.saveNuaaModelState(fx.ctx, request, 7);
      equal(result.ok, false, expected);
      equal(result.error, expected, JSON.stringify(request));
    }
    equal(fx.calls.length, 0, '非法请求不能调用 settings.mutate');
    equal(fx.revision(), 7);
  });

  await check('models 路由的 POST 可原子保存设置与默认档位，非法请求返回 400', async () => {
    const fx = makeSettingsFixture();
    const fixture = createHostFixture({
      get: fx.ctx.get,
      llm: { stream() { throw new Error('not used'); }, listProviders() { return []; } },
    });
    const route = fixture.routes.get('/api/nuaa-gateway/models');
    const url = 'http://127.0.0.1/api/nuaa-gateway/models';
    let response = await route.fetch(new Request(url));
    let body = await response.json();
    equal(body.reasoning, 'high');
    equal(body.settings['deepseek-v4.1-flash'].contextWindow, 272144);
    equal(body.pricing.items.length, 19);

    response = await route.fetch(new Request(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({
        enabled: t.NUAA_MODEL_IDS,
        revision: 7,
        reasoning: 'max',
        settings: { 'deepseek-v4.1-flash': { contextWindow: 300000, maxTokens: 90000 } },
      }),
    }));
    equal(response.status, 200);
    body = await response.json();
    equal(body.ok, true);
    equal(body.reasoning, 'max');
    equal(body.settings['deepseek-v4.1-flash'].contextWindow, 300000);
    equal(fx.profile().reasoning, 'max');
    equal(fx.models()[0].contextWindow, 300000);
    equal(fx.revision(), 8);

    response = await route.fetch(new Request(url, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ enabled: ['deepseek-v4.1-flash'], revision: 8, reasoning: 'ultra' }),
    }));
    equal(response.status, 400);
    equal((await response.json()).error, 'INVALID_REASONING');
    equal(fx.revision(), 8, '非法请求不应写入');
  });

  await check('Client 计价辅助、设置草稿校验、三标签元数据与配置写入', async () => {
    const pricing = t.publicNuaaPricing();
    const flash = pricing.items.find((item) => item.id === 'deepseek-v4.1-flash');
    equal(clientPricing.priceDigit(null), '—');
    equal(clientPricing.priceDigit(0.02), '0.02');
    assert(clientPricing.scheduleLabel(flash.schedule).includes('工作日 09:00–12:00 ×2'), '应显示高峰时段');
    equal(clientPricing.DEFAULT_PRICE_MODEL, 'deepseek-v4.1-flash');

    const models = t.readNuaaModelState(makeSettingsFixture().ctx).models;
    const draft = clientPreferences.settingsDraft(models, {
      'deepseek-v4.1-flash': { contextWindow: 300000, maxTokens: 77777 },
    });
    equal(draft['deepseek-v4.1-flash'].contextWindow, '300000');
    equal(draft['deepseek-v4.1-flash'].maxTokens, '77777');
    equal(draft['glm-5.3'].maxTokens, '128000');
    const good = clientPreferences.validateSettingsDraft(draft, models, t.NUAA_MODEL_IDS);
    equal(good.ok, true);
    equal(good.values['deepseek-v4.1-flash'].maxTokens, 77777);
    const tooSmall = clientPreferences.validateSettingsDraft({
      ...draft, 'deepseek-v4.1-flash': { contextWindow: '1000', maxTokens: '1000' },
    }, models, t.NUAA_MODEL_IDS);
    equal(tooSmall.ok, false);
    assert(tooSmall.errors['deepseek-v4.1-flash'].maxTokens.includes('小于'));
    const aboveLimit = clientPreferences.validateSettingsDraft({
      ...draft, 'deepseek-v4.1-flash': { contextWindow: '1000001', maxTokens: '1000' },
    }, models, t.NUAA_MODEL_IDS);
    equal(aboveLimit.ok, false);
    assert(typeof aboveLimit.errors['deepseek-v4.1-flash'].contextWindow === 'string');
    const reset = clientPreferences.resetSettingsDraft(draft, models, ['deepseek-v4.1-flash']);
    equal(reset['deepseek-v4.1-flash'].contextWindow, '272144');
    equal(reset['deepseek-v4.1-flash'].maxTokens, '131072');
    deepEqual(clientPicker.DIALOG_TABS.map((entry) => entry.label), ['模型选择', '模型计价', '模型设置']);
    deepEqual(clientPicker.DIALOG_TABS.map((entry) => entry.id), ['models', 'pricing', 'settings']);

    let configSent = null;
    const written = await clientModels.writeModelConfig({
      enabled: ['deepseek-flash'], revision: 11, reasoning: 'low',
      settings: { 'deepseek-flash': { contextWindow: 400000, maxTokens: 32000 } },
    }, 11, async (url, init) => {
      configSent = { url, method: init.method, payload: JSON.parse(init.body) };
      return { ok: true, status: 200, json: async () => ({ ok: true, revision: 12 }) };
    });
    equal(written.ok, true);
    deepEqual(configSent, {
      url: '/api/nuaa-gateway/models', method: 'POST',
      payload: {
        enabled: ['deepseek-flash'], revision: 11, reasoning: 'low',
        settings: { 'deepseek-flash': { contextWindow: 400000, maxTokens: 32000 } },
      },
    });
  });
}
