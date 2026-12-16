/** DNS / HTTPS probes that decide whether the NUAA gateway is campus-reachable. */
import https from 'node:https';
import { lookup, resolve4, resolve6 } from 'node:dns/promises';
import { isIPv4, isIPv6 } from 'node:net';
import {
  CAMPUS_HOST, DNS_QUERY_TIMEOUT_MS, PROBE_ATTEMPTS, PROBE_RETRY_DELAY_MS, PROBE_TIMEOUT_MS,
} from './constants.js';
import { abortable, abortableDelay, isAborted, raceTimeout } from './abort.js';

/** Start a possibly-synchronous query thunk as a promise. */
function startQuery(run) {
  try {
    return Promise.resolve(run());
  } catch (error) {
    return Promise.reject(error);
  }
}

/**
 * Diagnostic snapshot: do the three IPv4 resolver paths agree on the gateway address?
 *
 * The plugin's own probes use resolve4() and an explicit family:4 request,
 * while the harness fetch uses dns.lookup({ all: true }). Comparing only the
 * IPv4 sets avoids reporting A+AAAA as a mismatch; whether AAAA exists is
 * reported separately (hasIPv6 / resolve6) because it can still explain why
 * fetch picks a different path.
 *
 * @param signal - optional AbortSignal; races pending DNS lookups
 * @param deps - optional test seam { resolve4, resolve6, lookup, timeoutMs }
 */
export async function resolvePaths(signal, deps = {}) {
  const resolve4Fn = deps.resolve4 ?? resolve4;
  const resolve6Fn = deps.resolve6 ?? resolve6;
  const lookupFn = deps.lookup ?? lookup;
  const timeoutMs = deps.timeoutMs ?? DNS_QUERY_TIMEOUT_MS;
  const result = {
    resolve4: null,
    resolve6: null,
    lookup: null,
    lookupV6: [],
    lookupFamily4: null,
    agree: false,
    hasIPv6: false,
    error: '',
  };
  if (isAborted(signal)) {
    result.error = 'ABORTED';
    return result;
  }
  async function step(label, promise) {
    try {
      return await abortable(raceTimeout(promise, timeoutMs, 'TIMEOUT'), signal);
    } catch (error) {
      if (isAborted(signal)) return undefined;
      result.error += label + ':' + (error?.code ?? String(error)) + '; ';
      return undefined;
    }
  }
  const r4 = await step('resolve4', startQuery(() => resolve4Fn(CAMPUS_HOST)));
  if (isAborted(signal)) { result.error = 'ABORTED'; return result; }
  if (r4 !== undefined) result.resolve4 = r4;
  try {
    result.resolve6 = await abortable(raceTimeout(startQuery(() => resolve6Fn(CAMPUS_HOST)), timeoutMs, 'TIMEOUT'), signal);
  } catch (error) {
    // A missing AAAA record is normal; an abort ends the diagnostic early.
    if (isAborted(signal)) { result.error = 'ABORTED'; return result; }
    result.resolve6 = null;
  }
  const lookupAll = await step('lookup', startQuery(() => lookupFn(CAMPUS_HOST, { all: true })));
  if (isAborted(signal)) { result.error = 'ABORTED'; return result; }
  if (lookupAll !== undefined) result.lookup = lookupAll.map((entry) => entry.address);
  const family4 = await step('lookup4', startQuery(() => lookupFn(CAMPUS_HOST, { family: 4, all: true })));
  if (isAborted(signal)) { result.error = 'ABORTED'; return result; }
  if (family4 !== undefined) result.lookupFamily4 = family4.map((entry) => entry.address);
  const lookupV4 = Array.isArray(result.lookup) ? result.lookup.filter((address) => isIPv4(address)) : null;
  result.lookupV6 = Array.isArray(result.lookup) ? result.lookup.filter((address) => isIPv6(address)) : [];
  const sets = [result.resolve4, lookupV4, result.lookupFamily4]
    .filter((list) => Array.isArray(list) && list.length > 0)
    .map((list) => [...list].sort().join(','));
  result.agree = sets.length === 3 && sets.every((value) => value === sets[0]);
  result.hasIPv6 = (Array.isArray(result.resolve6) && result.resolve6.length > 0) ||
    result.lookupV6.length > 0;
  result.error = result.error.trim();
  return result;
}

