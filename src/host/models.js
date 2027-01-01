/** NUAA model catalog and the settings-backed exposure selection. */
import {
  GATEWAY_LARGE_CONTEXT_LIMIT, GATEWAY_MAX_COMPLETION_TOKENS, GATEWAY_OUTPUT_TOKEN_CAP,
  GATEWAY_TOTAL_LIMIT, PRIMARY_PROVIDER,
} from './constants.js';
import { publicNuaaPricing } from './pricing.js';

/** The seven levels DSH understands (0.3.0-rc.2 and 0.4.0-alpha.1), mapped to what the NUAA gateway accepts. */
export const NUAA_REASONING_EFFORTS = Object.freeze({
  off: null,
  minimal: 'minimal',
  low: 'low',
  medium: 'medium',
  high: 'high',
  xhigh: 'xhigh',
  max: 'max',
});

/** The provider-default thinking level; explicit per-session choices override it. */
export const NUAA_DEFAULT_REASONING = 'high';

/**
 * Live /v1/models metadata captured on 2026-12-14, in UI order. The gateway's
 * catalog values are much larger than the effective combined limit observed
 * for deepseek-v4.1-flash, so most models are capped at the documented 272144.
 * The four models in NUAA_LARGE_CONTEXT_MODEL_IDS use their advertised 1.02M
 * context window per the 2026-12-14 user request (not individually re-measured
 * against the gateway).
 * DSH only knows text and image input; audio/video/file are intentionally not
 * advertised even when the upstream lists them.
 */
const ADVERTISED = [
  { id: 'deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash', vendor: 'deepseek', context: 1000000, output: 384000, image: true },
  { id: 'deepseek-flash', name: 'DeepSeek Flash', vendor: 'deepseek', context: 1024000, output: 1024000, image: true },
  { id: 'deepseek-v4-pro-0813', name: 'DeepSeek V4 Pro 0813', vendor: 'deepseek', context: 1024000, output: 1024000, image: false },
  { id: 'deepseek/deepseek-v4-pro-0813', name: 'DeepSeek V4 Pro 0813（前缀别名）', vendor: 'deepseek', context: 1024000, output: 1024000, image: false },
  { id: 'deepseek/deepseek-v4.1-flash', name: 'DeepSeek V4.1 Flash（前缀别名）', vendor: 'deepseek', context: 1024000, output: 1024000, image: true },
  { id: 'glm-5.3', name: 'GLM-5.3', vendor: 'zhipu', context: 1000000, output: 128000, image: false },
  { id: 'glm-5.3-flash', name: 'GLM-5.3-Flash', vendor: 'zhipu', context: 1000000, output: 128000, image: true },
  { id: 'glm-5.3-flashx', name: 'GLM-5.3-FlashX', vendor: 'zhipu', context: 1000000, output: 128000, image: true },
  { id: 'glm-5.4', name: 'GLM-5.4', vendor: 'zhipu', context: 1000000, output: 128000, image: true },
  { id: 'kimi-k2.7-code-highspeed', name: 'Kimi K2.7 Code Highspeed', vendor: 'moonshot', context: 256000, output: 256000, image: true },
  { id: 'kimi-k2.8-preview', name: 'Kimi K2.8 Preview', vendor: 'moonshot', context: 1024000, output: 1024000, image: true },
  { id: 'kimi-k3', name: 'Kimi K3', vendor: 'moonshot', context: 1000000, output: 1000000, image: true },
  { id: 'minimax-m3.1-flash', name: 'MiniMax M3.1 Flash', vendor: 'minimax', context: 1000000, output: 512000, image: true },
  { id: 'minimax-m4', name: 'MiniMax M4', vendor: 'minimax', context: 1000000, output: 256000, image: true },
  { id: 'mimo-v2.6-flash', name: 'MiMo V2.6 Flash', vendor: 'xiaomi', context: 1000000, output: 128000, image: true },
  { id: 'mimo-v2.6-pro', name: 'MiMo V2.6 Pro', vendor: 'xiaomi', context: 1000000, output: 128000, image: true },
  { id: 'hy:latest', name: '混元HY系列（最新hy4-flash）', vendor: 'tencent', context: 1024000, output: 1024000, image: false },
  { id: 'step-5', name: 'Step 5', vendor: 'stepfun', context: 1024000, output: 1024000, image: true },
  { id: 'step-5-preview', name: 'Step 5 Preview', vendor: 'stepfun', context: 1000000, output: 64000, image: true },
];

