/**
 * Explicit gateway model catalog fetch and in-memory catalog overlay.
 *
 * The shipped 19-model catalog stays canonical. When the user clicks the
 * explicit fetch action, GET /v1/models is read and the nested model_info
 * fields (context_window, max_tokens, display_name, vendor, input_modalities)
 * are merged into a runtime overlay. The overlay is deliberately in-memory:
 * the DSH settings write still persists selected model entries through
 * ctx.settings.mutate, never through this module.
 */
import http from 'node:http';
import https from 'node:https';
import {
  GATEWAY_CATALOG_TIMEOUT_MS, GATEWAY_MAX_COMPLETION_TOKENS, GATEWAY_OUTPUT_TOKEN_CAP,
  GATEWAY_TOTAL_LIMIT,
  MAX_GATEWAY_CATALOG_BODY_BYTES,
} from './constants.js';
import { gatewayBase, resolveGatewayKey } from './quota.js';
import { MODEL_LOCK_MAX_ID_LENGTH, MODEL_LOCK_MAX_NAME_LENGTH } from './model-locks.js';
import { NUAA_MODEL_LIMITS, NUAA_MODELS, NUAA_REASONING_EFFORTS } from './models.js';

function positiveSafeInteger(value) {
  return typeof value === 'number' && Number.isSafeInteger(value) && value > 0 ? value : null;
}

function normalizedModalities(raw) {
  const set = new Set();
  if (Array.isArray(raw)) {
    for (const entry of raw) {
      if (typeof entry === 'string') set.add(entry.trim().toLowerCase());
    }
  }
  return set.has('image') ? ['text', 'image'] : ['text'];
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return '';
  const trimmed = value.trim();
  return trimmed.length > maxLength ? trimmed.slice(0, maxLength) : trimmed;
}

/** Build and validate the gateway /models URL, preserving protocol, host and port. */
export function gatewayModelsUrl(config) {
  let target;
  try {
    target = new URL(gatewayBase(config) + '/models');
  } catch (error) {
    return null;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
  return target;
}

/**
 * Normalize the gateway's nested model_info entries. DSH only understands
 * text and image input, so audio/video/file are intentionally dropped. The
 * capacity values remain advertised nominal values; callers decide how to
 * clamp them for effective defaults.
 */
export function parseGatewayModels(payload) {
  const data = payload !== null && typeof payload === 'object' ? payload.data : undefined;
  if (!Array.isArray(data)) return { ok: false, error: 'BAD_RESPONSE' };
  const models = [];
  const seen = new Set();
  let ignored = 0;
  for (const item of data) {
    if (item === null || typeof item !== 'object' || Array.isArray(item)) {
      ignored += 1;
      continue;
    }
    const id = typeof item.id === 'string' ? item.id.trim() : '';
    if (id === '' || seen.has(id)) {
      ignored += 1;
      continue;
    }
    const info = item.model_info !== null && typeof item.model_info === 'object'
      && !Array.isArray(item.model_info) ? item.model_info : {};
    const displayName = cleanText(info.display_name, 200) || id;
    const vendor = cleanText(info.vendor, 80) || 'other';
    const contextWindow = positiveSafeInteger(info.context_window);
    const maxTokens = positiveSafeInteger(info.max_tokens);
    models.push({
      id,
      displayName,
      vendor,
      contextWindow,
      maxTokens,
      input: normalizedModalities(info.input_modalities),
    });
    seen.add(id);
  }
  if (models.length === 0) return { ok: false, error: 'EMPTY_CATALOG', ignored };
  return { ok: true, models, ignored };
}

/** One key-authenticated GET /v1/models. The key is never logged or returned. */
export async function fetchGatewayModels(ctx, config, deps = {}) {
  const key = await resolveGatewayKey(ctx, config);
  if (key === '') return { ok: false, error: 'NO_KEY' };
  const target = gatewayModelsUrl(config);
  if (target === null) return { ok: false, error: 'BAD_BASE_URL' };
  const timeoutMs = typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
    ? deps.timeoutMs : GATEWAY_CATALOG_TIMEOUT_MS;
  const maxBytes = typeof deps.maxBytes === 'number' && Number.isFinite(deps.maxBytes) && deps.maxBytes > 0
    ? deps.maxBytes : MAX_GATEWAY_CATALOG_BODY_BYTES;
  return new Promise((resolve) => {
    let settled = false;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      resolve(value);
    };
    const transport = target.protocol === 'http:' ? http : https;
    let request;
    try {
      request = transport.request({
        hostname: target.hostname,
        ...(target.port === '' ? {} : { port: Number(target.port) }),
        path: target.pathname + target.search,
        method: 'GET',
        family: 4,
        timeout: timeoutMs,
        headers: {
          authorization: 'Bearer ' + key,
          'user-agent': 'dsh-nuaa-gateway-catalog',
          accept: 'application/json',
        },
      }, (response) => {
        let body = '';
        let bytes = 0;
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          bytes += Buffer.byteLength(chunk);
          if (bytes > maxBytes) {
            response.destroy();
            finish({ ok: false, error: 'RESPONSE_TOO_LARGE' });
            return;
          }
          body += chunk;
        });
        response.on('error', () => finish({ ok: false, error: 'RESPONSE_ERROR' }));
        response.on('aborted', () => finish({ ok: false, error: 'RESPONSE_ABORTED' }));
        response.on('end', () => {
          if (settled) return;
          if (response.statusCode !== 200) {
            finish({ ok: false, error: 'HTTP ' + String(response.statusCode), status: response.statusCode });
            return;
          }
          let parsed;
          try {
            parsed = JSON.parse(body);
          } catch (error) {
            finish({ ok: false, error: 'BAD_JSON' });
            return;
          }
          const normalized = parseGatewayModels(parsed);
          if (normalized.ok !== true) {
            finish(normalized);
            return;
          }
          const now = typeof deps.now === 'function' ? deps.now() : Date.now();
          finish({
            ok: true,
            fetchedAt: new Date(now).toISOString(),
            models: normalized.models,
            ignored: normalized.ignored,
          });
        });
      });
    } catch (error) {
      finish({ ok: false, error: error instanceof Error ? (error.code ?? error.message) : String(error) });
      return;
    }
    request.on('timeout', () => {
      request.destroy();
      finish({ ok: false, error: 'TIMEOUT' });
    });
    request.on('error', (error) => {
      finish({ ok: false, error: error instanceof Error ? (error.code ?? error.message) : String(error) });
    });
    request.end();
  });
}

