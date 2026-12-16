// Generated Client bundle, slot registration, and per-session mute helpers.
import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { createRequire } from 'node:module';
import vm from 'node:vm';
import { renderClientBundle } from '../../scripts/build-client.mjs';
import * as plugin from '../../index.js';

const require = createRequire(import.meta.url);

/** Minimal synchronous hooks runtime for rendering the model dialog without React/DOM dependencies. */
function createHookRenderer(createComponent, props) {
  const states = [];
  const refs = [];
  const effects = [];
  let cursor = 0;
  let pendingEffects = [];
  let scheduled = false;
  let lastTree = null;
  const sameDeps = (left, right) => Array.isArray(left) && Array.isArray(right)
    && left.length === right.length && left.every((value, index) => Object.is(value, right[index]));
  const schedule = () => {
    if (scheduled) return;
    scheduled = true;
    queueMicrotask(() => { scheduled = false; renderOnce(); });
  };
  const React = {
    useRef(initial) {
      const index = cursor++;
      if (!(index in refs)) refs[index] = { current: initial };
      return refs[index];
    },
    useState(initial) {
      const index = cursor++;
      if (!(index in states)) states[index] = typeof initial === 'function' ? initial() : initial;
      const set = (next) => {
        const value = typeof next === 'function' ? next(states[index]) : next;
        if (Object.is(value, states[index])) return;
        states[index] = value;
        schedule();
      };
      return [states[index], set];
    },
    useEffect(fn, deps) {
      const index = cursor++;
      pendingEffects.push({ index, fn, deps });
    },
    useMemo(fn) { cursor += 1; return fn(); },
    useCallback(fn) { cursor += 1; return fn; },
  };
  const h = (type, hprops, ...children) => ({ type, props: hprops || {}, children });
  const Component = createComponent(React, h);
  function renderOnce() {
    cursor = 0;
    pendingEffects = [];
    lastTree = Component(props);
    const toRun = [];
    for (const pending of pendingEffects) {
      const previous = effects[pending.index];
      if (previous === undefined || !sameDeps(previous.deps, pending.deps)) toRun.push(pending);
    }
    for (const pending of toRun) {
      const previous = effects[pending.index];
      if (previous !== undefined && typeof previous.cleanup === 'function') previous.cleanup();
      effects[pending.index] = { deps: pending.deps, cleanup: pending.fn() };
    }
  }
  renderOnce();
  return {
    tree: () => lastTree,
    async flush(rounds = 12) {
      for (let index = 0; index < rounds; index += 1) {
        await new Promise((resolve) => setImmediate(resolve));
      }
    },
  };
}

function flattenNodes(node, out = []) {
  if (Array.isArray(node)) {
    for (const child of node) flattenNodes(child, out);
    return out;
  }
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (typeof node.type !== 'string') return out;
  out.push(node);
  flattenNodes(node.children, out);
  return out;
}

function treeText(node) {
  if (Array.isArray(node)) return node.map(treeText).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (node !== null && typeof node === 'object') return treeText(node.children);
  return '';
}

