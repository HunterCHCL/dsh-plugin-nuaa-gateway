/**
 * Per-model peak pricing schedules used by local usage price inference.
 *
 * The 2026-12-14 pricing snapshot remains the built-in baseline. Users may
 * override one model's peak schedule with a single positive factor (> 1) and
 * per-day time ranges; `null` removes the override and restores the baseline.
 * Overrides are local inference rules only: the gateway's actual charges are
 * unchanged. The optional JSON store contains model ids, factors, times and
 * metadata — never prompts, responses, request headers or API keys.
 */
import crypto from 'node:crypto';
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';
import { nuaaPricingFor, publicNuaaPricing } from './pricing.js';

export const PRICE_SCHEDULE_VERSION = 1;
export const PRICE_SCHEDULE_MAX_SLOTS = 64;
export const PRICE_SCHEDULE_STORE_FILE_NAME = 'nuaa-gateway-price-schedules.json';

/**
 * Default local JSON path when the plugin row does not configure
 * priceScheduleStorePath: <profile dir>/nuaa-gateway-price-schedules.json,
 * then ~/.dsh/nuaa-gateway-price-schedules.json as a fallback. An explicit
 * priceScheduleStorePath always wins; false disables persistence.
 */
export function defaultPriceScheduleStorePath(env = process.env, home = os.homedir()) {
  const profileDir = env !== null && env !== undefined && typeof env === 'object'
    && typeof env.DSH_PROFILE_DIR === 'string' ? env.DSH_PROFILE_DIR.trim() : '';
  if (profileDir !== '') return path.join(profileDir, PRICE_SCHEDULE_STORE_FILE_NAME);
  const homeDir = typeof home === 'string' ? home.trim() : '';
  if (homeDir !== '') return path.join(homeDir, '.dsh', PRICE_SCHEDULE_STORE_FILE_NAME);
  return '';
}

function invalid(error, message, extra = {}) {
  return { ok: false, error, message, ...extra };
}

function cloneDays(days) {
  return Array.isArray(days) ? days.map((day) => day) : [];
}

function cloneWindows(windows) {
  return Array.isArray(windows)
    ? windows.map((window) => ({
      days: cloneDays(window.days),
      start: window.start,
      end: window.end,
      factor: window.factor,
    }))
    : [];
}

function cloneSlots(slots) {
  return Array.isArray(slots)
    ? slots.map((slot) => ({ days: cloneDays(slot.days), start: slot.start, end: slot.end }))
    : [];
}

function parseClockToMinutes(value, options = {}) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) return null;
  if (hours === 24) {
    if (minutes !== 0 || options.allowEndOfDay !== true) return null;
    return 24 * 60;
  }
  if (hours < 0 || hours > 23) return null;
  return hours * 60 + minutes;
}

function formatClock(totalMinutes) {
  const hours = Math.floor(totalMinutes / 60);
  const minutes = totalMinutes % 60;
  return String(hours).padStart(2, '0') + ':' + String(minutes).padStart(2, '0');
}

/**
 * Validate and normalize a custom schedule override:
 *   { factor: > 1, slots: [{ days: [1..7], start: 'HH:MM', end: 'HH:MM' }] }
 * Ranges are same-day (end may be '24:00'), non-overlapping per weekday and
 * share the model-wide peak factor. An empty `slots` array is valid (no peak).
 */