/**
 * Models whose contextWindow is raised to the advertised ~1.02M window
 * (requested 2026-12-14). Their real combined gateway cap is not verified
 * individually; all other models stay at GATEWAY_TOTAL_LIMIT.
 */
export const NUAA_LARGE_CONTEXT_MODEL_IDS = Object.freeze([
  'deepseek-flash',
  'deepseek-v4-pro-0813',
  'deepseek/deepseek-v4-pro-0813',
  'deepseek/deepseek-v4.1-flash',
]);
const LARGE_CONTEXT_IDS = new Set(NUAA_LARGE_CONTEXT_MODEL_IDS);

/**
 * Per-model upper bounds for the settings editor. These follow the gateway's
 * advertised model catalog: the user may lower a limit or raise a conservative
 * default up to the model's own advertisement, but cannot invent a larger
 * capacity. The shipped provider defaults (NUAA_MODELS) remain unchanged until
 * the user explicitly saves settings.
 */
export const NUAA_MODEL_LIMITS = Object.freeze(Object.fromEntries(ADVERTISED.map((entry) => [entry.id, {
  contextWindowMax: Math.min(entry.context, GATEWAY_LARGE_CONTEXT_LIMIT),
  maxTokensMax: Math.min(entry.output, GATEWAY_LARGE_CONTEXT_LIMIT, GATEWAY_MAX_COMPLETION_TOKENS),
}])));

function effortMap() {
  return { ...NUAA_REASONING_EFFORTS };
}

function buildCatalog() {
  return ADVERTISED.map((entry) => ({
    id: entry.id,
    name: entry.name,
    vendor: entry.vendor,
    contextWindow: Math.min(entry.context, LARGE_CONTEXT_IDS.has(entry.id)
      ? GATEWAY_LARGE_CONTEXT_LIMIT
      : GATEWAY_TOTAL_LIMIT),
    maxTokens: Math.min(entry.output, GATEWAY_OUTPUT_TOKEN_CAP),
    input: entry.image ? ['text', 'image'] : ['text'],
    reasoningEfforts: effortMap(),
  }));
}

/** The canonical 19-model NUAA catalog used by tests, the picker and settings writes. */
export const NUAA_MODELS = buildCatalog();

/** Ids in canonical order. */
export const NUAA_MODEL_IDS = Object.freeze(NUAA_MODELS.map((model) => model.id));
/** The llm-pi-ai "models" entry for one canonical model. */
export function nuaaModelConfig(model) {
  return {
    id: model.id,
    name: model.name,
    contextWindow: model.contextWindow,
    maxTokens: model.maxTokens,
    input: [...model.input],
    reasoningEfforts: { ...model.reasoningEfforts },
  };
}

/** Copy the public catalog fields for an HTTP response. */
export function publicNuaaModels(catalog = null) {
  const source = catalog !== null && catalog !== undefined && typeof catalog.models === 'function'
    ? catalog.models() : NUAA_MODELS;
  return source.map((model) => {
    const entry = {
      ...model,
      input: [...model.input],
      reasoningEfforts: { ...model.reasoningEfforts },
      limits: model.limits !== undefined && model.limits !== null
        ? { ...model.limits } : { ...NUAA_MODEL_LIMITS[model.id] },
    };
    if (model.gateway !== undefined && model.gateway !== null) {
      entry.gateway = {
        ...model.gateway,
        inputModalities: Array.isArray(model.gateway.inputModalities) ? [...model.gateway.inputModalities] : [],
      };
    }
    return entry;
  });
}

function jsonClone(value) {
  return JSON.parse(JSON.stringify(value));
}

/** Clamp a model entry's maxTokens to the gateway hard cap and below its contextWindow. */
function clampedModelMaxTokens(model) {
  if (model === null || typeof model !== 'object' || !Number.isSafeInteger(model.maxTokens)) return model;
  const contextCap = Number.isSafeInteger(model.contextWindow) && model.contextWindow > 1
    ? model.contextWindow - 1
    : GATEWAY_MAX_COMPLETION_TOKENS;
  const cap = Math.min(GATEWAY_MAX_COMPLETION_TOKENS, contextCap);
  if (model.maxTokens <= cap) return model;
  return { ...model, maxTokens: cap };
}

