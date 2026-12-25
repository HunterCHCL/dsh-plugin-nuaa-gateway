'use strict';
/** Pure validation helpers for per-model limits and the provider reasoning default. */

const REASONING_LEVELS = ['off', 'minimal', 'low', 'medium', 'high', 'xhigh', 'max'];
const REASONING_LABELS = Object.freeze({
  off: 'Off', minimal: 'Minimal', low: 'Low', medium: 'Medium', high: 'High', xhigh: 'Xhigh', max: 'Max',
});

function positiveInteger(raw) {
  const text = String(raw === undefined || raw === null ? '' : raw).trim().replace(/[,_\s]/g, '');
  if (!/^\d+$/.test(text)) return { ok: false, error: '请输入正整数' };
  const value = Number(text);
  if (!Number.isSafeInteger(value) || value < 1) return { ok: false, error: '必须是不小于 1 的整数' };
  return { ok: true, value };
}

function limitOf(model, field) {
  const limits = model !== null && typeof model === 'object' ? model.limits : undefined;
  if (field === 'contextWindow') {
    return limits && Number.isFinite(limits.contextWindowMax) ? limits.contextWindowMax : model.contextWindow;
  }
  return limits && Number.isFinite(limits.maxTokensMax) ? limits.maxTokensMax : model.maxTokens;
}

/** Build string drafts so a temporarily empty number input remains editable. */
function settingsDraft(models, settings) {
  const draft = {};
  for (const model of Array.isArray(models) ? models : []) {
    if (model === null || typeof model !== 'object' || typeof model.id !== 'string') continue;
    const current = settings && settings[model.id];
    const contextWindow = current && Number.isSafeInteger(current.contextWindow) ? current.contextWindow : model.contextWindow;
    const maxTokens = current && Number.isSafeInteger(current.maxTokens) ? current.maxTokens : model.maxTokens;
    draft[model.id] = { contextWindow: String(contextWindow), maxTokens: String(maxTokens) };
  }
  return draft;
}

function resetSettingsDraft(draft, models, ids) {
  const next = { ...(draft && typeof draft === 'object' ? draft : {}) };
  const wanted = new Set(Array.isArray(ids) ? ids : []);
  for (const model of Array.isArray(models) ? models : []) {
    if (!wanted.has(model.id)) continue;
    next[model.id] = { contextWindow: String(model.contextWindow), maxTokens: String(model.maxTokens) };
  }
  return next;
}

/**
 * Validate the drafts of every enabled model. Returns numeric values only for
 * rows whose both fields are valid, and field-level Chinese errors for display.
 */
function validateSettingsDraft(draft, models, enabled) {
  const wanted = new Set(Array.isArray(enabled) ? enabled : []);
  const values = {};
  const errors = {};
  let ok = true;
  for (const model of Array.isArray(models) ? models : []) {
    if (model === null || typeof model !== 'object' || !wanted.has(model.id)) continue;
    const row = draft && typeof draft === 'object' && draft[model.id] ? draft[model.id] : {};
    const context = positiveInteger(row.contextWindow);
    const max = positiveInteger(row.maxTokens);
    const fieldErrors = {};
    if (!context.ok) fieldErrors.contextWindow = context.error;
    else if (context.value > limitOf(model, 'contextWindow')) {
      fieldErrors.contextWindow = '不能超过上限 ' + String(limitOf(model, 'contextWindow')) + ' tokens';
    }
    if (!max.ok) fieldErrors.maxTokens = max.error;
    else if (max.value > limitOf(model, 'maxTokens')) {
      fieldErrors.maxTokens = '不能超过上限 ' + String(limitOf(model, 'maxTokens')) + ' tokens';
    }
    if (context.ok && max.ok && max.value >= context.value) {
      fieldErrors.maxTokens = '最大输出必须小于上下文长度';
    }
    if (Object.keys(fieldErrors).length > 0) {
      ok = false;
      errors[model.id] = fieldErrors;
    } else {
      values[model.id] = { contextWindow: context.value, maxTokens: max.value };
    }
  }
  return { ok, values, errors };
}

function draftRow(model, settings) {
  const current = settings && typeof settings === 'object' ? settings[model.id] : undefined;
  const contextWindow = current && Number.isSafeInteger(current.contextWindow)
    ? current.contextWindow : model.contextWindow;
  const maxTokens = current && Number.isSafeInteger(current.maxTokens)
    ? current.maxTokens : model.maxTokens;
  return {
    contextWindow: String(contextWindow === undefined ? '' : contextWindow),
    maxTokens: String(maxTokens === undefined ? '' : maxTokens),
  };
}

/**
 * Merge an explicit gateway fetch into the picker state. Existing models keep
 * their checked state and unsaved drafts; newly discovered models are appended,
 * checked only when the Host already has them in settings, and get a draft from
 * the Host settings or their catalog defaults.
 */
