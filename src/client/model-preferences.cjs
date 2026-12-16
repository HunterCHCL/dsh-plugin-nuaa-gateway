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
      fieldErrors.contextWindow = '不能超过目录标称的 ' + String(limitOf(model, 'contextWindow')) + ' tokens';
    }
    if (!max.ok) fieldErrors.maxTokens = max.error;
    else if (max.value > limitOf(model, 'maxTokens')) {
      fieldErrors.maxTokens = '不能超过目录标称的 ' + String(limitOf(model, 'maxTokens')) + ' tokens';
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

module.exports = {
  REASONING_LEVELS,
  REASONING_LABELS,
  positiveInteger,
  settingsDraft,
  resetSettingsDraft,
  validateSettingsDraft,
};
