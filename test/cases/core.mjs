// Core pure-function and plugin-contract checks.
import * as plugin from '../../index.js';

const t = plugin.__testing;

export async function run({ check, equal, assert }) {
  t.resetState();
  // Instant, network-free DNS seam shared by the campus-probe checks below.
  const instantDns = {
    resolve4: async () => ['10.1.1.1'],
    resolve6: async () => [],
    lookup: async () => [],
  };

  await check('导出 apply / inject', () => {
    equal(typeof plugin.apply, 'function');
    assert(Array.isArray(plugin.inject), 'inject 应为数组');
    equal(plugin.inject.join(','), 'llm,tools');
  });
  await check('导出测试用纯函数', () => {
    for (const key of ['quotaView', 'groupDigits', 'campusHint', 'isCampusBlock', 'gatewayKey', 'formatResetClock', 'withFallback', 'resolvePaths', 'startEasyConnect']) {
      equal(typeof t[key], 'function', key);
    }
  });

  await check('760/1000 的典型响应', () => {
    const view = t.quotaView({
      budget_max: 10,
      budget_spent: 2.4,
      wallet_balance: 168.041889,
      budget_reset_at: '2026-11-22 05:42:09.543+00',
    });
    equal(view.ok, true);
    equal(view.text, '周期 760/1000（76.0%） · 临时 16,804 · 13:42 重置');
    equal(view.percent, 76);
  });
  await check('+08:00 / Z / 无效重置时间都按同一时钟处理', () => {
    equal(t.quotaView({ budget_max: 10, budget_spent: 2.4, wallet_balance: 1, budget_reset_at: '2026-11-22 13:42:09+08:00' }).resetAt, '13:42');
    equal(t.formatResetClock('2026-11-22T05:42:09Z'), '13:42');
    equal(t.formatResetClock('not-a-date'), '');
  });
  await check('额度耗尽时不低于 0', () => {
    const view = t.quotaView({ budget_max: 10, budget_spent: 12, wallet_balance: 0 });
    equal(view.periodRemaining, 0);
    equal(view.percent, 0);
  });
  await check('budget_max 为 0 时拒绝出数', () => {
    equal(t.quotaView({ budget_max: 0, budget_spent: 1 }).ok, false);
    equal(t.quotaView(null).ok, false);
    equal(t.quotaView({}).ok, false);
  });
  await check('没有 reset 字段时省略那一段', () => {
    const view = t.quotaView({ budget_max: 4, budget_spent: 1, wallet_balance: 1 });
    equal(view.text, '周期 300/400（75.0%） · 临时 100');
  });

  await check('千分位', () => {
    equal(t.groupDigits(16804), '16,804');
    equal(t.groupDigits(999), '999');
    equal(t.groupDigits(1000), '1,000');
    equal(t.groupDigits(0), '0');
    equal(t.groupDigits(-1234), '-1,234');
  });

  await check('483 判为校外拦截', () => {
    equal(t.isCampusBlock({ status: 483 }), true);
    equal(t.isCampusBlock({ message: '访问被禁止' }), true);
    equal(t.isCampusBlock({ status: 401 }), false);
    equal(t.isCampusBlock(null), false);
  });
  await check('策略性拒绝不重试；可恢复失败重试', () => {
    equal(t.isRetryable({ status: 483 }), false);
    equal(t.isRetryable({ code: 'AUTH' }), false);
    equal(t.isRetryable({ code: 'TRANSPORT' }), true);
    equal(t.isRetryable({ code: 'EMPTY_RESPONSE' }), true);
    equal(t.isRetryable({ code: 'CONTEXT_WINDOW_EXCEEDED' }), false);
  });
  await check('无 code 时按 status 判断：400 不重试、429/5xx 重试', () => {
    equal(t.isRetryable({ status: 400 }), false);
    equal(t.isRetryable({ status: 401 }), false);
    equal(t.isRetryable({ status: 429 }), true);
    equal(t.isRetryable({ status: 503 }), true);
    equal(t.isRetryable({ message: 'unknown shape' }), true);
  });
  await check('CONTEXT_WINDOW_EXCEEDED / IMAGE_OFFLOAD_REQUIRED 是 DSH 自愈类', () => {
    equal(t.isSelfHealingFailure({ code: 'CONTEXT_WINDOW_EXCEEDED' }), true);
    equal(t.isSelfHealingFailure({ code: 'IMAGE_OFFLOAD_REQUIRED' }), true);
    equal(t.isSelfHealingFailure({ code: 'AUTH' }), false);
    equal(t.isSelfHealingFailure(null), false);
  });
  await check('diagnosticAdvice 用观测 IP、提示离校删除，不硬编码 10.0.241.133', () => {
    const mismatch = t.diagnosticAdvice({ agree: false, resolve4: ['10.1.2.3'], hasIPv6: false });
    assert(mismatch.includes('10.1.2.3'), '应使用 resolve4 返回的地址');
    assert(mismatch.includes('务必删除'), '应提醒离校后删除 hosts');
    assert(!mismatch.includes('10.0.241.133'), '不应硬编码默认 IP');
    const v6 = t.diagnosticAdvice({ agree: true, resolve4: ['10.1.2.3'], hasIPv6: true });
    assert(v6.includes('IPv6') && v6.includes('10.1.2.3'), '应说明 AAAA 并给观测 IP');
    equal(t.diagnosticAdvice({ agree: true, resolve4: ['10.1.2.3'], hasIPv6: false }), '');
  });
  await check('abortableDelay 能被 AbortSignal 提前唤醒', async () => {
    const controller = new AbortController();
    const started = Date.now();
    const pending = t.abortableDelay(10000, controller.signal);
    setTimeout(() => controller.abort(), 10);
    await pending;
    assert(Date.now() - started < 2000, '应在 abort 后很快返回');
  });
  await check('probeEndpoint 对已取消的 signal 立即返回 ABORTED，不发起请求', async () => {
    const controller = new AbortController();
    controller.abort();
    const result = await t.probeEndpoint(10, controller.signal);
    equal(result.httpStatus, null);
    equal(result.error, 'ABORTED');
  });
  await check('探测与 DNS 查询都有短的超时上限', () => {
    assert(t.PROBE_TIMEOUT_MS > 0 && t.PROBE_TIMEOUT_MS <= 4000, 'HTTPS 单次探测超时应 ≤4s：' + t.PROBE_TIMEOUT_MS);
    assert(t.DNS_QUERY_TIMEOUT_MS > 0 && t.DNS_QUERY_TIMEOUT_MS <= 4000, 'DNS 单查询超时应 ≤4s：' + t.DNS_QUERY_TIMEOUT_MS);
  });
  await check('raceTimeout 正常完成不受影响，超时带 code', async () => {
    equal(await t.raceTimeout(Promise.resolve('ok'), 1000, 'TIMEOUT'), 'ok');
    let code = '';
    try {
      await t.raceTimeout(new Promise(() => {}), 20, 'TIMEOUT');
    } catch (error) { code = error?.code ?? ''; }
    equal(code, 'TIMEOUT');
  });
  await check('探测完整超时后不再重试：一次 TIMEOUT 即判不可达', async () => {
    let calls = 0;
    const state = await t.campusState({
      deps: {
        probe: async () => { calls += 1; return { httpStatus: null, reachable: false, blocked: false, error: 'TIMEOUT' }; },
        dns: { resolve4: async () => [], resolve6: async () => [], lookup: async () => [] },
      },
    });
    equal(calls, 1, 'TIMEOUT 之后不应再发起第二次探测');
    equal(state.verdict, 'unreachable');
    equal(state.error, 'TIMEOUT');
  });
  await check('快速瞬时错误仍重试一次，并能在第二次成功', async () => {
    let calls = 0;
    const probe = async () => {
      calls += 1;
      return calls === 1
        ? { httpStatus: null, reachable: false, blocked: false, error: 'ECONNRESET' }
        : { httpStatus: 401, reachable: true, blocked: false };
    };
    const state = await t.campusState({ deps: { probe, dns: instantDns } });
    equal(calls, 2, '瞬时错误应重试一次');
    equal(state.verdict, 'campus');
    equal(state.httpStatus, 401);
  });
  await check('DNS 查询超时不会无限挂起调用方', async () => {
    const started = Date.now();
    const result = await t.resolveCampus(undefined, {
      resolve4: () => new Promise(() => {}),
      resolve6: async () => { throw Object.assign(new Error('no AAAA'), { code: 'ENODATA' }); },
      lookup: async () => [],
      timeoutMs: 60,
    });
    const elapsed = Date.now() - started;
    assert(elapsed < 1500, 'DNS 超时应很快返回（实际 ' + elapsed + 'ms）');
    equal(result.addresses.length, 0);
    assert(String(result.error).includes('resolve4:TIMEOUT'), '应报告 resolve4 超时：' + result.error);
  });
  await check('校园解析并发启动 A/AAAA，地址顺序仍是 A 在前', async () => {
    const result = await t.resolveCampus(undefined, {
      resolve4: async () => ['10.1.1.1', '10.1.1.2'],
      resolve6: async () => ['2001:db8::1'],
      lookup: async () => [],
    });
    equal(result.addresses.join(','), '10.1.1.1,10.1.1.2,2001:db8::1');
    equal(result.campus, true);
  });
  await check('DNS 与 HTTPS 探测并发：总耗时接近较慢者而不是两者之和', async () => {
    const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));
    const started = Date.now();
    const state = await t.campusState({
      deps: {
        probe: async () => { await sleep(200); return { httpStatus: 401, reachable: true, blocked: false }; },
        dns: {
          resolve4: async () => { await sleep(200); return ['10.1.1.1']; },
          resolve6: async () => [],
          lookup: async () => [],
        },
      },
    });
    const elapsed = Date.now() - started;
    assert(elapsed < 350, 'DNS 与探测应并发（实际 ' + elapsed + 'ms；串行会 ≥400ms）');
    equal(state.verdict, 'campus');
    equal(state.addresses.join(','), '10.1.1.1');
  });
  await check('easyConnectPath 接受配置覆盖，否则使用默认路径', () => {
    equal(t.easyConnectPath({ easyConnectPath: 'D:/Apps/EasyConnect.exe' }), 'D:/Apps/EasyConnect.exe');
    assert(t.easyConnectPath({}) === t.DEFAULT_EASYCONNECT, '应使用默认路径');
  });
  await check('resolvePaths 对多条 A 记录也能一致，并单独报告 AAAA', async () => {
    const dns = {
      async resolve4() { return ['10.1.1.1', '10.1.1.2']; },
      async resolve6() { return ['2001:db8::1']; },
      async lookup(host, options) {
        if (options && options.family === 4) return [{ address: '10.1.1.2' }, { address: '10.1.1.1' }];
        return [{ address: '10.1.1.1' }, { address: '10.1.1.2' }, { address: '2001:db8::1' }];
      },
    };
    const paths = await t.resolvePaths(undefined, dns);
    equal(paths.agree, true, '多 A 记录应一致');
    equal(paths.lookupFamily4.length, 2, 'lookupFamily4 应是全集');
    equal(paths.hasIPv6, true);
    equal(paths.lookupV6.join(','), '2001:db8::1');
  });
  await check('已取消 signal 的 resolvePaths 不调用 DNS 并返回 ABORTED', async () => {
    let called = 0;
    const controller = new AbortController();
    controller.abort();
    const paths = await t.resolvePaths(controller.signal, {
      async resolve4() { called += 1; return []; },
      async resolve6() { called += 1; return []; },
      async lookup() { called += 1; return []; },
    });
    equal(called, 0);
    equal(paths.error, 'ABORTED');
  });
  await check('三种 verdict 都有中文结论', () => {
    for (const verdict of ['campus', 'off-campus', 'unreachable']) {
      const hint = t.campusHint(verdict);
      assert(typeof hint === 'string' && hint.length > 0, verdict + ' 无提示');
    }
  });
  await check('483 文案指向解析自愈与诊断工具', () => {
    const text = t.explainFailure({ status: 483 });
    assert(text.includes('nuaa_campus_diag'), '没有指向 nuaa_campus_diag');
    assert(text.includes('自愈'), '没有说明会自愈');
  });
}
