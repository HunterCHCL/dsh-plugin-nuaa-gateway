/** Campus status cache, hints, and the composer chip's EasyConnect launcher. */
import { existsSync } from 'node:fs';
import { CAMPUS_CACHE_MS, DEFAULT_EASYCONNECT } from './constants.js';
import { state } from './state.js';
import { campusState } from './probes.js';
import { clientRunning, startEasyConnect } from './process.js';
import { quotaStatus } from './quota.js';

/** The configured EasyConnect path, or the documented default. */
export function easyConnectPath(config) {
  return config !== null && config !== undefined && typeof config === 'object' &&
    typeof config.easyConnectPath === 'string' && config.easyConnectPath.trim() !== ''
    ? config.easyConnectPath.trim()
    : DEFAULT_EASYCONNECT;
}

/** Human-readable hint for one campus verdict. */
export function campusHint(verdict) {
  if (verdict === 'campus') return '校内或校 VPN 可达，NUAA 网关可用';
  if (verdict === 'off-campus') {
    return '校外访问被拒（HTTP 483）：连接校园网，或启动 EasyConnect 登录 v.nuaa.edu.cn';
  }
  return '网关不可达：检查网络，或启动 EasyConnect 后重试';
}

/**
 * Campus verdict plus the facts the composer chip needs, behind a short cache.
 * Deliberately does not query the quota: the connect path must not wait for a
 * unrelated authenticated request before it can launch the client.
 * @param config - this plugin's row config
 * @param deps - optional test seam { probe, running }
 */
async function campusProbe(config, deps = {}) {
  const now = Date.now();
  const cached = state.campusCache;
  if (cached.value !== null && now - cached.at < CAMPUS_CACHE_MS) {
    return { ...cached.value, cached: true };
  }
  const probeState = typeof deps.probe === 'function' ? deps.probe : campusState;
  const runningState = typeof deps.running === 'function' ? deps.running : clientRunning;
  const current = await probeState();
  const value = {
    verdict: current.verdict,
    hint: campusHint(current.verdict),
    httpStatus: current.httpStatus,
    dnsCampus: current.dnsCampus,
    addresses: current.addresses,
    easyConnect: {
      installed: existsSync(easyConnectPath(config)),
      running: await runningState(),
    },
  };
  state.campusCache = { at: now, value };
  return { ...value, cached: false };
}

/**
 * Campus verdict plus the facts the composer chip needs, behind a short cache.
 * The quota side query and the campus probe are independent, so they run
 * together: a slow authenticated /v1/me no longer adds to the probe's own wait.
 * @param ctx - plugin context
 * @param config - this plugin's row config, used for the quota side query
 * @param deps - optional test seam forwarded to campusProbe
 */
export async function campusStatus(ctx, config, deps = {}) {
  const [probe, quota] = await Promise.all([campusProbe(config, deps), quotaStatus(ctx, config)]);
  return { ...probe, quota };
}

/**
 * Start EasyConnect for the composer chip, reusing a running instance.
 * It never waits for the tunnel, because the chip re-polls instead of
 * blocking the page on a human login. It also never waits for the quota
 * query: the launch decision only needs the campus verdict, and the chip
 * re-polls right after the client starts.
 * @param ctx - plugin context
 * @param config - this plugin's row config.
 * @param deps - optional test seam forwarded to campusProbe
 */
export async function launchCampusClient(ctx, config, deps = {}) {
  const before = await campusProbe(config, deps);
  if (before.verdict === 'campus') {
    return { ...before, started: false, already: true };
  }
  const exe = easyConnectPath(config);
  if (!before.easyConnect.installed) {
    return { ...before, started: false, error: 'client-not-found' };
  }
  const running = before.easyConnect.running;
  if (!running) {
    const launched = await startEasyConnect(exe);
    if (!launched.ok) return { ...before, started: false, error: launched.error };
  }
  // Drop the cache so the next poll reflects the freshly launched client.
  state.campusCache = { at: 0, value: null };
  return { ...before, started: !running, alreadyRunning: running };
}