/**
 * Clamp a provider request's maxTokens to the gateway hard cap. The returned
 * copy is used by the llm/stream wrapper and preserves every other option.
 */
export function clampNuaaRequestMaxTokens(options) {
  if (options === null || typeof options !== 'object') return options;
  if (typeof options.maxTokens !== 'number' || !Number.isFinite(options.maxTokens)
    || options.maxTokens <= GATEWAY_MAX_COMPLETION_TOKENS) {
    return options;
  }
  return { ...options, maxTokens: GATEWAY_MAX_COMPLETION_TOKENS };
}

/**
 * Repair maxTokens values already saved in DSH settings. Profiles written by
 * older builds may contain a nominal 1024000 (or 1023999) cap that the gateway
 * rejects; startup clamps them without touching any other field.
 *
 * Never await this inside `plugin.apply`: `settings.mutate` goes through
 * `configEditor.edit` → `hmr.runExclusive`, and during startup the HMR
 * configuration refresh is itself waiting on `loader.await()` (which waits for
 * `apply` to return), so awaiting the write inside `apply` deadlocks boot.
 * Use {@link scheduleNuaaModelMaxTokenRepair} instead.
 */
export async function repairNuaaModelMaxTokens(ctx) {
  const found = readDescriptor(ctx);
  if (found.ok !== true) return found;
  const { settings, location } = found;
  if (settings.writable === false) return { ok: false, error: 'READ_ONLY' };
  const models = Array.isArray(location.profile.models) ? location.profile.models : [];
  let changed = 0;
  const next = models.map((model) => {
    const clamped = clampedModelMaxTokens(model);
    if (clamped !== model) changed += 1;
    return clamped;
  });
  if (changed === 0) return { ok: true, changed: 0 };
  if (typeof settings.mutate !== 'function') return { ok: false, error: 'SETTINGS_UNSUPPORTED' };
  try {
    await settings.mutate(location.ns, [{
      op: 'set',
      path: [...location.settingsPath, 'models'],
      value: next,
    }], location.revision);
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'SETTINGS_CONFLICT') {
      return { ok: false, error: 'STALE' };
    }
    return {
      ok: false,
      error: 'SAVE_FAILED',
      message: error instanceof Error ? error.message : String(error),
    };
  }
  return { ok: true, changed };
}

/** Delay before the startup repair write runs; applied after `apply` returns. */
export const STARTUP_REPAIR_DELAY_MS = 1000;

/**
 * Schedule the persisted maxTokens repair after plugin startup.
 *
 * The timer defers the `settings.mutate` write out of `apply` so the host can
 * finish its startup HMR/config operation and reach ready state first; the
 * returned disposer cancels the pending timer (`ctx.effect`).
 * @param ctx - Plugin context (settings/llm services are read when the timer fires).
 * @param options - Optional `delayMs` override for tests.
 * @returns Disposer cancelling the pending timer.
 */
export function scheduleNuaaModelMaxTokenRepair(ctx, options = {}) {
  const delayMs = Number.isFinite(options.delayMs) ? options.delayMs : STARTUP_REPAIR_DELAY_MS;
  const timer = setTimeout(() => {
    void repairNuaaModelMaxTokens(ctx).catch(() => undefined);
  }, delayMs);
  if (timer !== null && typeof timer === 'object' && typeof timer.unref === 'function') timer.unref();
  return () => {
    clearTimeout(timer);
  };
}

function settingsOf(ctx) {
  if (ctx !== null && ctx !== undefined) {
    if (typeof ctx.get === 'function') {
      const byGet = ctx.get('settings');
      if (byGet !== undefined && byGet !== null) return byGet;
    }
    if (ctx.settings !== undefined && ctx.settings !== null) return ctx.settings;
  }
  return undefined;
}

function valueAtPath(value, path) {
  let cursor = value;
  for (const key of path) {
    if (cursor === null || typeof cursor !== 'object') return undefined;
    cursor = cursor[key];
  }
  return cursor;
}

/**
 * Locate the DSH settings namespace and path that own the nuaa provider.
 * Prefer the registry's authoritative directory; fall back to scanning the
 * descriptors (handy for tests and older/minimal Host fixtures).
 */