function mergeCatalogState(currentModels, currentEnabled, currentDraft, fetchedState) {
  const currentList = Array.isArray(currentModels) ? currentModels : [];
  const fetchedList = fetchedState && Array.isArray(fetchedState.models) ? fetchedState.models : [];
  const currentIds = new Set(currentList
    .filter((model) => model !== null && typeof model === 'object' && typeof model.id === 'string')
    .map((model) => model.id));
  const fetchedById = new Map();
  for (const model of fetchedList) {
    if (model !== null && typeof model === 'object' && typeof model.id === 'string'
      && !fetchedById.has(model.id)) fetchedById.set(model.id, model);
  }
  const currentEnabledSet = new Set(Array.isArray(currentEnabled) ? currentEnabled : []);
  const fetchedEnabledSet = new Set(fetchedState && Array.isArray(fetchedState.enabled) ? fetchedState.enabled : []);
  const fetchedSettings = fetchedState && fetchedState.settings !== null
    && typeof fetchedState.settings === 'object' ? fetchedState.settings : {};
  const nextModels = [];
  const seen = new Set();
  for (const model of currentList) {
    if (model === null || typeof model !== 'object' || typeof model.id !== 'string' || seen.has(model.id)) continue;
    seen.add(model.id);
    const fetched = fetchedById.get(model.id);
    nextModels.push(fetched !== undefined ? fetched : { ...model, gatewayMissing: true });
  }
  for (const model of fetchedList) {
    if (model === null || typeof model !== 'object' || typeof model.id !== 'string' || seen.has(model.id)) continue;
    seen.add(model.id);
    nextModels.push(model);
  }
  const nextEnabled = [];
  for (const model of nextModels) {
    const existing = currentIds.has(model.id);
    const checked = existing
      ? currentEnabledSet.has(model.id)
      : (fetchedEnabledSet.has(model.id) || currentEnabledSet.has(model.id));
    if (checked) nextEnabled.push(model.id);
  }
  const nextDraft = {};
  const sourceDraft = currentDraft !== null && typeof currentDraft === 'object' ? currentDraft : {};
  for (const model of nextModels) {
    const existing = sourceDraft[model.id];
    if (existing !== null && typeof existing === 'object') {
      nextDraft[model.id] = {
        contextWindow: existing.contextWindow === undefined || existing.contextWindow === null
          ? '' : existing.contextWindow,
        maxTokens: existing.maxTokens === undefined || existing.maxTokens === null
          ? '' : existing.maxTokens,
      };
    } else {
      nextDraft[model.id] = draftRow(model, fetchedSettings);
    }
  }
  const addedIds = nextModels.map((model) => model.id).filter((id) => !currentIds.has(id));
  const missingIds = nextModels
    .filter((model) => model.gatewayMissing === true || !fetchedById.has(model.id))
    .map((model) => model.id);
  return { models: nextModels, enabled: nextEnabled, draft: nextDraft, addedIds, missingIds };
}

/**
 * Apply the gateway's advertised context_window/max_tokens to enabled models
 * that are not locked. maxTokens >= contextWindow is clamped to contextWindow - 1
 * because DSH and the existing validation require maxTokens < contextWindow.
 */
function applyFetchedSettings(draft, models, enabled, lockedIds) {
  const nextDraft = { ...(draft !== null && typeof draft === 'object' ? draft : {}) };
  const modelById = new Map();
  for (const model of Array.isArray(models) ? models : []) {
    if (model !== null && typeof model === 'object' && typeof model.id === 'string') {
      modelById.set(model.id, model);
    }
  }
  const locked = new Set(Array.isArray(lockedIds) ? lockedIds : []);
  let applied = 0;
  let skippedLocked = 0;
  let skippedMissing = 0;
  let clamped = 0;
  for (const id of Array.isArray(enabled) ? enabled : []) {
    if (locked.has(id)) {
      skippedLocked += 1;
      continue;
    }
    const model = modelById.get(id);
    const gateway = model && model.gateway !== null && typeof model.gateway === 'object'
      ? model.gateway : null;
    if (gateway === null) {
      skippedMissing += 1;
      continue;
    }
    const context = positiveInteger(gateway.contextWindow);
    if (!context.ok || context.value < 2) {
      skippedMissing += 1;
      continue;
    }
    let max = positiveInteger(gateway.maxTokens);
    if (!max.ok) {
      const current = nextDraft[id] && typeof nextDraft[id] === 'object'
        ? positiveInteger(nextDraft[id].maxTokens) : { ok: false };
      if (!current.ok) {
        skippedMissing += 1;
        continue;
      }
      max = current;
    }
    let maxValue = max.value;
    let wasClamped = false;
    if (maxValue >= context.value) {
      maxValue = context.value - 1;
      wasClamped = true;
    }
    const maxLimit = limitOf(model, 'maxTokens');
    if (maxValue > maxLimit) {
      maxValue = maxLimit;
      wasClamped = true;
    }
    if (wasClamped) clamped += 1;
    nextDraft[id] = {
      contextWindow: String(context.value),
      maxTokens: String(maxValue),
    };
    applied += 1;
  }
  return { draft: nextDraft, applied, skippedLocked, skippedMissing, clamped };
}

function toggleLockId(locked, id) {
  const set = new Set(Array.isArray(locked) ? locked : []);
  if (set.has(id)) set.delete(id);
  else set.add(id);
  return [...set];
}

function lockIdsFromSnapshot(snapshot) {
  if (Array.isArray(snapshot)) {
    return snapshot.filter((id) => typeof id === 'string' && id !== '');
  }
  if (snapshot !== null && typeof snapshot === 'object' && Array.isArray(snapshot.ids)) {
    return snapshot.ids.filter((id) => typeof id === 'string' && id !== '');
  }
  return [];
}

function lockMetaFromSnapshot(snapshot) {
  if (snapshot === null || typeof snapshot !== 'object' || Array.isArray(snapshot)) return null;
  return {
    persistent: snapshot.persistent === true,
    lastStoreError: typeof snapshot.lastStoreError === 'string' ? snapshot.lastStoreError : '',
    updatedAt: typeof snapshot.updatedAt === 'string' && snapshot.updatedAt !== ''
      ? snapshot.updatedAt : null,
  };
}

module.exports = {
  REASONING_LEVELS,
  REASONING_LABELS,
  positiveInteger,
  settingsDraft,
  resetSettingsDraft,
  validateSettingsDraft,
  mergeCatalogState,
  applyFetchedSettings,
  toggleLockId,
  lockIdsFromSnapshot,
  lockMetaFromSnapshot,
};
