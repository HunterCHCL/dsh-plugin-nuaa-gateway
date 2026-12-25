// Client lifecycle guards: campus-chip timer cleanup/alive checks and
// fallback-gate busy/alive guards. Uses a tiny synchronous hooks runtime.
import { createRequire } from 'node:module';

const require = createRequire(import.meta.url);
const { createCampusChip } = require('../../src/client/campus-chip.cjs');
const { createFallbackGate } = require('../../src/client/fallback-gate.cjs');

const sameDeps = (a, b) => Array.isArray(a) && Array.isArray(b)
  && a.length === b.length && a.every((value, index) => Object.is(value, b[index]));

function createRuntime(createComponent, props) {
  const states = [];
  const refs = [];
  const memos = [];
  const effects = [];
  let cursor = 0;
  let pendingEffects = [];
  let tree = null;
  let destroyed = false;
  let lateWrites = 0;
  let scheduled = false;
  const schedule = () => {
    if (scheduled || destroyed) return;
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
        if (destroyed) { lateWrites += 1; return; }
        const value = typeof next === 'function' ? next(states[index]) : next;
        if (Object.is(value, states[index])) return;
        states[index] = value;
        schedule();
      };
      return [states[index], set];
    },
    useCallback(fn, deps) {
      const index = cursor++;
      if (!(index in memos) || !sameDeps(memos[index].deps, deps)) memos[index] = { fn, deps };
      return memos[index].fn;
    },
    useMemo(fn, deps) {
      const index = cursor++;
      if (!(index in memos) || !sameDeps(memos[index].deps, deps)) memos[index] = { fn, deps, value: fn() };
      return memos[index].value;
    },
    useEffect(fn, deps) {
      const index = cursor++;
      pendingEffects.push({ index, fn, deps });
    },
  };
  const h = (type, hprops, ...children) => ({ type, props: hprops || {}, children });
  const Component = createComponent(React, h);
  const renderOnce = () => {
    if (destroyed) return;
    cursor = 0;
    pendingEffects = [];
    tree = Component(props);
    const runs = [];
    for (const pending of pendingEffects) {
      const previous = effects[pending.index];
      if (previous === undefined || !sameDeps(previous.deps, pending.deps)) runs.push(pending);
    }
    for (const pending of runs) {
      const previous = effects[pending.index];
      if (previous !== undefined && typeof previous.cleanup === 'function') previous.cleanup();
      const cleanup = pending.fn();
      effects[pending.index] = { deps: pending.deps, cleanup: typeof cleanup === 'function' ? cleanup : undefined };
    }
  };
  renderOnce();
  return {
    React,
    h,
    tree: () => tree,
    lateWrites: () => lateWrites,
    async flush(rounds = 10) {
      for (let index = 0; index < rounds; index += 1) await new Promise((resolve) => setImmediate(resolve));
    },
    unmount() {
      destroyed = true;
      for (const effect of effects) if (effect && typeof effect.cleanup === 'function') effect.cleanup();
      effects.length = 0;
    },
  };
}

function flatten(node, out = []) {
  if (Array.isArray(node)) { for (const child of node) flatten(child, out); return out; }
  if (node === null || node === undefined || typeof node !== 'object') return out;
  if (typeof node.type === 'string') out.push(node);
  flatten(node.children, out);
  return out;
}

function treeText(node) {
  if (Array.isArray(node)) return node.map(treeText).join('');
  if (typeof node === 'string' || typeof node === 'number') return String(node);
  if (node !== null && typeof node === 'object') return treeText(node.children);
  return '';
}

function createWindowEnv() {
  const timers = [];
  const cleared = [];
  const clearedIntervals = [];
  const listeners = new Map();
  let nextTimer = 1;
  return {
    timers,
    cleared,
    clearedIntervals,
    listeners,
    window: {
      setInterval() { return nextTimer++; },
      clearInterval(id) { clearedIntervals.push(id); },
      setTimeout(fn, delay) { const id = nextTimer++; timers.push({ id, fn, delay }); return id; },
      clearTimeout(id) { cleared.push(id); },
      addEventListener(type, fn) { listeners.set(type, fn); },
      removeEventListener(type) { listeners.delete(type); },
      dispatchEvent(event) { listeners.get(event.type)?.(event); return true; },
    },
  };
}

