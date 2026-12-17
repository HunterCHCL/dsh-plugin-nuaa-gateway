'use strict';
/** Client helpers and HTTP calls for the NUAA model visibility picker. */
const {
  MODELS_PATH, MODELS_FETCH_PATH, MODEL_LOCKS_PATH, OPEN_MODELS_EVENT, MODELS_CHANGED_EVENT,
} = require('./constants.cjs');

const VENDOR_LABELS = {
  deepseek: 'DeepSeek',
  zhipu: '智谱 GLM',
  moonshot: 'Kimi (Moonshot)',
  minimax: 'MiniMax',
  xiaomi: '小米 MiMo',
  tencent: '腾讯混元',
  stepfun: '阶跃 StepFun',
};

const VENDOR_ORDER = ['deepseek', 'zhipu', 'moonshot', 'minimax', 'xiaomi', 'tencent', 'stepfun'];

function vendorLabel(vendor) {
  const key = typeof vendor === 'string' ? vendor : '';
  return VENDOR_LABELS[key] || key || '其他';
}

/** Group models for the picker, keeping one stable vendor order. */
function groupModelsByVendor(models) {
  const list = Array.isArray(models) ? models : [];
  const byVendor = new Map();
  for (const model of list) {
    if (model === null || typeof model !== 'object') continue;
    const vendor = typeof model.vendor === 'string' && model.vendor !== '' ? model.vendor : 'other';
    if (!byVendor.has(vendor)) byVendor.set(vendor, []);
    byVendor.get(vendor).push(model);
  }
  const known = VENDOR_ORDER.filter((vendor) => byVendor.has(vendor));
  const extra = [...byVendor.keys()].filter((vendor) => !VENDOR_ORDER.includes(vendor));
  return [...known, ...extra].map((vendor) => ({
    vendor,
    label: vendorLabel(vendor),
    models: byVendor.get(vendor),
  }));
}

/** Case-insensitive substring filter over name, id and vendor. */
function filterModels(models, query) {
  const needle = String(query === undefined || query === null ? '' : query).trim().toLowerCase();
  const list = Array.isArray(models) ? models : [];
  if (needle === '') return list;
  return list.filter((model) => {
    if (model === null || typeof model !== 'object') return false;
    return [model.name, model.id, model.vendor, vendorLabel(model.vendor)]
      .some((value) => typeof value === 'string' && value.toLowerCase().includes(needle));
  });
}

/** Set one checkbox while keeping selection in the catalog's display order. */
function toggleModelId(enabled, id, checked, order) {
  const selected = new Set(Array.isArray(enabled) ? enabled : []);
  if (checked) selected.add(id);
  else selected.delete(id);
  const ordered = Array.isArray(order) ? order : [...selected];
  const result = ordered.filter((entry) => selected.has(entry));
  for (const entry of selected) if (!ordered.includes(entry)) result.push(entry);
  return result;
}

/** Read the current state; throws only for transport/parse failures. */
async function readModelState(fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const response = await doFetch(MODELS_PATH, { credentials: 'include', cache: 'no-store' });
  let body = null;
  try { body = await response.json(); } catch (error) { body = null; }
  if (body === null || typeof body !== 'object') {
    const failure = new Error('HTTP ' + String(response.status));
    failure.status = response.status;
    throw failure;
  }
  return body;
}

/** Save one complete configuration (visibility plus optional settings). */
async function writeModelConfig(config, revision, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const source = config !== null && typeof config === 'object' ? config : {};
  const payload = {
    enabled: Array.isArray(source.enabled) ? source.enabled : [],
    revision,
  };
  if (source.reasoning !== undefined) payload.reasoning = source.reasoning;
  if (source.settings !== undefined) payload.settings = source.settings;
  const response = await doFetch(MODELS_PATH, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify(payload),
  });
  let body = null;
  try { body = await response.json(); } catch (error) { body = null; }
  if (body === null || typeof body !== 'object') {
    return { ok: false, error: 'BAD_RESPONSE', status: response.status };
  }
  if (!response.ok && body.ok !== false) body.ok = false;
  if (!body.ok && typeof body.error !== 'string') body.error = 'HTTP_' + String(response.status);
  return body;
}

