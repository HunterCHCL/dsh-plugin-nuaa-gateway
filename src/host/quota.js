/** Gateway key resolution and the /v1/me quota side query. */
import { createHash } from 'node:crypto';
import {
  DEFAULT_BASE_URL, DEFAULT_KEY_ENV, MAX_ACCOUNT_BODY_BYTES, QUOTA_CACHE_MS,
} from './constants.js';
import { requestGatewayJson } from './gateway-http.js';
import { state } from './state.js';

/** Resolve a trimmed string field from this plugin's row config. */
function configText(config, field) {
  return config !== null && config !== undefined && typeof config === 'object' &&
    typeof config[field] === 'string' && config[field].trim() !== ''
    ? config[field].trim()
    : '';
}

/** The API key for side queries when only the environment is consulted (kept for pure tests). */
export function gatewayKey(config) {
  const direct = configText(config, 'apiKey');
  if (direct !== '') return direct;
  const envName = configText(config, 'apiKeyEnv') || DEFAULT_KEY_ENV;
  const fromEnv = process.env[envName];
  return typeof fromEnv === 'string' ? fromEnv.trim() : '';
}

/**
 * The gateway key for side queries, resolved the way the LLM adapters do it:
 * config.apiKey -> credentials.resolve(apiKeyEnv) -> process.env[apiKeyEnv].
 */
export async function resolveGatewayKey(ctx, config) {
  const direct = configText(config, 'apiKey');
  if (direct !== '') return direct;
  const envName = configText(config, 'apiKeyEnv') || DEFAULT_KEY_ENV;
  const credentials = typeof ctx?.get === 'function' ? ctx.get('credentials') : undefined;
  if (credentials !== undefined && credentials !== null && typeof credentials.resolve === 'function') {
    try {
      const hit = await credentials.resolve(envName);
      const stored = typeof hit?.value === 'string' ? hit.value.trim() : '';
      if (stored !== '') return stored;
    } catch (error) {
      // A store that cannot answer is not fatal: the environment still may.
    }
  }
  const fromEnv = process.env[envName];
  return typeof fromEnv === 'string' ? fromEnv.trim() : '';
}

/** The gateway API base, honouring a row override and trimming trailing slashes. */
export function gatewayBase(config) {
  const configured = configText(config, 'baseURL') || DEFAULT_BASE_URL;
  return configured.replace(/\/+$/, '');
}

/** Build and validate the /me URL, preserving protocol, host and port. */
export function gatewayAccountUrl(config) {
  let target;
  try {
    target = new URL(gatewayBase(config) + '/me');
  } catch (error) {
    return null;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
  return target;
}

/**
 * One key-authenticated GET /v1/me: the account's cycle budget and wallet.
 * Uses URL protocol and port too, so a configured local/custom endpoint works.
 * @param {number | { timeoutMs?: number, maxBytes?: number, signal?: AbortSignal }} [options]
 */
export async function fetchGatewayAccount(ctx, config, options = {}) {
  const deps = typeof options === 'number'
    ? { timeoutMs: options }
    : (options !== null && typeof options === 'object' ? options : {});
  const timeoutMs = typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
    ? deps.timeoutMs : 6000;
  const maxBytes = typeof deps.maxBytes === 'number' && Number.isFinite(deps.maxBytes) && deps.maxBytes > 0
    ? deps.maxBytes : MAX_ACCOUNT_BODY_BYTES;
  const key = await resolveGatewayKey(ctx, config);
  if (key === '') return { ok: false, error: 'NO_KEY' };
  const target = gatewayAccountUrl(config);
  if (target === null) return { ok: false, error: 'BAD_BASE_URL' };
  const result = await requestGatewayJson({
    url: target,
    method: 'GET',
    headers: {
      authorization: 'Bearer ' + key,
      accept: 'application/json',
      'user-agent': 'dsh-nuaa-gateway-quota',
    },
    timeoutMs,
    maxBytes,
    signal: deps.signal,
    secrets: [key],
  });
  if (result.ok === true) return { ok: true, account: result.json };
  if (result.kind === 'http') return { ok: false, error: 'HTTP ' + String(result.status), status: result.status };
  if (result.kind === 'too_large') return { ok: false, error: result.error, limit: result.limit };
  return { ok: false, error: typeof result.error === 'string' ? result.error : 'NETWORK' };
}

/** 16804 -> 16,804 without pulling in Intl surprises for a plain number. */
export function groupDigits(value) {
  const rounded = Math.round(value);
  const text = String(Math.abs(rounded));
  const grouped = text.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return (rounded < 0 ? '-' : '') + grouped;
}

/**
 * Format the gateway reset timestamp as an Asia/Shanghai HH:mm clock.
 * Handles +00, +08:00, Z and both space/T separators; invalid input yields ''.
 */
export function formatResetClock(resetSource) {
  if (typeof resetSource !== 'string' || resetSource.trim() === '') return '';
  let iso = resetSource.trim().replace(' ', 'T');
  if (/[+-]\d{2}$/.test(iso)) iso += ':00';
  const at = new Date(iso);
  if (Number.isNaN(at.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Asia/Shanghai', hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(at);
  } catch (error) {
    const local = new Date(at.getTime() + 8 * 60 * 60 * 1000);
    return String(local.getUTCHours()).padStart(2, '0') + ':' + String(local.getUTCMinutes()).padStart(2, '0');
  }
}

/** Turn the /v1/me payload into the one line the chip shows. */
export function quotaView(account) {
  const max = Number(account?.budget_max);
  const spent = Number(account?.budget_spent);
  const wallet = Number(account?.wallet_balance);
  if (!Number.isFinite(max) || !Number.isFinite(spent) || max <= 0) {
    return { ok: false, error: 'UNEXPECTED_SHAPE' };
  }
  const remaining = Math.max(0, max - spent);
  const percent = (remaining / max) * 100;
  const reset = formatResetClock(typeof account?.budget_reset_at === 'string' ? account.budget_reset_at : '');
  const segments = [
    '周期 ' + Math.round(remaining * 100) + '/' + Math.round(max * 100) +
      '（' + percent.toFixed(1) + '%）',
    Number.isFinite(wallet) ? '临时 ' + groupDigits(wallet * 100) : '',
    reset === '' ? '' : reset + ' 重置',
  ].filter((part) => part !== '');
  return {
    ok: true,
    periodRemaining: remaining,
    periodMax: max,
    periodPercent: Number(percent.toFixed(2)),
    percent: Number(percent.toFixed(2)),
    wallet: Number.isFinite(wallet) ? wallet * 100 : null,
    resetAt: reset,
    text: segments.join(' · '),
  };
}

/** Quota behind a short cache, or the reason it is unavailable. */
export async function quotaStatus(ctx, config) {
  // Scope the cache to a hash of the resolved credential and the base URL:
  // a changed key must not keep serving the previous account's numbers.
  const key = await resolveGatewayKey(ctx, config);
  const scope = createHash('sha256').update(key).digest('hex') + '|' + gatewayBase(config);
  const now = Date.now();
  if (state.quotaCache.value !== null && state.quotaCache.scope === scope &&
    now - state.quotaCache.at < QUOTA_CACHE_MS) {
    return { ...state.quotaCache.value, cached: true };
  }
  let result;
  try {
    result = await fetchGatewayAccount(ctx, config);
  } catch (error) {
    result = { ok: false, error: error instanceof Error ? (error.code ?? error.message) : String(error) };
  }
  const value = result.ok === true ? quotaView(result.account) : { ok: false, error: result.error };
  state.quotaCache = { at: now, scope, value };
  return { ...value, cached: false };
}