/** An actionable, data-driven advice line for a resolvePaths() snapshot. */
export function diagnosticAdvice(paths) {
  if (paths === null || typeof paths !== 'object') return '';
  if (!paths.agree) {
    const observed = Array.isArray(paths.resolve4) && paths.resolve4.length > 0 ? paths.resolve4[0] : '';
    const pin = observed === ''
      ? ''
      : '如果确认 resolve4 返回的是校内地址，可临时在 hosts 中把 ' + CAMPUS_HOST + ' 固定到 ' + observed + ' 后重试；';
    return '三条 IPv4 解析路径不一致（或其中一条解析失败）。模型调用走 harness 的 fetch（lookup），' +
      '可能拿到与插件探测不同的地址。' + pin + '离开校园网/校 VPN 后务必删除 hosts 中的对应行。';
  }
  if (paths.hasIPv6 === true) {
    const observed = Array.isArray(paths.resolve4) && paths.resolve4.length > 0 ? paths.resolve4[0] : '';
    return 'IPv4 解析一致，但系统解析还返回了 IPv6 地址（AAAA）。如果模型调用仍报 483，' +
      '可能是 harness fetch 优先走了 IPv6；可临时在 hosts 中把 ' + CAMPUS_HOST + ' 固定到校内 IPv4 地址' +
      (observed === '' ? '' : '（例如 ' + observed + '）') + ' 再试；离开校园网/校 VPN 后务必删除该行。';
  }
  return '';
}

/**
 * One unauthenticated HTTPS probe: 401 means reachable, 483 means blocked.
 * IPv4 is forced because the campus edge serves the tunnel's IPv4 path.
 * @param timeoutMs - per-request timeout; defaults to PROBE_TIMEOUT_MS
 * @param signal - optional AbortSignal; destroys the request on abort
 */
export function probeEndpoint(timeoutMs = PROBE_TIMEOUT_MS, signal) {
  return new Promise((resolve) => {
    if (isAborted(signal)) {
      resolve({ httpStatus: null, reachable: false, blocked: false, error: 'ABORTED' });
      return;
    }
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const request = https.request({
      host: CAMPUS_HOST,
      path: '/v1/models',
      method: 'GET',
      family: 4,
      timeout: timeoutMs,
      headers: { 'user-agent': 'dsh-nuaa-gateway-probe' },
      ...(signal === undefined || signal === null ? {} : { signal }),
    }, (response) => {
      response.resume();
      const status = response.statusCode ?? null;
      finish({
        httpStatus: status,
        reachable: status === 200 || status === 401,
        blocked: status === 483,
      });
    });
    request.on('timeout', () => {
      request.destroy();
      finish({ httpStatus: null, reachable: false, blocked: false, error: 'TIMEOUT' });
    });
    request.on('error', (error) => {
      finish({
        httpStatus: null,
        reachable: false,
        blocked: false,
        error: isAborted(signal) ? 'ABORTED' : (error instanceof Error ? (error.code ?? error.message) : String(error)),
      });
    });
    request.end();
  });
}

/**
 * Resolve the gateway host and note whether it looks like a campus address.
 * resolve4()/resolve6() query the configured DNS servers directly; lookup()
 * is only the fallback for hosts-file overrides and resolvers that refuse a
 * direct query. Both families are started together so one slow family cannot
 * delay the other, and every query is bounded by deps.timeoutMs so a
 * black-holed resolver cannot stall the caller.
 * @param signal - optional AbortSignal
 * @param deps - optional test seam { resolve4, resolve6, lookup, timeoutMs }
 */