function effortMap() {
  return { ...NUAA_REASONING_EFFORTS };
}

function builtinEntry(model, raw, missing, persistedName) {
  const limits = { ...NUAA_MODEL_LIMITS[model.id] };
  const advertisedContext = raw !== undefined ? positiveSafeInteger(raw.contextWindow) : null;
  const advertisedMax = raw !== undefined ? positiveSafeInteger(raw.maxTokens) : null;
  const displayName = raw !== undefined ? raw.displayName
    : (typeof persistedName === 'string' && persistedName.trim() !== '' ? persistedName.trim() : model.name);
  const nameFromGateway = raw !== undefined
    || (typeof persistedName === 'string' && persistedName.trim() !== '');
  if (advertisedContext !== null) {
    limits.contextWindowMax = Math.max(model.contextWindow, advertisedContext);
  }
  if (advertisedMax !== null) {
    limits.maxTokensMax = Math.min(
      Math.max(model.maxTokens, advertisedMax),
      GATEWAY_MAX_COMPLETION_TOKENS,
    );
  }
  return {
    ...model,
    name: displayName,
    nameFromGateway,
    input: [...model.input],
    reasoningEfforts: { ...model.reasoningEfforts },
    limits,
    source: 'builtin',
    gateway: raw !== undefined ? {
      displayName: raw.displayName,
      vendor: raw.vendor,
      contextWindow: advertisedContext,
      maxTokens: advertisedMax,
      inputModalities: [...raw.input],
      missing: missing === true,
    } : null,
    gatewayMissing: missing === true,
  };
}

function extraEntry(raw) {
  const advertisedContext = positiveSafeInteger(raw.contextWindow);
  const advertisedMax = positiveSafeInteger(raw.maxTokens);
  const context = Math.min(advertisedContext !== null ? advertisedContext : GATEWAY_TOTAL_LIMIT, GATEWAY_TOTAL_LIMIT);
  const contextWindow = context >= 2 ? context : GATEWAY_TOTAL_LIMIT;
  const output = Math.min(advertisedMax !== null ? advertisedMax : GATEWAY_OUTPUT_TOKEN_CAP, GATEWAY_OUTPUT_TOKEN_CAP);
  const maxTokens = Math.max(1, Math.min(output, contextWindow - 1));
  return {
    id: raw.id,
    name: raw.displayName,
    nameFromGateway: true,
    vendor: raw.vendor,
    contextWindow,
    maxTokens,
    input: [...raw.input],
    reasoningEfforts: effortMap(),
    limits: {
      contextWindowMax: Math.max(contextWindow, advertisedContext !== null ? advertisedContext : contextWindow),
      maxTokensMax: Math.min(
        Math.max(maxTokens, advertisedMax !== null ? advertisedMax : maxTokens),
        GATEWAY_MAX_COMPLETION_TOKENS,
      ),
    },
    source: 'gateway',
    gateway: {
      displayName: raw.displayName,
      vendor: raw.vendor,
      contextWindow: advertisedContext,
      maxTokens: advertisedMax,
      inputModalities: [...raw.input],
      missing: false,
    },
    gatewayMissing: false,
  };
}