/** Save one complete visibility selection, preserving the Host's revision guard. */
async function writeModelState(enabled, revision, fetchImpl) {
  return writeModelConfig({ enabled }, revision, fetchImpl);
}

/** Explicitly ask the Host to pull GET /v1/models and merge its catalog overlay. */
async function fetchGatewayCatalog(fetchImpl) {
  const doFetch = fetchImpl || fetch;
  let response;
  try {
    response = await doFetch(MODELS_FETCH_PATH, {
      method: 'POST',
      credentials: 'include',
      cache: 'no-store',
      headers: { 'content-type': 'application/json' },
      body: '{}',
    });
  } catch (error) {
    return {
      ok: false,
      error: 'FETCH_FAILED',
      message: error instanceof Error ? error.message : String(error),
    };
  }
  let body = null;
  try { body = await response.json(); } catch (error) { body = null; }
  if (body === null || typeof body !== 'object') {
    return { ok: false, error: 'BAD_RESPONSE', status: response.status };
  }
  if (!response.ok && body.ok !== false) body.ok = false;
  if (!body.ok && typeof body.error !== 'string') body.error = 'HTTP_' + String(response.status);
  return body;
}

/** Read the Host-persisted settings lock snapshot. */
async function readModelLocks(fetchImpl) {
  const doFetch = fetchImpl || fetch;
  let response;
  try {
    response = await doFetch(MODEL_LOCKS_PATH, { credentials: 'include', cache: 'no-store' });
  } catch (error) {
    return {
      ok: false,
      error: 'LOCK_READ_FAILED',
      message: error instanceof Error ? error.message : String(error),
    };
  }
  let body = null;
  try { body = await response.json(); } catch (error) { body = null; }
  if (body === null || typeof body !== 'object') {
    return { ok: false, error: 'BAD_RESPONSE', status: response.status };
  }
  if (!response.ok && body.ok !== false) body.ok = false;
  return body;
}

/** Replace the whole Host-side settings lock set. */
async function writeModelLocks(ids, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  let response;
  try {
    response = await doFetch(MODEL_LOCKS_PATH, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ ids: Array.isArray(ids) ? ids : [] }),
    });
  } catch (error) {
    return {
      ok: false,
      error: 'LOCK_WRITE_FAILED',
      message: error instanceof Error ? error.message : String(error),
    };
  }
  let body = null;
  try { body = await response.json(); } catch (error) { body = null; }
  if (body === null || typeof body !== 'object') {
    return { ok: false, error: 'BAD_RESPONSE', status: response.status };
  }
  if (!response.ok && body.ok !== false) body.ok = false;
  if (!body.ok && typeof body.error !== 'string') body.error = 'HTTP_' + String(response.status);
  return body;
}

let pendingReturnFocus = null;

/** Ask the mounted overlay to open; remember where focus should return. */
function openModelPicker(trigger) {
  if (typeof window === 'undefined') return false;
  if (trigger !== undefined && trigger !== null && typeof trigger.focus === 'function') {
    pendingReturnFocus = trigger;
  } else if (typeof document !== 'undefined' && document.activeElement !== null
    && typeof document.activeElement.focus === 'function') {
    pendingReturnFocus = document.activeElement;
  } else {
    pendingReturnFocus = null;
  }
  window.dispatchEvent(new Event(OPEN_MODELS_EVENT));
  return true;
}

/** Claim the focus-restore target exactly once. */
function takePendingReturnFocus() {
  const target = pendingReturnFocus;
  pendingReturnFocus = null;
  return target;
}

/** Tell sibling client controls that the selected model count changed. */
function notifyModelsChanged() {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(MODELS_CHANGED_EVENT));
}

module.exports = {
  VENDOR_LABELS,
  VENDOR_ORDER,
  vendorLabel,
  groupModelsByVendor,
  filterModels,
  toggleModelId,
  readModelState,
  writeModelConfig,
  writeModelState,
  fetchGatewayCatalog,
  readModelLocks,
  writeModelLocks,
  openModelPicker,
  takePendingReturnFocus,
  notifyModelsChanged,
};