export async function run({ check, equal, assert, deepEqual, root }) {
  await check('client.js 与 src/client 的构建结果一致（不手改生成物）', () => {
    equal(readFileSync(join(root, 'client.js'), 'utf8'), renderClientBundle(root));
  });

  await check('生成 bundle 可在 VM 沙箱加载并注册三个槽位', () => {
    let definition;
    const sandbox = {
      window: { __ModuleLoader__: { load(d) { definition = d; } } },
    };
    vm.runInNewContext(readFileSync(join(root, 'client.js'), 'utf8'), sandbox);
    equal(definition.id, '@local/dsh-nuaa-gateway');
    const React = {
      createElement(type, props, ...children) {
        return { type, props, children };
      },
    };
    const plugin = definition.factory((name) => {
      if (name === 'react') return React;
      throw new Error('unexpected require ' + name);
    });
    equal(plugin.inject.join(','), 'slots');
    const registrations = [];
    plugin.apply({
      slots: {
        inject(name, fn) { fn(); },
        register(options, Component) {
          registrations.push([options.name, options.id, typeof Component]);
          return () => {};
        },
      },
    });
    equal(registrations.length, 3);
    equal(registrations.map(entry => entry[0] + '/' + entry[1]).join(' '),
      'shell.overlay/nuaa-fallback-ask shell.overlay/nuaa-model-picker ' +
      'conversation.input.left/nuaa-campus');
    for (const entry of registrations) equal(entry[2], 'function', entry[1] + ' component');
  });

  await check('右键校园状态灯打开模型选择器，左键保持原行为', async () => {
    const { createCampusChip } = require('../../src/client/campus-chip.cjs');
    const oldWindow = globalThis.window;
    const oldFetch = globalThis.fetch;
    const oldAbortSignal = globalThis.AbortSignal;
    const events = [];
    globalThis.window = {
      dispatchEvent(event) { events.push(event.type); return true; },
      setInterval() { return 1; },
      clearInterval() {},
      setTimeout() { return 1; },
    };
    globalThis.fetch = async () => ({ ok: false, status: 503, json: async () => ({}) });
    globalThis.AbortSignal = { timeout() { return undefined; } };
    try {
      const React = {
        useRef(value) { return { current: value }; },
        useState(value) { return [value, () => {}]; },
        useCallback(fn) { return fn; },
        useEffect() {},
      };
      const h = (type, props, children) => ({ type, props, children });
      const tree = createCampusChip(React, h)();
      equal(tree.type, 'button');
      assert(tree.props.title.includes('右键管理 NUAA 模型'), '提示应说明右键入口');
      equal(typeof tree.props.onContextMenu, 'function');
      let prevented = 0;
      tree.props.onContextMenu({ preventDefault() { prevented += 1; }, stopPropagation() {} });
      equal(prevented, 1, '右键必须阻止浏览器默认菜单');
      assert(events.includes('nuaa-gateway:open-models'), '右键应打开模型选择器');
      const afterRightClick = events.length;
      tree.props.onClick();
      await Promise.resolve();
      assert(!events.slice(afterRightClick).includes('nuaa-gateway:open-models'),
        '左键不应打开模型选择器');
    } finally {
      if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
      if (oldFetch === undefined) delete globalThis.fetch; else globalThis.fetch = oldFetch;
      if (oldAbortSignal === undefined) delete globalThis.AbortSignal; else globalThis.AbortSignal = oldAbortSignal;
    }
  });

  await check('每会话静音键互相独立（F-11）', () => {
    const utils = require('../../src/client/utils.cjs');
    const store = new Map();
    const win = {
      sessionStorage: {
        getItem(key) { return store.has(key) ? store.get(key) : null; },
        setItem(key, value) { store.set(key, String(value)); },
      },
    };
    utils.muteFor('sess-a', 60000, win);
    assert(utils.mutedUntil('sess-a', win) > 0, 'sess-a 应被静音');
    equal(utils.mutedUntil('sess-b', win), 0, 'sess-b 不应受影响');
    assert(utils.muteKey('sess-a') !== utils.muteKey('sess-b'));
    equal(utils.muteKey('sess-a'), 'nuaa-gateway.mutedUntil:sess-a');
  });

  await check('状态灯颜色、额度条颜色与额度错误标签', () => {
    const utils = require('../../src/client/utils.cjs');
    equal(utils.campusLook('campus').dot, '#22c55e');
    equal(utils.campusLook('off-campus').action, true);
    equal(utils.campusLook('unreachable').dot, '#ef4444');
    equal(utils.campusLook('unknown').text, '…');
    equal(utils.quotaTint(10), '#ef4444');
    equal(utils.quotaTint(11), '#f59e0b');
    equal(utils.quotaTint(31), 'linear-gradient(90deg,#5b5bd6,#7a7ae8)');
    equal(utils.quotaErrorLabel('NO_KEY'), '未配置 Key');
    equal(utils.quotaErrorLabel('HTTP 401'), '网关返回 401');
  });

  await check('三标签模型弹窗：加载、计价、设置校验与保存（React 桩渲染）', async () => {
    const t = plugin.__testing;
    const { createModelPicker } = require('../../src/client/model-picker.cjs');
    const initial = {
      ok: true,
      provider: 'nuaa',
      models: t.publicNuaaModels(),
      enabled: [...t.NUAA_MODEL_IDS],
      revision: 7,
      writable: true,
      reasoning: 'high',
      settings: Object.fromEntries(t.NUAA_MODELS.map((model) => [model.id, {
        contextWindow: model.contextWindow, maxTokens: model.maxTokens,
      }])),
      pricing: t.publicNuaaPricing(),
    };
    let current = JSON.parse(JSON.stringify(initial));
    const usageReport = {
      ok: true,
      generatedAt: '2026-12-15T04:00:00.000Z',
      currency: 'CNY',
      unitTokens: 1000000,
      timeZone: 'Asia/Shanghai',
      note: '本地观测推断，不是账单。',
      monitor: {
        persistent: false,
        retentionMs: 14 * 24 * 60 * 60 * 1000,
        maxObservations: 2000,
        sampleCount: 3,
        baseline: { at: '2026-12-15T01:59:00.000Z', spent: 1.23, resetAt: '2026-12-16 00:00:00+08' },
        pending: null,
        lastQuotaError: '',
        lastStoreError: '',
        unattributedCost: 0,
        dropped: { mixedModels: 0, unpriced: 0, resets: 0, beforeBaseline: 0 },
      },
      items: [{
        id: 'deepseek-v4.1-flash',
        requests: 3,
        totals: { input: 1000000, cacheRead: 0, cacheWrite: 0, output: 1500000, tokens: 2500000, cost: 7 },
        skippedMixedPeriods: 0,
        observations: [
          {
            at: '2026-12-15T02:00:00.000Z', firstAt: '2026-12-15T02:00:00.000Z', requests: 1,
            input: 1000000, cacheRead: 0, cacheWrite: 0, output: 0, cost: 2, mixedPeriods: false,
            bucket: '2026-12-15|peak:2', slotLabel: '高峰 ×2', factor: 2,
          },
          {
            at: '2026-12-15T03:00:00.000Z', firstAt: '2026-12-15T03:00:00.000Z', requests: 1,
            input: 0, cacheRead: 0, cacheWrite: 0, output: 500000, cost: 4, mixedPeriods: false,
            bucket: '2026-12-15|peak:2', slotLabel: '高峰 ×2', factor: 2,
          },
          {
            at: '2026-12-15T05:00:00.000Z', firstAt: '2026-12-15T05:00:00.000Z', requests: 1,
            input: 1000000, cacheRead: 0, cacheWrite: 0, output: 0, cost: 1, mixedPeriods: false,
            bucket: '2026-12-15|base', slotLabel: '平时', factor: 1,
          },
        ],
        buckets: [{
          key: '2026-12-15|peak:2', date: '2026-12-15', slotKey: 'peak:2', slotLabel: '高峰 ×2', factor: 2,
          from: '2026-12-15T02:00:00.000Z', to: '2026-12-15T03:00:00.000Z',
          requests: 2, totals: { input: 1000000, cacheRead: 0, cacheWrite: 0, output: 500000, tokens: 1500000, cost: 6 },
          status: 'ok',
          prices: { input: 2, cacheRead: 0.04, cacheWrite: null, output: 8 },
          activeColumns: ['input', 'cacheRead', 'output'],
          rank: 3, needed: 0, samples: 3, rmseCny: 0.0000001, maxResidualCny: 0.0000001,
          predictedCost: 6, observedCost: 6, warnings: [],
        }, {
          key: '2026-12-15|base', date: '2026-12-15', slotKey: 'base', slotLabel: '平时', factor: 1,
          from: '2026-12-15T05:00:00.000Z', to: '2026-12-15T05:00:00.000Z',
          requests: 1, totals: { input: 1000000, cacheRead: 0, cacheWrite: 0, output: 0, tokens: 1000000, cost: 1 },
          status: 'underdetermined',
          prices: { input: null, cacheRead: null, cacheWrite: null, output: null },
          activeColumns: ['input', 'output'],
          rank: 1, needed: 1, samples: 1, rmseCny: null, maxResidualCny: null,
          predictedCost: null, observedCost: 1, warnings: [],
        }],
      }],
    };
    let usageReads = 0;
    let priceReads = 0;
    const priceWrites = [];
    let priceBook = {
      ok: true,
      currency: 'CNY',
      unitTokens: 1000000,
      persistent: false,
      lastStoreError: '',
      updatedAt: null,
      entries: [],
    };
    const writes = [];
    let closed = 0;
    const oldFetch = globalThis.fetch;
    globalThis.fetch = async (url, init = {}) => {
      if (String(url).includes('/api/nuaa-gateway/usage')) {
        usageReads += 1;
        return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(usageReport)) };
      }
      if (String(url).includes('/api/nuaa-gateway/prices')) {
        if (init.method === 'POST') {
          const payload = JSON.parse(init.body);
          priceWrites.push(payload);
          const entries = payload.entries.map((entry, index) => ({
            ...entry,
            id: entry.id || 'srv-' + String(index),
            updatedAt: '2026-12-15T06:00:00.000Z',
          }));
          priceBook = { ...priceBook, updatedAt: '2026-12-15T06:00:00.000Z', entries };
          return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(priceBook)) };
        }
        priceReads += 1;
        return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(priceBook)) };
      }
      if (init.method === 'POST') {
        const payload = JSON.parse(init.body);
        writes.push(payload);
        current = {
          ...current,
          revision: current.revision + 1,
          enabled: [...payload.enabled],
          reasoning: payload.reasoning ?? current.reasoning,
          settings: { ...current.settings, ...(payload.settings || {}) },
        };
        return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify({ ...current, ok: true, saved: payload.enabled })) };
      }
      return { ok: true, status: 200, json: async () => JSON.parse(JSON.stringify(current)) };
    };
    try {
      const harness = createHookRenderer(
        (React, h) => createModelPicker(React, h).ModelDialog,
        { onClose: () => { closed += 1; } },
      );
      assert(treeText(harness.tree()).includes('正在读取模型配置'), '加载期应显示状态');
      await harness.flush();

      let nodes = flattenNodes(harness.tree());
      let tabs = nodes.filter((node) => node.props.role === 'tab');
      equal(tabs.length, 3);
      equal(tabs.map(treeText).join(','), '模型选择,模型计价,模型设置');
      equal(tabs[0].props['aria-selected'], 'true');
      assert(treeText(harness.tree()).includes('已接入 19/19'), '页脚应显示已接入数量');
      equal(nodes.filter((node) => node.props.type === 'checkbox').length, 19);

      tabs[0].props.onKeyDown({ key: 'ArrowRight', preventDefault() {}, stopPropagation() {} });
      await harness.flush();
      nodes = flattenNodes(harness.tree());
      tabs = nodes.filter((node) => node.props.role === 'tab');
      equal(tabs[1].props['aria-selected'], 'true', '方向键应切到模型计价');
      assert(!treeText(harness.tree()).includes('本地费用试算'), '本地费用试算应已删除');
      assert(treeText(harness.tree()).includes('本地监测推断'), '应渲染本地监测推断区');
      assert(treeText(harness.tree()).includes('按时段推断的真实单价'), '应渲染按时段推断表');
      assert(treeText(harness.tree()).includes('2026-12-15 · 高峰 ×2'), '应显示日期与高峰时段');
      assert(treeText(harness.tree()).includes('基准 ×2'), '应显示相对基准价的倍率');
      assert(treeText(harness.tree()).includes('样本不足（还差 1 个独立方向）'), '应显示欠定状态');
      assert(treeText(harness.tree()).includes('已记录的价格'), '应渲染记录价格表区');
      assert(treeText(harness.tree()).includes('基准价快照（只读参考）'), '应保留只读基准快照');
      assert(treeText(harness.tree()).includes('还没有记录价格'), '初始应显示价格表空态');
      equal(nodes.filter((node) => node.type === 'rect'
        && String(node.props.className || '').includes('nuaa-usage-bar')).length, 3, '应有 3 根观测柱');
      equal(usageReads, 1, '进入计价页时应读取一次本地用量');
      equal(priceReads, 1, '就绪后应读取一次价格表');
      const refreshUsage = nodes.find((node) => node.type === 'button' && treeText(node) === '刷新用量');
      assert(refreshUsage !== undefined, '应有刷新用量按钮');
      refreshUsage.props.onClick();
      await harness.flush();
      equal(usageReads, 2, '点击刷新应重新读取本地用量');

      const recordButtons = flattenNodes(harness.tree())
        .filter((node) => node.type === 'button' && treeText(node) === '记录价格');
      equal(recordButtons.length, 2, '每个推断时段行应有记录价格按钮');
      equal(recordButtons.filter((button) => !button.props.disabled).length, 1, '欠定时段不能记录价格');
      recordButtons.find((button) => !button.props.disabled).props.onClick();
      await harness.flush();
      equal(priceWrites.length, 1, '记录价格应提交整张价格表');
      equal(priceWrites[0].entries.length, 1);
      equal(priceWrites[0].entries[0].model, 'deepseek-v4.1-flash');
      equal(priceWrites[0].entries[0].slot, '高峰 ×2');
      equal(priceWrites[0].entries[0].inputPrice, 2);
      equal(priceWrites[0].entries[0].outputPrice, 8);
      equal(priceWrites[0].entries[0].cacheWritePrice, null);
      assert(String(priceWrites[0].entries[0].window).includes('工作日'), '记录应带上模型高峰时段说明');
      assert(treeText(harness.tree()).includes('已记录 1 条'), '应显示已记录数量');
      assert(treeText(harness.tree()).includes('已记录「高峰 ×2」的价格。'), '应显示记录成功提示');

      nodes = flattenNodes(harness.tree());
      nodes.find((node) => node.props['aria-label'] === '时段：1')
        .props.onChange({ target: { value: '高峰自定义 ×2' } });
      nodes.find((node) => node.props['aria-label'] === '未缓存输入：1')
        .props.onChange({ target: { value: '3' } });
      await harness.flush(2);
      const savePriceBook = flattenNodes(harness.tree())
        .find((node) => node.type === 'button' && treeText(node) === '保存价格表');
      assert(savePriceBook !== undefined && savePriceBook.props.disabled === false, '编辑后应可保存价格表');
      savePriceBook.props.onClick();
      await harness.flush();
      equal(priceWrites.length, 2, '编辑后应再次提交价格表');
      equal(priceWrites[1].entries[0].slot, '高峰自定义 ×2');
      equal(priceWrites[1].entries[0].inputPrice, 3);

      nodes = flattenNodes(harness.tree());
      nodes.find((node) => node.type === 'button' && treeText(node) === '新增记录').props.onClick();
      await harness.flush(2);
      assert(flattenNodes(harness.tree()).some((node) => node.props['aria-label'] === '时段：2'),
        '新增记录应出现第二行');
      flattenNodes(harness.tree()).find((node) => node.props['aria-label'] === '删除记录：2').props.onClick();
      await harness.flush(2);
      assert(!flattenNodes(harness.tree()).some((node) => node.props['aria-label'] === '时段：2'),
        '删除应移除第二行');

      nodes = flattenNodes(harness.tree());
      nodes.filter((node) => node.props.role === 'tab' && treeText(node) === '模型设置')[0].props.onClick();
      await harness.flush(2);
      nodes = flattenNodes(harness.tree());
      let reasoningSelect = nodes.find((node) => node.props['aria-label'] === '默认思考档位');
      assert(reasoningSelect !== undefined, '缺少默认思考档位');
      equal(reasoningSelect.props.value, 'high');
      reasoningSelect.props.onChange({ target: { value: 'low' } });
      await harness.flush(2);

      nodes = flattenNodes(harness.tree());
      let contextInput = nodes.find((node) => node.props['aria-label'] === '上下文长度：DeepSeek V4.1 Flash');
      let maxInput = nodes.find((node) => node.props['aria-label'] === '最大输出长度：DeepSeek V4.1 Flash');
      assert(contextInput !== undefined && maxInput !== undefined, '缺少逐模型上限输入');
      equal(contextInput.props.value, '272144');
      equal(maxInput.props.value, '131072');
      contextInput.props.onChange({ target: { value: '1000' } });
      maxInput.props.onChange({ target: { value: '1000' } });
      await harness.flush(2);
      assert(treeText(harness.tree()).includes('最大输出必须小于上下文长度'), '应显示行内校验');
      let save = flattenNodes(harness.tree()).find((node) => node.type === 'button' && treeText(node) === '保存');
      assert(save !== undefined, '缺少保存按钮');
      equal(save.props.disabled, true, '非法设置时保存应禁用');

      nodes = flattenNodes(harness.tree());
      contextInput = nodes.find((node) => node.props['aria-label'] === '上下文长度：DeepSeek V4.1 Flash');
      maxInput = nodes.find((node) => node.props['aria-label'] === '最大输出长度：DeepSeek V4.1 Flash');
      contextInput.props.onChange({ target: { value: '512000' } });
      maxInput.props.onChange({ target: { value: '64000' } });
      await harness.flush(2);
      save = flattenNodes(harness.tree()).find((node) => node.type === 'button' && treeText(node) === '保存');
      equal(save.props.disabled, false, '合法设置时保存应可用');
      save.props.onClick();
      await harness.flush();

      equal(writes.length, 1, '应提交一次配置保存');
      equal(writes[0].revision, 7);
      equal(writes[0].reasoning, 'low');
      equal(writes[0].enabled.length, 19);
      deepEqual(writes[0].settings['deepseek-v4.1-flash'], { contextWindow: 512000, maxTokens: 64000 });
      equal(closed, 1, '保存成功后应关闭弹窗');
    } finally {
      if (oldFetch === undefined) delete globalThis.fetch; else globalThis.fetch = oldFetch;
    }
  });
}