/**
 * One runtime catalog overlay. refresh() updates the known gateway entries and
 * keeps previously discovered models (marking those no longer returned as
 * missing) so a saved new model stays manageable for the rest of this run.
 */
export function createGatewayCatalog(options = {}) {
  let fetchedAt = null;
  const fetchedById = new Map();
  const extraOrder = [];
  let missingIds = new Set();
  let lastIgnored = 0;
  const persistedNames = new Map();
  function addPersistedNames(raw, onlyMissing) {
    if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) return;
    for (const [rawId, rawName] of Object.entries(raw)) {
      const id = typeof rawId === 'string' ? rawId.trim() : '';
      const name = typeof rawName === 'string' ? rawName.trim() : '';
      if (id === '' || id.length > MODEL_LOCK_MAX_ID_LENGTH
        || name === '' || name.length > MODEL_LOCK_MAX_NAME_LENGTH) continue;
      if (onlyMissing && persistedNames.has(id)) continue;
      persistedNames.set(id, name);
    }
  }
  if (options !== null && typeof options === 'object') addPersistedNames(options.names, false);

  function models() {
    const builtins = NUAA_MODELS.map((model) => {
      const raw = fetchedById.get(model.id);
      const missing = fetchedAt !== null && missingIds.has(model.id);
      return builtinEntry(model, raw, missing, persistedNames.get(model.id));
    });
    const usedNames = new Set();
    for (const entry of builtins) {
      if (usedNames.has(entry.name)) entry.name = entry.name + ' (' + entry.id + ')';
      usedNames.add(entry.name);
    }
    const extras = [];
    for (const id of extraOrder) {
      const raw = fetchedById.get(id);
      if (raw === undefined) continue;
      const entry = extraEntry(raw);
      if (usedNames.has(entry.name)) entry.name = entry.name + ' (' + id + ')';
      usedNames.add(entry.name);
      entry.gatewayMissing = fetchedAt !== null && missingIds.has(id);
      if (entry.gateway !== null) entry.gateway.missing = entry.gatewayMissing;
      extras.push(entry);
    }
    return [...builtins, ...extras];
  }

  async function refresh(ctx, config, deps = {}) {
    const result = await fetchGatewayModels(ctx, config, deps);
    if (result.ok !== true) return result;
    const previousIds = new Set(models().map((model) => model.id));
    const responseIds = new Set(result.models.map((model) => model.id));
    const nextMissing = new Set();
    for (const id of previousIds) {
      if (!responseIds.has(id)) nextMissing.add(id);
    }
    for (const raw of result.models) {
      fetchedById.set(raw.id, raw);
      if (!NUAA_MODELS.some((model) => model.id === raw.id) && !extraOrder.includes(raw.id)) {
        extraOrder.push(raw.id);
      }
      nextMissing.delete(raw.id);
    }
    missingIds = nextMissing;
    fetchedAt = result.fetchedAt;
    lastIgnored = typeof result.ignored === 'number' ? result.ignored : 0;
    const nextModels = models();
    return {
      ok: true,
      fetchedAt,
      summary: {
        gatewayCount: result.models.length,
        catalogTotal: nextModels.length,
        added: result.models.map((model) => model.id).filter((id) => !previousIds.has(id)),
        missing: [...missingIds],
        ignored: lastIgnored,
      },
    };
  }

  function reset() {
    fetchedAt = null;
    fetchedById.clear();
    extraOrder.length = 0;
    missingIds = new Set();
    lastIgnored = 0;
  }

  function names() {
    const map = {};
    for (const model of models()) {
      if (model.id.length > MODEL_LOCK_MAX_ID_LENGTH || model.name.length > MODEL_LOCK_MAX_NAME_LENGTH) continue;
      map[model.id] = model.name;
    }
    return map;
  }

  /** Add names learned from DSH settings without overriding lock-file names. */
  function seedNames(raw) {
    addPersistedNames(raw, true);
  }

  return { refresh, models, reset, names, seedNames };
}