function locateNuaaSettings(ctx, settings) {
  let rows;
  try { rows = settings.describe(); } catch (error) { return undefined; }
  if (!Array.isArray(rows)) return undefined;
  try {
    const configurable = ctx?.llm?.listConfigurableProviders?.();
    if (Array.isArray(configurable)) {
      const entry = configurable.find((item) => item && item.provider === PRIMARY_PROVIDER);
      if (entry && typeof entry.settingsNs === 'string' && Array.isArray(entry.settingsPath)) {
        const row = rows.find((item) => item && item.ns === entry.settingsNs);
        if (row !== undefined) {
          const profile = valueAtPath(row.value, entry.settingsPath);
          if (profile !== null && typeof profile === 'object') {
            return {
              ns: String(entry.settingsNs),
              settingsPath: [...entry.settingsPath],
              revision: row.revision,
              profile,
            };
          }
        }
      }
    }
  } catch (error) {
    // Fall through to the descriptor scan.
  }
  for (const row of rows) {
    if (row === null || typeof row !== 'object' || row.value === null || typeof row.value !== 'object') continue;
    const providers = row.value.providers;
    if (providers === null || typeof providers !== 'object') continue;
    const profile = providers[PRIMARY_PROVIDER];
    if (profile !== null && typeof profile === 'object') {
      return {
        ns: String(row.ns),
        settingsPath: ['providers', PRIMARY_PROVIDER],
        revision: row.revision,
        profile,
      };
    }
  }
  return undefined;
}

function readDescriptor(ctx) {
  const settings = settingsOf(ctx);
  if (settings === undefined || typeof settings.describe !== 'function') {
    return { ok: false, error: 'SETTINGS_UNAVAILABLE' };
  }
  let location;
  try { location = locateNuaaSettings(ctx, settings); }
  catch (error) { return { ok: false, error: 'SETTINGS_READ_FAILED', message: error instanceof Error ? error.message : String(error) }; }
  if (location === undefined) return { ok: false, error: 'PROVIDER_NOT_FOUND' };
  return { ok: true, settings, location };
}

/** Learn names already saved in DSH settings without overriding lock-file names. */
function seedCatalogNames(catalog, location) {
  if (catalog === null || catalog === undefined || typeof catalog.seedNames !== 'function') return;
  const models = location !== null && location !== undefined && Array.isArray(location.profile.models)
    ? location.profile.models : [];
  const names = {};
  for (const model of models) {
    if (model !== null && typeof model === 'object' && typeof model.id === 'string'
      && typeof model.name === 'string' && model.name.trim() !== '') {
      names[model.id] = model.name;
    }
  }
  if (Object.keys(names).length > 0) catalog.seedNames(names);
}

function stateFromLocation(location, catalog = null) {
  const modelList = catalog !== null && catalog !== undefined && typeof catalog.models === 'function'
    ? catalog.models() : NUAA_MODELS;
  const models = Array.isArray(location.profile.models) ? location.profile.models : [];
  const byId = new Map();
  for (const model of models) {
    if (model !== null && typeof model === 'object' && typeof model.id === 'string' && !byId.has(model.id)) {
      byId.set(model.id, model);
    }
  }
  const present = new Set(byId.keys());
  const settings = {};
  for (const canonical of modelList) {
    const entry = byId.get(canonical.id);
    settings[canonical.id] = {
      contextWindow: entry !== undefined && Number.isSafeInteger(entry.contextWindow) && entry.contextWindow > 0
        ? entry.contextWindow : canonical.contextWindow,
      maxTokens: entry !== undefined && Number.isSafeInteger(entry.maxTokens) && entry.maxTokens > 0
        ? entry.maxTokens : canonical.maxTokens,
    };
  }
  const reasoning = typeof location.profile.reasoning === 'string'
    && Object.prototype.hasOwnProperty.call(NUAA_REASONING_EFFORTS, location.profile.reasoning)
    ? location.profile.reasoning : 'off';
  return {
    ok: true,
    provider: PRIMARY_PROVIDER,
    models: publicNuaaModels(catalog),
    enabled: modelList.filter((model) => present.has(model.id)).map((model) => model.id),
    revision: typeof location.revision === 'number' ? location.revision : null,
    writable: true,
    reasoning,
    settings,
    pricing: publicNuaaPricing(),
  };
}