export async function run({ check, equal, assert }) {
  const oldWindow = globalThis.window;
  const oldFetch = globalThis.fetch;
  const oldAbortSignal = globalThis.AbortSignal;

  await check('CampusChip：connect 保存的定时器在卸载时 clearTimeout，异步后在 aliveRef 为假时不写状态', async () => {
    const env = createWindowEnv();
    globalThis.window = env.window;
    globalThis.AbortSignal = { timeout() { return undefined; } };
    let refreshes = 0;
    let posts = 0;
    let getMode = 'immediate';
    let resolveGet = null;
    globalThis.fetch = async (url, init = {}) => {
      const target = String(url);
      if (init.method === 'POST') {
        posts += 1;
        return { ok: true, json: async () => ({ started: true }) };
      }
      refreshes += 1;
      if (getMode === 'defer') {
        await new Promise((resolve) => { resolveGet = resolve; });
      }
      return {
        ok: true,
        json: async () => ({
          verdict: 'off-campus',
          hint: '校外',
          easyConnect: { installed: true },
          quota: { ok: false, error: 'NO_KEY' },
        }),
      };
    };
    try {
      const runtime = createRuntime((React, h) => createCampusChip(React, h), {});
      await runtime.flush();
      const button = flatten(runtime.tree()).find((node) => node.type === 'button');
      assert(button !== undefined, '应渲染状态灯按钮');
      button.props.onClick();
      await runtime.flush();
      equal(posts, 1, '应发起一次 connect POST');
      assert(env.timers.length >= 2, '应保存 refresh 与 clear-note 两个定时器：' + env.timers.length);
      const savedIds = env.timers.map((timer) => timer.id);
      runtime.unmount();
      for (const id of savedIds) assert(env.cleared.includes(id), '卸载应 clearTimeout(' + id + ')');
      assert(env.clearedIntervals.includes(1), '卸载应 clearInterval 轮询定时器');

      // refresh 在卸载后才返回：aliveRef 必须拦住 setState。
      getMode = 'defer';
      resolveGet = null;
      const before = refreshes;
      const second = createRuntime((React, h) => createCampusChip(React, h), {});
      await new Promise((resolve) => setImmediate(resolve));
      assert(refreshes > before, '挂载后的轮询应发起 refresh 请求');
      assert(typeof resolveGet === 'function', 'refresh 应停在 await fetch');
      second.unmount();
      resolveGet();
      await second.flush();
      equal(second.lateWrites(), 0, '卸载后 refresh 返回不应再 setState');
    } finally {
      globalThis.fetch = oldFetch;
      globalThis.AbortSignal = oldAbortSignal;
    }
  });

  await check('FallbackGate：busy 时 Escape/answer 忽略重复操作，卸载后异步回答不写状态', async () => {
    const env = createWindowEnv();
    globalThis.window = env.window;
    const asks = [{ id: 'ask-1', sessionId: 'sess-1', detail: '网关不可用' }];
    let posts = 0;
    let resolvePost = null;
    globalThis.fetch = async (url, init = {}) => {
      if (init.method === 'POST') {
        posts += 1;
        await new Promise((resolve) => { resolvePost = resolve; });
        return { ok: true };
      }
      return { ok: true, json: async () => ({ asks: asks.slice(), ask: asks[0] || null }) };
    };
    try {
      const runtime = createRuntime((React, h) => createFallbackGate(React, h), {});
      await runtime.flush();
      let button = flatten(runtime.tree()).find((node) => node.type === 'button' && treeText(node).includes('改用官方继续'));
      assert(button !== undefined, '应渲染回退弹窗按钮');
      button.props.onClick();
      button.props.onClick();
      assert(typeof resolvePost === 'function', '第一次点击应发起提交并等待');
      equal(posts, 1, '同一时刻重复点击应被 busyRef 拦住，只提交一次');
      await runtime.flush();
      button = flatten(runtime.tree()).find((node) => node.type === 'button' && treeText(node).includes('改用官方继续'));
      equal(button.props.disabled, true, '提交中按钮应禁用');
      const onKeyDown = env.listeners.get('keydown');
      assert(typeof onKeyDown === 'function', '应注册 Escape 监听');
      let prevented = 0;
      onKeyDown({ key: 'Escape', preventDefault() { prevented += 1; } });
      equal(prevented, 0, 'busy 时 Escape 应直接 return，不 preventDefault');
      equal(posts, 1, 'busy 时 Escape 不应再次提交');
      asks.length = 0;
      resolvePost();
      await runtime.flush();
      equal(runtime.lateWrites(), 0);

      // 卸载后才完成的回答：aliveRef 阻止 setBusy/setQueue。
      const secondAsks = [{ id: 'ask-2', sessionId: 'sess-2', detail: '网关不可用' }];
      globalThis.fetch = async (url, init = {}) => {
        if (init.method === 'POST') {
          await new Promise((resolve) => { resolvePost = resolve; });
          return { ok: true };
        }
        return { ok: true, json: async () => ({ asks: secondAsks.slice(), ask: secondAsks[0] || null }) };
      };
      const second = createRuntime((React, h) => createFallbackGate(React, h), {});
      await second.flush();
      flatten(second.tree()).find((node) => node.type === 'button' && treeText(node).includes('改用官方继续')).props.onClick();
      await second.flush(1);
      assert(typeof resolvePost === 'function', '第二次点击应等待提交');
      second.unmount();
      resolvePost();
      await second.flush();
      equal(second.lateWrites(), 0, '卸载后提交返回不应再 setBusy/setQueue/setFailed');
    } finally {
      globalThis.fetch = oldFetch;
    }
  });

  if (oldWindow === undefined) delete globalThis.window; else globalThis.window = oldWindow;
}
