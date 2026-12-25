// Fake Host context used by registration / route / ask tests.
import * as plugin from '../../index.js';

/**
 * Build a Host fixture and apply the real plugin.
 * options: { config, llm, get, connection }
 */
export function createHostFixture(options = {}) {
  const routes = new Map();
  const tools = new Map();
  let streamHook = null;
  let streamHookOptions = null;
  const get = options.get ?? (() => undefined);
  const connection = {
    fetch: {
      register(route) {
        if (routes.has(route.path)) throw new Error('duplicate route ' + route.path);
        routes.set(route.path, route);
        return () => {};
      },
    },
  };
  const llm = options.llm ?? {
    stream() { throw new Error('llm.stream was not stubbed for this test'); },
    listProviders() { return []; },
  };
  const ctx = {
    on(event, fn, options) {
      if (event === 'llm/stream') {
        streamHook = fn;
        streamHookOptions = options ?? null;
      }
    },
    inject(deps, cb) {
      if (deps.includes('connection') && options.connection !== false) {
        cb({
          connection,
          effect(fn) { return fn(); },
          get,
        });
      }
    },
    effect(fn) { return fn(); },
    get,
    tools: {
      register(def) {
        if (tools.has(def.name)) throw new Error('duplicate tool ' + def.name);
        tools.set(def.name, def);
      },
    },
    llm,
  };
  const config = { ...(options.config ?? {}) };
  if (config.modelLockStorePath === undefined && options.defaultModelLockStore !== true) {
    config.modelLockStorePath = false;
  }
  if (config.priceScheduleStorePath === undefined) {
    config.priceScheduleStorePath = false;
  }
  const applied = plugin.apply(ctx, config);
  return { ctx, routes, tools, streamHook, streamHookOptions, llm, applied };
}

/** Deny any fallback call and report whether it happened. */
export function forbiddenFallbackLlm() {
  const calls = { stream: 0 };
  return {
    calls,
    llm: {
      stream() {
        calls.stream += 1;
        throw new Error('unexpected ctx.llm.stream call');
      },
      listProviders() { return []; },
    },
  };
}

/** Async generator yielding one terminal error finish with the given failure. */
export async function* failStream(failure) {
  yield { type: 'finish', reason: { kind: 'error', failure } };
}

/** Async generator yielding one text delta and a successful stop finish. */
export async function* okStream(text = 'ok') {
  yield { type: 'text-delta', index: 0, text };
  yield { type: 'finish', reason: { kind: 'stop' } };
}
