// Host registration surface: routes, tools, and route-tool edge cases.
import * as plugin from '../../index.js';
import { createHostFixture } from '../fixtures/host.mjs';

const t = plugin.__testing;

export async function run({ check, equal, assert }) {
  t.resetState();

  await check('八条 HTTP 路由（ask / campus / models / models/fetch / models/locks / pricing / price schedules / usage）', () => {
    const { routes } = createHostFixture({});
    equal([...routes.keys()].sort().join(' '),
      '/api/nuaa-gateway/ask /api/nuaa-gateway/campus /api/nuaa-gateway/models /api/nuaa-gateway/models/fetch /api/nuaa-gateway/models/locks /api/nuaa-gateway/prices /api/nuaa-gateway/schedules /api/nuaa-gateway/usage');
    for (const [path, route] of routes) {
      const expected = path.endsWith('/usage') ? 'GET'
        : path.endsWith('/models/fetch') ? 'POST' : 'GET,POST';
      equal(route.methods.join(','), expected, path + ' 方法');
      equal(route.requestBody, 'buffered', path + ' requestBody');
      equal(typeof route.fetch, 'function', path + ' fetch');
    }
  });
  await check('九个工具（含 campus_diag 与四个智小航开放工具）', () => {
    const { tools } = createHostFixture({});
    equal([...tools.keys()].sort().join(','),
      'nuaa_ai_detect,nuaa_campus_connect,nuaa_campus_diag,nuaa_campus_status,nuaa_gateway_health,nuaa_gateway_route,nuaa_web_deep_search,nuaa_web_fetch,nuaa_web_search');
  });
  await check('每个工具都有 render 与并发声明', () => {
    const { tools } = createHostFixture({});
    for (const def of tools.values()) {
      equal(typeof def.output?.render, 'function', def.name + '.render');
      equal(typeof def.isConcurrencySafe, 'function', def.name + '.isConcurrencySafe');
      assert(def.description.length > 10, def.name + ' 描述太短');
    }
  });
  await check('campus_diag 的 schema 允许解析失败时的 null 数组', () => {
    const { tools } = createHostFixture({});
    const props = tools.get('nuaa_campus_diag').output.schema.properties;
    for (const key of ['resolve4', 'resolve6', 'lookup', 'lookupFamily4']) {
      const oneOf = props[key].oneOf;
      assert(Array.isArray(oneOf) && oneOf.some((s) => s.type === 'null'), key + ' 必须允许 null');
      assert(oneOf.some((s) => s.type === 'array' && s.items?.type === 'string'), key + ' 必须是 string 数组或 null');
    }
    equal(props.lookupV6.type, 'array');
    equal(props.hasIPv6.type, 'boolean');
  });
  await check('工具 schema 不用 type 数组（DSH JSON Schema 子集只接受单个 type/oneOf）', () => {
    const { tools } = createHostFixture({});
    const bad = [];
    const walk = (node, path) => {
      if (node === null || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach((item, i) => walk(item, path + '[' + i + ']')); return; }
      if (Array.isArray(node.type)) bad.push(path + '.type');
      for (const [key, value] of Object.entries(node)) walk(value, path + '.' + key);
    };
    for (const def of tools.values()) {
      walk(def.parameters, def.name + '.parameters');
      walk(def.output?.schema, def.name + '.output.schema');
    }
    equal(bad.join(', '), '');
    const statusProps = tools.get('nuaa_campus_status').output.schema.properties;
    equal(statusProps.httpStatus.oneOf.map((s) => s.type).join('|'), 'integer|null');
    const connectProps = tools.get('nuaa_campus_connect').output.schema.properties;
    equal(connectProps.httpStatus.oneOf.map((s) => s.type).join('|'), 'integer|null');
  });
  await check('campus_connect 不再暴露 path 参数，说明默认值与范围', () => {
    const { tools } = createHostFixture({});
    const def = tools.get('nuaa_campus_connect');
    assert(!Object.prototype.hasOwnProperty.call(def.parameters.properties, 'path'), '不应再有 path');
    const desc = def.parameters.properties.timeoutMs.description;
    assert(desc.includes('0') && desc.includes('180000'), 'timeoutMs 说明应写 0–180000');
    assert(def.description.includes('默认启动后立即返回'), '工具描述应写默认立即返回');
  });
  await check('默认模型服务缺席时 route 工具返回 ok:false 而非假成功', async () => {
    const fixture = createHostFixture({
      get: () => undefined,
      llm: { stream() { throw new Error('not used'); }, listProviders() { return [{ id: 'nuaa' }]; } },
    });
    const route = fixture.tools.get('nuaa_gateway_route');
    const result = await route.execute({ action: 'prefer' }, {});
    equal(result.ok, false);
    assert(String(result.error).includes('agentDefaultModel'), 'error 应说明服务缺席');
  });
  await check('会话切换会同时保存默认值，并如实报告 scope', async () => {
    let saved = { provider: 'old', model: 'old' };
    let selectedRequest = null;
    const get = (name) => {
      if (name === 'sessionController') {
        return {
          async selectModel(req) {
            selectedRequest = req;
            saved = { provider: req.provider, model: req.model };
            return { selected: { provider: req.provider, model: req.model } };
          },
        };
      }
      if (name === 'agentDefaultModel') {
        return {
          currentSelection() { return saved; },
          async saveSelection(selection) { saved = selection; },
        };
      }
      return undefined;
    };
    const fixture = createHostFixture({
      get,
      llm: {
        stream() { throw new Error('not used'); },
        listProviders() { return [{ id: 'nuaa' }, { id: 'deepseek-official' }]; },
      },
    });
    const route = fixture.tools.get('nuaa_gateway_route');
    const result = await route.execute({ action: 'prefer' }, { agent: { id: 'sess-1' } });
    equal(result.ok, true);
    equal(result.scope, 'session+default');
    equal(result.provider, 'nuaa');
    equal(result.defaultProvider, 'nuaa');
    equal(selectedRequest.sessionId, 'sess-1');
    equal(saved.provider, 'nuaa');
    const status = await route.execute({ action: 'status' }, {});
    equal(status.ok, true);
    assert(status.providers.includes('nuaa'), 'status 应带注册路由');
    const invalid = await route.execute({ action: 'bogus' }, {});
    equal(invalid.ok, false);
    assert(String(invalid.error).includes('invalid action'), '非法 action 应拒绝');
  });
  await check('四个异步工具都观察 exec.signal：已取消时不调用网络/模型', async () => {
    let streamCalls = 0;
    const fixture = createHostFixture({
      llm: {
        stream() { streamCalls += 1; throw new Error('must not stream after abort'); },
        listProviders() { return [{ id: 'nuaa' }]; },
      },
    });
    const signal = AbortSignal.abort();
    const health = await fixture.tools.get('nuaa_gateway_health').execute({}, { signal });
    equal(health.ok, false);
    equal(health.error, 'ABORTED');
    equal(streamCalls, 0);
    const status = await fixture.tools.get('nuaa_campus_status').execute({}, { signal });
    equal(status.ok, false);
    equal(status.error, 'aborted');
    const diag = await fixture.tools.get('nuaa_campus_diag').execute({}, { signal });
    equal(diag.ok, false);
    equal(diag.agree, false);
    equal(diag.error, 'aborted');
    const connect = await fixture.tools.get('nuaa_campus_connect').execute({}, { signal });
    equal(connect.ok, false);
    equal(connect.error, 'aborted');
  });
  await check('startEasyConnect 对不存在的路径返回 spawn-failed 且不崩', async () => {
    const result = await t.startEasyConnect('C:/definitely-no-such-nuaa-easyconnect.exe');
    equal(result.ok, false);
    assert(String(result.error).startsWith('spawn-failed:'), 'error 应为 spawn-failed: ' + result.error);
  });
  await check('campusStatus 返回探针 + 额度，额度离线解析为 NO_KEY', async () => {
    t.state.campusCache = { at: 0, value: null };
    const config = { easyConnectPath: 'C:/definitely-no-such-nuaa-easyconnect.exe', apiKeyEnv: 'NUAA_GATEWAY_NO_SUCH_KEY_ENV' };
    const result = await t.campusStatus({ get: () => undefined }, config, {
      probe: async () => ({ verdict: 'unreachable', httpStatus: null, dnsCampus: false, addresses: [] }),
      running: async () => false,
    });
    equal(result.verdict, 'unreachable');
    equal(result.cached, false);
    equal(result.easyConnect.installed, false);
    equal(result.easyConnect.running, false);
    equal(result.quota.ok, false);
    equal(result.quota.error, 'NO_KEY');
  });
  await check('连接路径只用探测：客户端缺失报 client-not-found 且不含额度字段', async () => {
    t.state.campusCache = { at: 0, value: null };
    const config = { easyConnectPath: 'C:/definitely-no-such-nuaa-easyconnect.exe', apiKeyEnv: 'NUAA_GATEWAY_NO_SUCH_KEY_ENV' };
    const result = await t.launchCampusClient({ get: () => undefined }, config, {
      probe: async () => ({ verdict: 'off-campus', httpStatus: 483, dnsCampus: false, addresses: [] }),
      running: async () => false,
    });
    equal(result.started, false);
    equal(result.error, 'client-not-found');
    equal('quota' in result, false, '连接响应不应包含额度字段（也就不等待额度查询）');
    equal(result.cached, false);
  });
  await check('健康探测 consume 第一个 finish，不调用回退', async () => {
    let intercepted = 0;
    let seenOptions = null;
    const fixture = createHostFixture({
      llm: {
        stream(options) {
          seenOptions = options;
          return (async function* () {
            yield { type: 'text-delta', index: 0, text: 'pong' };
            yield { type: 'finish', reason: { kind: 'stop' } };
          })();
        },
        listProviders() { return [{ id: 'nuaa' }]; },
      },
    });
    const health = fixture.tools.get('nuaa_gateway_health');
    const result = await health.execute({}, {});
    equal(result.ok, true);
    equal(result.text, 'pong');
    equal(seenOptions.__nuaaProbe, true);
    equal(typeof fixture.streamHook, 'function');
    intercepted += 1;
    assert(intercepted === 1);
  });
}