export async function resolveCampus(signal, deps = {}) {
  const resolve4Fn = deps.resolve4 ?? resolve4;
  const resolve6Fn = deps.resolve6 ?? resolve6;
  const lookupFn = deps.lookup ?? lookup;
  const timeoutMs = deps.timeoutMs ?? DNS_QUERY_TIMEOUT_MS;
  const collected = [];
  const errors = [];
  const aborted = () => ({ addresses: [], campus: false, error: 'ABORTED' });
  if (isAborted(signal)) return aborted();
  async function step(label, promise) {
    try {
      return await abortable(raceTimeout(promise, timeoutMs, 'TIMEOUT'), signal);
    } catch (error) {
      if (isAborted(signal)) return undefined;
      errors.push(label + ':' + (error?.code ?? String(error)));
      return undefined;
    }
  }
  // Kick both families off before awaiting: the queries overlap even though we
  // still read A before AAAA so the reported address order stays stable.
  const v4Promise = step('resolve4', startQuery(() => resolve4Fn(CAMPUS_HOST)));
  const v6Promise = (async () => {
    try {
      return await abortable(raceTimeout(startQuery(() => resolve6Fn(CAMPUS_HOST)), timeoutMs, 'TIMEOUT'), signal);
    } catch (error) {
      // A missing AAAA record is normal; an abort ends the resolution early.
      if (isAborted(signal)) return undefined;
      return null;
    }
  })();
  const v4 = await v4Promise;
  if (isAborted(signal)) return aborted();
  const v6 = await v6Promise;
  if (isAborted(signal)) return aborted();
  if (Array.isArray(v4)) collected.push(...v4);
  if (Array.isArray(v6)) collected.push(...v6);
  if (collected.length === 0) {
    const entries = await step('lookup', startQuery(() => lookupFn(CAMPUS_HOST, { all: true })));
    if (isAborted(signal)) return aborted();
    if (Array.isArray(entries)) collected.push(...entries.map((entry) => entry.address));
  }
  const addresses = [...new Set(collected)];
  return {
    addresses,
    campus: addresses.some((address) => address.startsWith('10.')),
    ...(addresses.length === 0 && errors.length > 0 ? { error: errors.join('; ') } : {}),
  };
}

/**
 * Combined campus state: DNS answer plus the endpoint's own verdict.
 *
 * The DNS answer and the HTTPS probe are independent, so both are started
 * before awaiting: the caller waits for the slower one instead of the sum.
 * The probe is bounded by PROBE_TIMEOUT_MS and retried once only for fast
 * transient errors; a full timeout means the path is black-holed, where a
 * retry would double the wait without adding a chance of success.
 * @param options - { signal, deps } with deps = { probe, dns } as a test seam
 */
export async function campusState(options = {}) {
  const signal = options.signal;
  const deps = options.deps ?? {};
  const abortedState = () => ({
    verdict: 'unreachable', dnsCampus: false, addresses: [], httpStatus: null, error: 'ABORTED',
  });
  if (isAborted(signal)) return abortedState();
  const resolvedPromise = resolveCampus(signal, deps.dns);
  const probeOnce = typeof deps.probe === 'function' ? deps.probe : probeEndpoint;
  let probe = await probeOnce(PROBE_TIMEOUT_MS, signal);
  if (isAborted(signal)) return abortedState();
  const worthRetrying = (value) => value !== null && value !== undefined &&
    value.httpStatus === null && value.error !== 'TIMEOUT' && value.error !== 'ABORTED';
  for (let attempt = 1; attempt < PROBE_ATTEMPTS && worthRetrying(probe); attempt += 1) {
    await abortableDelay(PROBE_RETRY_DELAY_MS, signal);
    if (isAborted(signal)) return abortedState();
    probe = await probeOnce(PROBE_TIMEOUT_MS, signal);
    if (isAborted(signal)) return abortedState();
  }
  const resolved = await resolvedPromise;
  if (isAborted(signal)) return abortedState();
  const result = probe ?? {};
  const verdict = result.reachable ? 'campus'
    : result.blocked ? 'off-campus'
      : 'unreachable';
  return {
    verdict,
    dnsCampus: resolved.campus,
    addresses: resolved.addresses,
    httpStatus: result.httpStatus ?? null,
    ...(resolved.error === undefined ? {} : { dnsError: resolved.error }),
    ...(result.error === undefined ? {} : { error: result.error }),
  };
}

/**
 * Confirm that the campus really is unreachable before treating a 483 as one.
 * @returns true when off-campus is confirmed (or cannot be disproved).
 */
export async function confirmOffCampus() {
  try {
    const current = await campusState();
    if (current.verdict === 'campus') return false;
    return true;
  } catch (error) {
    // A probe failure must never downgrade a real block into a retry loop.
    return true;
  }
}