/** Describe the current model exposure selection for the picker. */
export function readNuaaModelState(ctx, catalog = null) {
  const found = readDescriptor(ctx);
  if (found.ok !== true) return found;
  seedCatalogNames(catalog, found.location);
  const state = stateFromLocation(found.location, catalog);
  state.writable = found.settings.writable !== false;
  return state;
}

function isPlainObject(value) {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

function effectiveSetting(entry, canonical, field) {
  return entry !== undefined && Number.isSafeInteger(entry[field]) && entry[field] > 0
    ? entry[field]
    : canonical[field];
}

/**
 * Validate optional per-model settings before a write. Values are bounded by
 * the model's advertised catalog limits, and maxTokens must leave input room.
 * A partial settings object is accepted; omitted fields keep the effective
 * current value from the provider entry or canonical default.
 */
function validateModelSettings(input, enabledSet, existingModels, models = NUAA_MODELS) {
  if (input === undefined) return { ok: true, settings: null };
  if (!isPlainObject(input)) return { ok: false, error: 'INVALID_SETTINGS' };
  const modelList = Array.isArray(models) ? models : NUAA_MODELS;
  const byModelId = new Map(modelList.map((model) => [model.id, model]));
  const present = new Map();
  for (const model of Array.isArray(existingModels) ? existingModels : []) {
    if (model !== null && typeof model === 'object' && typeof model.id === 'string' && !present.has(model.id)) {
      present.set(model.id, model);
    }
  }
  const normalized = new Map();
  for (const [id, value] of Object.entries(input)) {
    const canonical = byModelId.get(id);
    if (canonical === undefined) return { ok: false, error: 'UNKNOWN_MODEL', id };
    if (!enabledSet.has(id)) return { ok: false, error: 'MODEL_NOT_ENABLED', id };
    if (!isPlainObject(value)) return { ok: false, error: 'INVALID_SETTINGS', id };
    for (const key of Object.keys(value)) {
      if (key !== 'contextWindow' && key !== 'maxTokens') return { ok: false, error: 'INVALID_SETTINGS', id, field: key };
      if (value[key] === undefined) continue;
      if (!Number.isSafeInteger(value[key]) || value[key] < 1) {
        return { ok: false, error: key === 'contextWindow' ? 'INVALID_CONTEXT_WINDOW' : 'INVALID_MAX_TOKENS', id, field: key };
      }
    }
    const existing = present.get(id);
    const limits = canonical.limits !== undefined && canonical.limits !== null
      ? canonical.limits
      : (NUAA_MODEL_LIMITS[id] || {
        contextWindowMax: canonical.contextWindow,
        maxTokensMax: canonical.maxTokens,
      });
    const contextWindow = value.contextWindow !== undefined
      ? value.contextWindow : effectiveSetting(existing, canonical, 'contextWindow');
    const maxTokens = value.maxTokens !== undefined
      ? value.maxTokens : effectiveSetting(existing, canonical, 'maxTokens');
    if (value.contextWindow !== undefined && contextWindow > limits.contextWindowMax) {
      return { ok: false, error: 'CONTEXT_WINDOW_TOO_LARGE', id, field: 'contextWindow', limit: limits.contextWindowMax };
    }
    if (value.maxTokens !== undefined && maxTokens > limits.maxTokensMax) {
      return { ok: false, error: 'MAX_TOKENS_TOO_LARGE', id, field: 'maxTokens', limit: limits.maxTokensMax };
    }
    if (maxTokens >= contextWindow) {
      return { ok: false, error: 'MAX_TOKENS_EXCEEDS_CONTEXT', id, field: 'maxTokens' };
    }
    normalized.set(id, { contextWindow, maxTokens });
  }
  return { ok: true, settings: normalized };
}

function composeModels(existingModels, enabledSet, settingsOverrides, models = NUAA_MODELS) {
  const modelList = Array.isArray(models) ? models : NUAA_MODELS;
  const knownIds = new Set(modelList.map((model) => model.id));
  const existing = Array.isArray(existingModels) ? existingModels : [];
  const byId = new Map();
  for (const model of existing) {
    if (model !== null && typeof model === 'object' && typeof model.id === 'string' && !byId.has(model.id)) {
      byId.set(model.id, model);
    }
  }
  const next = [];
  for (const canonical of modelList) {
    if (!enabledSet.has(canonical.id)) continue;
    const base = nuaaModelConfig(canonical);
    const present = byId.get(canonical.id);
    const chosen = present === undefined ? base : { ...base, ...jsonClone(present) };
    if (canonical.nameFromGateway === true
      || (canonical.gateway !== undefined && canonical.gateway !== null)) {
      chosen.name = canonical.name;
    }
    const override = settingsOverrides instanceof Map ? settingsOverrides.get(canonical.id) : undefined;
    if (override !== undefined) {
      chosen.contextWindow = override.contextWindow;
      chosen.maxTokens = override.maxTokens;
    }
    next.push(chosen);
  }
  for (const model of existing) {
    if (model === null || typeof model !== 'object' || typeof model.id !== 'string') continue;
    if (!knownIds.has(model.id)) next.push(jsonClone(model));
  }
  return next;
}

/**
 * Persist the picked model ids into DSH's llm-pi-ai provider settings. The
 * official SettingsForms.write path handles layering, validation and the
 * loader's live reload, so no adapter internals are touched.
 */
export async function saveNuaaModelState(ctx, input, expectedRevision, catalog = null) {
  const modelList = catalog !== null && catalog !== undefined && typeof catalog.models === 'function'
    ? catalog.models() : NUAA_MODELS;
  const knownIds = new Set(modelList.map((model) => model.id));
  const request = isPlainObject(input) ? input : undefined;
  const enabled = request !== undefined ? request.enabled : undefined;
  if (!Array.isArray(enabled) || enabled.some((id) => typeof id !== 'string')) {
    return { ok: false, error: 'INVALID_SELECTION' };
  }
  const unique = new Set(enabled);
  if (unique.size !== enabled.length) return { ok: false, error: 'INVALID_SELECTION' };
  if (enabled.length === 0) return { ok: false, error: 'EMPTY_SELECTION' };
  for (const id of enabled) if (!knownIds.has(id)) return { ok: false, error: 'UNKNOWN_MODEL', id };
  if (expectedRevision !== undefined && expectedRevision !== null && typeof expectedRevision !== 'number') {
    return { ok: false, error: 'INVALID_REVISION' };
  }
  if (request.reasoning !== undefined && (typeof request.reasoning !== 'string'
    || !Object.prototype.hasOwnProperty.call(NUAA_REASONING_EFFORTS, request.reasoning))) {
    return { ok: false, error: 'INVALID_REASONING' };
  }
  const found = readDescriptor(ctx);
  if (found.ok !== true) return found;
  seedCatalogNames(catalog, found.location);
  const { settings, location } = found;
  if (expectedRevision !== undefined && expectedRevision !== null && expectedRevision !== location.revision) {
    return { ...stateFromLocation(location, catalog), writable: settings.writable !== false, ok: false, error: 'STALE' };
  }
  const configured = validateModelSettings(request.settings, unique, location.profile.models, modelList);
  if (configured.ok !== true) return configured;
  const nextModels = composeModels(location.profile.models, unique, configured.settings, modelList);
  const path = [...location.settingsPath, 'models'];
  const operations = [{ op: 'set', path, value: nextModels }];
  if (request.reasoning !== undefined) {
    operations.push({ op: 'set', path: [...location.settingsPath, 'reasoning'], value: request.reasoning });
  }
  try {
    if (typeof settings.mutate !== 'function') {
      return { ok: false, error: 'SETTINGS_UNSUPPORTED' };
    }
    await settings.mutate(location.ns, operations, location.revision);
  } catch (error) {
    if (error !== null && typeof error === 'object' && error.code === 'SETTINGS_CONFLICT') {
      const now = readNuaaModelState(ctx, catalog);
      if (now.ok === true) return { ...now, ok: false, error: 'STALE' };
      return { ok: false, error: 'STALE' };
    }
    return {
      ok: false,
      error: 'SAVE_FAILED',
      message: error instanceof Error ? error.message : String(error),
    };
  }
  const after = readNuaaModelState(ctx, catalog);
  if (after.ok !== true) return after;
  return { ...after, ok: true, saved: [...enabled] };
}

/** Backwards-compatible selection-only wrapper used by the visibility picker tests. */
export async function saveNuaaModelSelection(ctx, enabled, expectedRevision) {
  return saveNuaaModelState(ctx, { enabled }, expectedRevision);
}
