'use strict';
/** Pure helpers and HTTP wrappers for per-model peak pricing schedules. */
const { PRICE_SCHEDULES_PATH } = require('./constants.cjs');
const { scheduleLabel } = require('./model-pricing.cjs');

const DAY_OPTIONS = Object.freeze([
  { day: 1, label: '周一' },
  { day: 2, label: '周二' },
  { day: 3, label: '周三' },
  { day: 4, label: '周四' },
  { day: 5, label: '周五' },
  { day: 6, label: '周六' },
  { day: 7, label: '周日' },
]);
const DAY_LABELS = Object.freeze({
  1: '周一', 2: '周二', 3: '周三', 4: '周四', 5: '周五', 6: '周六', 7: '周日',
});
const SCHEDULE_MAX_SLOTS = 64;

let rangeCounter = 0;

function nextScheduleRangeId() {
  rangeCounter += 1;
  return 'range-' + Date.now().toString(36) + '-' + String(rangeCounter);
}

/** Parse an HH:MM clock string into minutes; 24:00 only when allowEndOfDay. */
function parseClockMinutes(value, options = {}) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) return null;
  if (hours === 24) return options.allowEndOfDay === true && minutes === 0 ? 24 * 60 : null;
  if (hours < 0 || hours > 23) return null;
  return hours * 60 + minutes;
}

function formatClockMinutes(totalMinutes) {
  const total = Number.isInteger(totalMinutes) ? totalMinutes : 0;
  const bounded = Math.max(0, Math.min(24 * 60, total));
  return String(Math.floor(bounded / 60)).padStart(2, '0') + ':' + String(bounded % 60).padStart(2, '0');
}

/** Human-readable summary of effective peak windows. */
function describeSchedule(windows) {
  const text = scheduleLabel(windows);
  return text !== '' ? text : '未设置高峰时段（全天基础价）';
}

function isPeakWindow(window) {
  return window !== null && typeof window === 'object'
    && typeof window.factor === 'number' && Number.isFinite(window.factor) && window.factor !== 1;
}

function scheduleDaysFromWindows(windows) {
  const days = new Set();
  for (const window of Array.isArray(windows) ? windows : []) {
    if (!isPeakWindow(window) || !Array.isArray(window.days)) continue;
    for (const day of window.days) if (Number.isInteger(day) && day >= 1 && day <= 7) days.add(day);
  }
  return [...days].sort((left, right) => left - right);
}

function factorFromWindows(windows) {
  const factors = (Array.isArray(windows) ? windows : [])
    .filter((window) => isPeakWindow(window)
      && typeof window.factor === 'number' && Number.isFinite(window.factor) && window.factor > 1)
    .map((window) => window.factor);
  if (factors.length === 0) return 2;
  const first = factors[0];
  return factors.every((value) => value === first) ? first : 2;
}

/** Build an editable per-day draft from effective windows and optional override. */
function draftFromSchedule(windows, custom) {
  const factor = custom !== null && custom !== undefined && typeof custom.factor === 'number'
    && Number.isFinite(custom.factor) && custom.factor > 1
    ? custom.factor : factorFromWindows(windows);
  const byDay = new Map();
  for (const window of Array.isArray(windows) ? windows : []) {
    if (!isPeakWindow(window) || !Array.isArray(window.days)) continue;
    for (const day of window.days) {
      if (!Number.isInteger(day) || day < 1 || day > 7) continue;
      let ranges = byDay.get(day);
      if (ranges === undefined) {
        ranges = [];
        byDay.set(day, ranges);
      }
      ranges.push({
        id: nextScheduleRangeId(),
        start: typeof window.start === 'string' ? window.start : '',
        end: typeof window.end === 'string' ? window.end : '',
      });
    }
  }
  const days = [...byDay.keys()].sort((left, right) => left - right).map((day) => ({
    day,
    ranges: byDay.get(day).sort((left, right) => {
      const leftStart = parseClockMinutes(left.start);
      const rightStart = parseClockMinutes(right.start);
      return (leftStart ?? 0) - (rightStart ?? 0);
    }),
  }));
  return { factor: String(factor), days };
}

function toggleScheduleDay(draft, day, selected) {
  const days = Array.isArray(draft.days) ? draft.days : [];
  const exists = days.some((entry) => entry.day === day);
  if (selected && !exists) {
    return {
      ...draft,
      days: [...days, { day, ranges: [{ id: nextScheduleRangeId(), start: '', end: '' }] }]
        .sort((left, right) => left.day - right.day),
    };
  }
  if (!selected && exists) {
    return { ...draft, days: days.filter((entry) => entry.day !== day) };
  }
  return draft;
}