export function validateScheduleOverride(raw) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return invalid('INVALID_SCHEDULE', '时段规则必须是对象。');
  }
  const factor = raw.factor;
  if (typeof factor !== 'number' || !Number.isFinite(factor) || factor <= 1) {
    return invalid('INVALID_FACTOR', '高峰倍率必须是大于 1 的有限数字。', { field: 'factor' });
  }
  if (!Array.isArray(raw.slots)) {
    return invalid('INVALID_SLOTS', '时段列表必须是数组。', { field: 'slots' });
  }
  if (raw.slots.length > PRICE_SCHEDULE_MAX_SLOTS) {
    return invalid('TOO_MANY_SLOTS',
      '每个模型最多保存 ' + String(PRICE_SCHEDULE_MAX_SLOTS) + ' 个时段。', { field: 'slots' });
  }
  const slots = [];
  const intervalsByDay = new Map();
  for (let index = 0; index < raw.slots.length; index += 1) {
    const slot = raw.slots[index];
    if (slot === null || typeof slot !== 'object' || Array.isArray(slot)) {
      return invalid('INVALID_SCHEDULE', '时段必须是对象。', { index });
    }
    if (!Array.isArray(slot.days) || slot.days.length === 0) {
      return invalid('INVALID_DAYS', '每个时段至少要选择一个星期。', { index, field: 'days' });
    }
    const days = [];
    const seenDays = new Set();
    for (const day of slot.days) {
      if (!Number.isInteger(day) || day < 1 || day > 7) {
        return invalid('INVALID_DAYS', '星期必须是 1–7 的整数。', { index, field: 'days' });
      }
      if (!seenDays.has(day)) {
        seenDays.add(day);
        days.push(day);
      }
    }
    days.sort((left, right) => left - right);
    const startMin = parseClockToMinutes(slot.start);
    if (startMin === null) {
      return invalid('INVALID_TIME', '开始时间必须是 00:00–23:59 的 HH:MM。', { index, field: 'start' });
    }
    const endMin = parseClockToMinutes(slot.end, { allowEndOfDay: true });
    if (endMin === null) {
      return invalid('INVALID_TIME', '结束时间必须是 00:01–24:00 的 HH:MM。', { index, field: 'end' });
    }
    if (endMin <= startMin) {
      return invalid('INVALID_RANGE', '结束时间必须晚于开始时间（不支持跨午夜，可拆成两天）。',
        { index, field: 'end' });
    }
    for (const day of days) {
      let list = intervalsByDay.get(day);
      if (list === undefined) {
        list = [];
        intervalsByDay.set(day, list);
      }
      for (const previous of list) {
        if (startMin < previous.end && previous.start < endMin) {
          return invalid('OVERLAP', '同一天内的时段不能重叠（相邻可以）。', { index, field: 'slots' });
        }
      }
      list.push({ start: startMin, end: endMin });
    }
    slots.push({ days, start: formatClock(startMin), end: formatClock(endMin) });
  }
  slots.sort((left, right) => {
    if (left.start !== right.start) return left.start < right.start ? -1 : 1;
    if (left.end !== right.end) return left.end < right.end ? -1 : 1;
    return left.days.join(',') < right.days.join(',') ? -1 : left.days.join(',') > right.days.join(',') ? 1 : 0;
  });
  return { ok: true, value: { factor, slots } };
}

/** Baseline schedule windows (detached) for a pricing-snapshot model. */
export function baselineScheduleFor(modelId) {
  const pricing = nuaaPricingFor(modelId);
  return pricing === undefined ? [] : cloneWindows(pricing.schedule);
}

/** Expand an override (or the baseline when null) into inference windows. */
export function effectiveScheduleFor(modelId, override) {
  if (override === null || override === undefined) return baselineScheduleFor(modelId);
  const checked = validateScheduleOverride(override);
  if (!checked.ok) return [];
  return checked.value.slots.map((slot) => ({
    days: cloneDays(slot.days),
    start: slot.start,
    end: slot.end,
    factor: checked.value.factor,
  }));
}

function canonicalSchedule(windows) {
  return cloneWindows(windows).map((window) => ({
    days: window.days.filter((day) => Number.isInteger(day)).sort((left, right) => left - right),
    start: window.start,
    end: window.end,
    factor: window.factor,
  })).sort((left, right) => {
    if (left.start !== right.start) return left.start < right.start ? -1 : 1;
    if (left.end !== right.end) return left.end < right.end ? -1 : 1;
    if (left.factor !== right.factor) return left.factor < right.factor ? -1 : 1;
    const leftDays = left.days.join(',');
    const rightDays = right.days.join(',');
    return leftDays < rightDays ? -1 : leftDays > rightDays ? 1 : 0;
  });
}

/** Stable signature of an effective schedule; equal rules share one key. */
export function scheduleSignature(windows) {
  const canonical = JSON.stringify(canonicalSchedule(windows));
  return 'v1:' + crypto.createHash('sha256').update(canonical).digest('hex').slice(0, 16);
}