function addScheduleRange(draft, day) {
  return {
    ...draft,
    days: (draft.days || []).map((entry) => (
      entry.day === day
        ? { ...entry, ranges: [...entry.ranges, { id: nextScheduleRangeId(), start: '', end: '' }] }
        : entry
    )),
  };
}

function removeScheduleRange(draft, day, id) {
  return {
    ...draft,
    days: (draft.days || []).map((entry) => (
      entry.day === day
        ? { ...entry, ranges: entry.ranges.filter((range) => range.id !== id) }
        : entry
    )),
  };
}

function updateScheduleRange(draft, day, id, patch) {
  return {
    ...draft,
    days: (draft.days || []).map((entry) => (
      entry.day === day
        ? {
          ...entry,
          ranges: entry.ranges.map((range) => (range.id === id ? { ...range, ...patch } : range)),
        }
        : entry
    )),
  };
}

/** Copy one day's ranges to every other currently selected weekday. */
function copyScheduleDay(draft, day) {
  const source = (draft.days || []).find((entry) => entry.day === day);
  if (source === undefined) return draft;
  return {
    ...draft,
    days: (draft.days || []).map((entry) => (
      entry.day === day
        ? entry
        : {
          ...entry,
          ranges: source.ranges.map((range) => ({
            id: nextScheduleRangeId(), start: range.start, end: range.end,
          })),
        }
    )),
  };
}

/**
 * Validate a per-day draft and produce the Host override value
 * `{ factor, slots }`. Empty day selection is a valid no-peak schedule.
 */
function validateScheduleDraft(draft) {
  const source = draft !== null && typeof draft === 'object' ? draft : {};
  const errors = {
    factor: '',
    days: {},
    ranges: {},
    general: '',
  };
  const factorText = String(source.factor === undefined || source.factor === null ? '' : source.factor).trim();
  const factor = Number(factorText);
  if (factorText === '' || !Number.isFinite(factor) || factor <= 1) {
    errors.factor = '高峰倍率必须是大于 1 的数字';
  }
  const dayEntries = Array.isArray(source.days) ? source.days : [];
  const grouped = new Map();
  for (const entry of dayEntries) {
    const day = entry !== null && typeof entry === 'object' ? entry.day : -1;
    if (!Number.isInteger(day) || day < 1 || day > 7) continue;
    const ranges = Array.isArray(entry.ranges) ? entry.ranges : [];
    if (ranges.length === 0) {
      errors.days[day] = '请至少添加一个时段，或取消选择该星期';
      continue;
    }
    const parsed = [];
    for (const range of ranges) {
      if (range === null || typeof range !== 'object') continue;
      const startMin = parseClockMinutes(range.start);
      const endMin = parseClockMinutes(range.end, { allowEndOfDay: true });
      if (startMin === null || endMin === null) {
        errors.ranges[range.id] = '请选择完整的开始与结束时间';
        continue;
      }
      if (endMin <= startMin) {
        errors.ranges[range.id] = '结束时间必须晚于开始时间（不支持跨午夜）';
        continue;
      }
      parsed.push({ id: range.id, startMin, endMin, start: formatClockMinutes(startMin), end: formatClockMinutes(endMin) });
    }
    parsed.sort((left, right) => left.startMin - right.startMin || left.endMin - right.endMin);
    for (let index = 1; index < parsed.length; index += 1) {
      const previous = parsed[index - 1];
      const current = parsed[index];
      if (current.startMin < previous.endMin) {
        if (errors.ranges[current.id] === undefined) errors.ranges[current.id] = '同一天内时段不能重叠';
        if (errors.ranges[previous.id] === undefined) errors.ranges[previous.id] = '同一天内时段不能重叠';
      }
    }
    for (const range of parsed) {
      if (errors.ranges[range.id] !== undefined) continue;
      const key = range.start + '|' + range.end;
      let slot = grouped.get(key);
      if (slot === undefined) {
        slot = { start: range.start, end: range.end, days: new Set() };
        grouped.set(key, slot);
      }
      slot.days.add(day);
    }
  }
  const slots = [...grouped.values()].map((slot) => ({
    days: [...slot.days].sort((left, right) => left - right),
    start: slot.start,
    end: slot.end,
  })).sort((left, right) => (
    left.start < right.start ? -1 : left.start > right.start ? 1
      : left.end < right.end ? -1 : left.end > right.end ? 1 : 0
  ));
  if (slots.length > SCHEDULE_MAX_SLOTS) {
    errors.general = '每个模型最多保存 ' + String(SCHEDULE_MAX_SLOTS) + ' 个时段';
  }
  const ok = errors.factor === '' && errors.general === ''
    && Object.keys(errors.days).length === 0 && Object.keys(errors.ranges).length === 0;
  return {
    ok,
    errors,
    value: ok ? { factor, slots } : null,
  };
}

function canonicalSchedule(windows) {
  return (Array.isArray(windows) ? windows : []).map((window) => ({
    days: (Array.isArray(window.days) ? window.days : []).filter((day) => Number.isInteger(day))
      .sort((left, right) => left - right),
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

function expandOverride(value) {
  if (value === null || value === undefined) return [];
  return (Array.isArray(value.slots) ? value.slots : []).map((slot) => ({
    days: [...slot.days],
    start: slot.start,
    end: slot.end,
    factor: value.factor,
  }));
}

/** True when a validated custom value produces the exact baseline windows. */
function scheduleMatchesBaseline(value, baselineWindows) {
  return scheduleEqualsWindows(value, baselineWindows);
}

/** True when a validated custom value has the same effective windows as given windows. */
function scheduleEqualsWindows(value, windows) {
  if (value === null || value === undefined) return false;
  return JSON.stringify(canonicalSchedule(expandOverride(value)))
    === JSON.stringify(canonicalSchedule(windows));
}

async function readPriceSchedules(fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const response = await doFetch(PRICE_SCHEDULES_PATH, { credentials: 'include', cache: 'no-store' });
  let body = null;
  try { body = await response.json(); } catch (error) { body = null; }
  if (body === null || typeof body !== 'object' || body.ok !== true || !Array.isArray(body.items)) {
    const failure = new Error('HTTP ' + String(response.status));
    failure.status = response.status;
    failure.body = body;
    throw failure;
  }
  return body;
}

async function writePriceSchedule(model, schedule, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const response = await doFetch(PRICE_SCHEDULES_PATH, {
    method: 'POST',
    credentials: 'include',
    headers: { 'content-type': 'application/json' },
    body: JSON.stringify({ model, schedule }),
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

function describeScheduleFailure(result) {
  const value = result !== null && result !== undefined && typeof result === 'object' ? result : {};
  if (typeof value.message === 'string' && value.message !== '') return value.message;
  switch (value.error) {
    case 'UNKNOWN_MODEL': return '未知的 NUAA 计价模型。';
    case 'INVALID_SCHEDULE': return '时段规则格式无效。';
    case 'INVALID_FACTOR': return '高峰倍率必须是大于 1 的有限数字。';
    case 'INVALID_SLOTS': return '时段列表必须是数组。';
    case 'TOO_MANY_SLOTS': return '每个模型最多保存 64 个时段。';
    case 'INVALID_DAYS': return '每个时段至少要选择一个有效星期。';
    case 'INVALID_TIME': return '时间必须是有效的 HH:MM。';
    case 'INVALID_RANGE': return '结束时间必须晚于开始时间（不支持跨午夜）。';
    case 'OVERLAP': return '同一天内的时段不能重叠。';
    case 'BAD_RESPONSE': return 'Host 返回了无法解析的响应。';
    default: break;
  }
  if (typeof value.error === 'string' && value.error !== '') return '时段保存失败：' + value.error;
  if (value instanceof Error) return value.message;
  return '时段保存失败，请稍后重试。';
}

module.exports = {
  DAY_OPTIONS,
  DAY_LABELS,
  SCHEDULE_MAX_SLOTS,
  nextScheduleRangeId,
  parseClockMinutes,
  formatClockMinutes,
  describeSchedule,
  isPeakWindow,
  scheduleDaysFromWindows,
  factorFromWindows,
  draftFromSchedule,
  toggleScheduleDay,
  addScheduleRange,
  removeScheduleRange,
  updateScheduleRange,
  copyScheduleDay,
  validateScheduleDraft,
  scheduleMatchesBaseline,
  scheduleEqualsWindows,
  readPriceSchedules,
  writePriceSchedule,
  describeScheduleFailure,
};