/** Optional flat-file schedule store (atomic rename, version check, corrupt files ignored). */
export function createFilePriceScheduleStore(filePath) {
  const resolved = path.resolve(String(filePath));
  return {
    path: resolved,
    load() {
      try {
        const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        if (parsed === null || typeof parsed !== 'object'
          || parsed.version !== PRICE_SCHEDULE_VERSION
          || parsed.overrides === null || typeof parsed.overrides !== 'object'
          || Array.isArray(parsed.overrides)) return null;
        return parsed;
      } catch (error) {
        return null;
      }
    },
    save(data) {
      fs.mkdirSync(path.dirname(resolved), { recursive: true });
      const temporary = resolved + '.tmp-' + String(process.pid);
      fs.writeFileSync(temporary, JSON.stringify(data), 'utf8');
      fs.renameSync(temporary, resolved);
    },
  };
}

function knownPricingModelIds() {
  return publicNuaaPricing().items.map((item) => item.id);
}

/**
 * Create one in-process schedule book. `store` is optional `{load, save}`.
 * set(model, overrideOrNull) validates before mutating and persists best-effort.
 */
export function createPriceScheduleBook(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const store = options.store !== undefined && options.store !== null
    && typeof options.store.save === 'function' ? options.store : null;
  const modelIds = knownPricingModelIds();
  const known = new Set(modelIds);
  const overrides = new Map();
  let updatedAt = null;
  let lastStoreError = '';

  function nowIso() {
    return new Date(now()).toISOString();
  }

  function persist() {
    if (store === null) return;
    try {
      const plain = {};
      for (const [model, entry] of overrides) plain[model] = entry;
      store.save({ version: PRICE_SCHEDULE_VERSION, updatedAt, overrides: plain });
      lastStoreError = '';
    } catch (error) {
      lastStoreError = error instanceof Error ? error.message : String(error);
    }
  }

  if (store !== null && typeof store.load === 'function') {
    try {
      const loaded = store.load();
      if (loaded !== null && loaded !== undefined && loaded.version === PRICE_SCHEDULE_VERSION
        && loaded.overrides !== null && typeof loaded.overrides === 'object') {
        for (const [model, entry] of Object.entries(loaded.overrides)) {
          if (!known.has(model)) continue;
          if (entry === null || typeof entry !== 'object') continue;
          const checked = validateScheduleOverride(entry);
          if (!checked.ok) continue;
          overrides.set(model, {
            ...checked.value,
            updatedAt: typeof entry.updatedAt === 'string' && entry.updatedAt !== ''
              ? entry.updatedAt : null,
          });
        }
        updatedAt = typeof loaded.updatedAt === 'string' && loaded.updatedAt !== ''
          ? loaded.updatedAt : null;
      }
    } catch (error) {
      // Keep running with baseline schedules when the store cannot be read.
    }
  }

  function itemFor(modelId) {
    const baseline = baselineScheduleFor(modelId);
    const entry = overrides.get(modelId);
    const custom = entry === undefined
      ? null : { factor: entry.factor, slots: cloneSlots(entry.slots) };
    const effective = entry === undefined ? cloneWindows(baseline) : effectiveScheduleFor(modelId, custom);
    return {
      id: modelId,
      baseline,
      custom,
      effective,
      customized: entry !== undefined,
      updatedAt: entry === undefined ? null : entry.updatedAt,
    };
  }

  function snapshot() {
    return {
      ok: true,
      timeZone: 'Asia/Shanghai',
      persistent: store !== null,
      lastStoreError,
      updatedAt,
      note: '高峰时段只影响本机对后续请求的单价推断分桶，不改变网关实际计价；最终以 /v1/me 实扣为准。',
      items: modelIds.map((modelId) => itemFor(modelId)),
    };
  }

  function effectiveFor(modelId) {
    if (!known.has(modelId)) return null;
    const item = itemFor(modelId);
    return { schedule: item.effective, key: scheduleSignature(item.effective) };
  }

  function set(model, rawSchedule) {
    const modelId = typeof model === 'string' ? model.trim() : '';
    if (modelId === '' || !known.has(modelId)) {
      return invalid('UNKNOWN_MODEL', '未知的 NUAA 计价模型。', { field: 'model' });
    }
    if (rawSchedule !== null) {
      const checked = validateScheduleOverride(rawSchedule);
      if (!checked.ok) return checked;
      overrides.set(modelId, { ...checked.value, updatedAt: nowIso() });
    } else {
      overrides.delete(modelId);
    }
    updatedAt = nowIso();
    persist();
    return { ok: true, model: modelId, item: itemFor(modelId), snapshot: snapshot() };
  }

  return { snapshot, set, effectiveFor, itemFor };
}
