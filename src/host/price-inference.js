/**
 * Infer per-model token unit prices from locally observed usage and
 * /v1/me budget_spent deltas.
 *
 * Each observation is one linear equation
 *   cost = (input*p_in + cacheRead*p_cacheRead + cacheWrite*p_cacheWrite + output*p_out) / 1e6
 * with all prices constrained to be non-negative. Several observations whose
 * token mixes differ enough determine the component prices. Observations are
 * bucketed by local calendar date and the model's pricing schedule window, so
 * peak/off-peak prices (and day-to-day price changes) are solved separately.
 */
import { nuaaPricingFor } from './pricing.js';

export const USAGE_TIME_ZONE = 'Asia/Shanghai';
export const PRICE_COMPONENTS = Object.freeze(['input', 'cacheRead', 'cacheWrite', 'output']);
export const PRICE_COMPONENT_LABELS = Object.freeze({
  input: '未缓存输入',
  cacheRead: '缓存读取',
  cacheWrite: '缓存写入',
  output: '输出（含思考）',
});
export const PRICE_FIT_TOLERANCE_CNY = 3e-6;

const WEEKDAYS = Object.freeze({ Sun: 7, Mon: 1, Tue: 2, Wed: 3, Thu: 4, Fri: 5, Sat: 6 });
const formatterCache = new Map();

function formatterFor(timeZone) {
  const key = typeof timeZone === 'string' && timeZone.trim() !== '' ? timeZone.trim() : USAGE_TIME_ZONE;
  if (formatterCache.has(key)) return formatterCache.get(key);
  let formatter;
  try {
    formatter = new Intl.DateTimeFormat('en-US', {
      timeZone: key,
      year: 'numeric',
      month: '2-digit',
      day: '2-digit',
      weekday: 'short',
      hour: '2-digit',
      minute: '2-digit',
      hourCycle: 'h23',
    });
  } catch (error) {
    formatter = null;
  }
  formatterCache.set(key, formatter);
  return formatter;
}

/**
 * Split an instant into local calendar fields for the gateway pricing time
 * zone (default Asia/Shanghai). Falls back to UTC+8 without Intl support.
 */
export function zonedTimeParts(milliseconds, timeZone = USAGE_TIME_ZONE) {
  const at = new Date(milliseconds);
  if (!Number.isFinite(at.getTime())) return null;
  const formatter = formatterFor(timeZone);
  if (formatter !== null) {
    try {
      const parts = {};
      for (const part of formatter.formatToParts(at)) parts[part.type] = part.value;
      const hour = Number(parts.hour) % 24;
      return {
        year: Number(parts.year),
        month: Number(parts.month),
        day: Number(parts.day),
        weekday: WEEKDAYS[parts.weekday] ?? 0,
        hour,
        minute: Number(parts.minute),
        date: parts.year + '-' + parts.month + '-' + parts.day,
      };
    } catch (error) {
      // fall through to the fixed-offset fallback
    }
  }
  const shifted = new Date(at.getTime() + 8 * 60 * 60 * 1000);
  const year = String(shifted.getUTCFullYear());
  const month = String(shifted.getUTCMonth() + 1).padStart(2, '0');
  const day = String(shifted.getUTCDate()).padStart(2, '0');
  return {
    year: Number(year),
    month: Number(month),
    day: Number(day),
    weekday: shifted.getUTCDay() === 0 ? 7 : shifted.getUTCDay(),
    hour: shifted.getUTCHours(),
    minute: shifted.getUTCMinutes(),
    date: year + '-' + month + '-' + day,
  };
}

function clockMinutes(value) {
  if (typeof value !== 'string') return null;
  const match = /^(\d{1,2}):(\d{2})$/.exec(value.trim());
  if (match === null) return null;
  const hours = Number(match[1]);
  const minutes = Number(match[2]);
  if (!Number.isInteger(hours) || !Number.isInteger(minutes) || minutes < 0 || minutes > 59) return null;
  if (hours === 24 && minutes === 0) return 1440;
  if (hours < 0 || hours > 23) return null;
  return hours * 60 + minutes;
}

function windowMatches(window, parts) {
  if (window === null || typeof window !== 'object') return false;
  if (Array.isArray(window.days) && window.days.length > 0 && !window.days.includes(parts.weekday)) return false;
  const start = clockMinutes(window.start);
  const end = clockMinutes(window.end);
  if (start === null || end === null) return false;
  const now = parts.hour * 60 + parts.minute;
  if (start <= end) return now >= start && now < end;
  return now >= start || now < end;
}

function cleanFactor(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value <= 0) return null;
  return Number(value.toFixed(6));
}

function factorLabel(factor) {
  return '×' + String(factor);
}

/**
 * Classify one instant into a pricing period using an explicit schedule.
 * The period key is date + schedule slot (peak factor or base). A schedule
 * without a peak window uses one all-day slot per local date.
 */
export function periodForSchedule(schedule, at, timeZone = USAGE_TIME_ZONE) {
  const parts = zonedTimeParts(at, timeZone);
  if (parts === null) return null;
  const windows = Array.isArray(schedule) ? schedule : [];
  let peak = null;
  for (const window of windows) {
    if (!windowMatches(window, parts)) continue;
    const factor = cleanFactor(window.factor);
    if (factor === null || factor === 1) continue;
    peak = factor;
    break;
  }
  if (peak !== null) {
    const slotKey = 'peak:' + String(peak);
    return {
      key: parts.date + '|' + slotKey,
      date: parts.date,
      slotKey,
      slotLabel: (peak > 1 ? '高峰 ' : '时段 ') + factorLabel(peak),
      factor: peak,
      hour: parts.hour,
      minute: parts.minute,
    };
  }
  const hasPeakSchedule = windows.some((window) => {
    const factor = cleanFactor(window?.factor);
    return factor !== null && factor !== 1;
  });
  return {
    key: parts.date + '|base',
    date: parts.date,
    slotKey: 'base',
    slotLabel: hasPeakSchedule ? '平时' : '全天',
    factor: 1,
    hour: parts.hour,
    minute: parts.minute,
  };
}

/**
 * Classify one instant for a model using its pricing schedule, or the
 * override in `options.schedule` when provided (custom local peak rules).
 */
export function periodForModel(modelId, at, pricing = nuaaPricingFor(modelId), timeZone = USAGE_TIME_ZONE, options = {}) {
  const schedule = options !== null && options !== undefined && Array.isArray(options.schedule)
    ? options.schedule
    : (pricing !== null && pricing !== undefined && Array.isArray(pricing.schedule) ? pricing.schedule : []);
  return periodForSchedule(schedule, at, timeZone);
}

function nonNegativeNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function dot(left, right) {
  let total = 0;
  for (let index = 0; index < left.length; index += 1) total += left[index] * right[index];
  return total;
}

/** Gaussian elimination with partial pivoting; returns null for singular systems. */
function solveLinearSystem(matrix, rhs) {
  const size = rhs.length;
  const rows = matrix.map((row, index) => [...row, rhs[index]]);
  for (let col = 0; col < size; col += 1) {
    let pivot = col;
    for (let row = col + 1; row < size; row += 1) {
      if (Math.abs(rows[row][col]) > Math.abs(rows[pivot][col])) pivot = row;
    }
    if (Math.abs(rows[pivot][col]) < 1e-12) return null;
    [rows[col], rows[pivot]] = [rows[pivot], rows[col]];
    const divisor = rows[col][col];
    for (let index = col; index <= size; index += 1) rows[col][index] /= divisor;
    for (let row = 0; row < size; row += 1) {
      if (row === col) continue;
      const factor = rows[row][col];
      if (factor === 0) continue;
      for (let index = col; index <= size; index += 1) rows[row][index] -= factor * rows[col][index];
    }
  }
  const solution = rows.map((row) => row[size]);
  return solution.every((value) => Number.isFinite(value)) ? solution : null;
}

function columnRank(rows, columns) {
  const basis = [];
  for (let col = 0; col < columns; col += 1) {
    const vector = rows.map((row) => row[col]);
    for (const unit of basis) {
      const projection = dot(vector, unit);
      for (let index = 0; index < vector.length; index += 1) vector[index] -= projection * unit[index];
    }
    const norm = Math.sqrt(dot(vector, vector));
    if (norm > 1e-7) basis.push(vector.map((value) => value / norm));
  }
  return basis.length;
}

function solveNonNegative(rows, y, q) {
  const emptySse = dot(y, y);
  let best = { sse: emptySse, mask: 0, q: new Array(q).fill(0), size: 0 };
  const tieTolerance = Math.max(1, emptySse) * 1e-13;
  for (let mask = 1; mask < (1 << q); mask += 1) {
    const columns = [];
    for (let col = 0; col < q; col += 1) if ((mask & (1 << col)) !== 0) columns.push(col);
    const size = columns.length;
    const gram = Array.from({ length: size }, () => new Array(size).fill(0));
    const rhs = new Array(size).fill(0);
    for (let row = 0; row < rows.length; row += 1) {
      for (let left = 0; left < size; left += 1) {
        const a = rows[row][columns[left]];
        rhs[left] += a * y[row];
        for (let right = 0; right < size; right += 1) gram[left][right] += a * rows[row][columns[right]];
      }
    }
    const solved = solveLinearSystem(gram, rhs);
    if (solved === null) continue;
    if (solved.some((value) => value < -1e-8)) continue;
    const clamped = solved.map((value) => (value < 0 ? 0 : value));
    let sse = 0;
    for (let row = 0; row < rows.length; row += 1) {
      let predicted = 0;
      for (let index = 0; index < size; index += 1) predicted += rows[row][columns[index]] * clamped[index];
      const residual = predicted - y[row];
      sse += residual * residual;
    }
    if (sse < best.sse - tieTolerance
      || (Math.abs(sse - best.sse) <= tieTolerance && size < best.size)) {
      const qVector = new Array(q).fill(0);
      for (let index = 0; index < size; index += 1) qVector[columns[index]] = clamped[index];
      best = { sse, mask, q: qVector, size };
    }
  }
  return best;
}

function emptyPrices() {
  return { input: null, cacheRead: null, cacheWrite: null, output: null };
}

/**
 * Solve component prices (CNY per 1M tokens) from observation rows. Returns a
 * status describing identifiability and fit quality; prices are null whenever
 * the observed mixes do not determine them uniquely.
 */
export function solveComponentPrices(observations, options = {}) {
  const list = (Array.isArray(observations) ? observations : [])
    .filter((entry) => entry !== null && typeof entry === 'object'
      && nonNegativeNumber(entry.cost) > 0);
  if (list.length === 0) {
    return {
      status: 'empty', prices: emptyPrices(), activeColumns: [], rank: 0, needed: 0,
      samples: 0, rmseCny: null, maxResidualCny: null, predictedCost: 0, observedCost: 0,
      warnings: [],
    };
  }
  const tokens = list.map((entry) => ({
    input: nonNegativeNumber(entry.input),
    cacheRead: nonNegativeNumber(entry.cacheRead),
    cacheWrite: nonNegativeNumber(entry.cacheWrite),
    output: nonNegativeNumber(entry.output),
  }));
  const activeColumns = PRICE_COMPONENTS.filter((component) => tokens.some((row) => row[component] > 0));
  const y = list.map((entry) => nonNegativeNumber(entry.cost));
  const observedCost = y.reduce((sum, value) => sum + value, 0);
  if (activeColumns.length === 0) {
    return {
      status: 'empty', prices: emptyPrices(), activeColumns: [], rank: 0, needed: 0,
      samples: list.length, rmseCny: null, maxResidualCny: null, predictedCost: 0, observedCost,
      warnings: [],
    };
  }
  const rawRows = tokens.map((row) => activeColumns.map((component) => row[component] / 1_000_000));
  const norms = [];
  for (let col = 0; col < activeColumns.length; col += 1) {
    let sum = 0;
    for (let row = 0; row < rawRows.length; row += 1) sum += rawRows[row][col] * rawRows[row][col];
    norms.push(Math.sqrt(sum));
  }
  const rows = rawRows.map((row) => row.map((value, col) => value / norms[col]));
  const rank = columnRank(rows, activeColumns.length);
  const tolerance = typeof options.tolerance === 'number' && options.tolerance >= 0
    ? options.tolerance : PRICE_FIT_TOLERANCE_CNY;
  if (rank < activeColumns.length) {
    return {
      status: 'underdetermined',
      prices: emptyPrices(),
      activeColumns,
      rank,
      needed: activeColumns.length - rank,
      samples: list.length,
      rmseCny: null,
      maxResidualCny: null,
      predictedCost: null,
      observedCost,
      warnings: [],
    };
  }
  const best = solveNonNegative(rows, y, activeColumns.length);
  const prices = emptyPrices();
  for (let col = 0; col < activeColumns.length; col += 1) {
    const component = activeColumns[col];
    const price = norms[col] === 0 ? 0 : best.q[col] / norms[col];
    prices[component] = Number.isFinite(price) && price >= 0 ? price : 0;
  }
  for (const component of PRICE_COMPONENTS) {
    if (!activeColumns.includes(component)) prices[component] = null;
  }
  let predictedCost = 0;
  let sumSquared = 0;
  let maxResidual = 0;
  for (let row = 0; row < list.length; row += 1) {
    let predicted = 0;
    for (const component of activeColumns) predicted += (tokens[row][component] / 1_000_000) * (prices[component] || 0);
    const residual = y[row] - predicted;
    predictedCost += predicted;
    sumSquared += residual * residual;
    maxResidual = Math.max(maxResidual, Math.abs(residual));
  }
  const rmse = Math.sqrt(sumSquared / list.length);
  const warnings = [];
  if (maxResidual > tolerance) warnings.push('inconsistent');
  const boundary = activeColumns.filter((component) => (prices[component] || 0) <= 1e-12);
  if (boundary.length > 0) warnings.push('boundary');
  const status = maxResidual > tolerance ? 'inconsistent'
    : boundary.length > 0 ? 'boundary' : 'ok';
  return {
    status,
    prices,
    activeColumns,
    rank,
    needed: 0,
    samples: list.length,
    rmseCny: rmse,
    maxResidualCny: maxResidual,
    predictedCost,
    observedCost,
    warnings,
  };
}

function componentTotals(list) {
  const totals = { requests: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0, cost: 0, tokens: 0 };
  for (const entry of list) {
    totals.requests += Number.isSafeInteger(entry.requests) && entry.requests > 0 ? entry.requests : 1;
    for (const component of PRICE_COMPONENTS) totals[component] += nonNegativeNumber(entry[component]);
    totals.cost += nonNegativeNumber(entry.cost);
    totals.tokens += PRICE_COMPONENTS.reduce((sum, component) => sum + nonNegativeNumber(entry[component]), 0);
  }
  totals.cost = Math.round(totals.cost * 1_000_000) / 1_000_000;
  return totals;
}

/**
 * Group observations by local date + schedule slot and solve prices per bucket.
 * Observations that span two periods are recorded but excluded from solving.
 */
export function inferPriceBuckets(modelId, observations, timeZone = USAGE_TIME_ZONE, options = {}) {
  const list = Array.isArray(observations) ? observations : [];
  const groups = new Map();
  let skippedMixedPeriods = 0;
  const baseline = nuaaPricingFor(modelId);
  const schedule = options !== null && options !== undefined && Array.isArray(options.schedule)
    ? options.schedule
    : (baseline !== undefined ? baseline.schedule : []);
  for (const entry of list) {
    if (entry === null || typeof entry !== 'object') continue;
    if (entry.mixedPeriods === true) {
      skippedMixedPeriods += 1;
      continue;
    }
    if (!Number.isFinite(entry.at)) continue;
    if (!(nonNegativeNumber(entry.cost) > 0)) continue;
    const period = periodForSchedule(schedule, entry.at, timeZone);
    if (period === null) continue;
    let group = groups.get(period.key);
    if (group === undefined) {
      group = { period, observations: [], firstAt: entry.at, lastAt: entry.at };
      groups.set(period.key, group);
    }
    group.observations.push(entry);
    if (Number.isFinite(entry.firstAt)) group.firstAt = Math.min(group.firstAt, entry.firstAt);
    if (Number.isFinite(entry.at)) group.lastAt = Math.max(group.lastAt, entry.at);
  }
  const buckets = [];
  for (const group of groups.values()) {
    const solved = solveComponentPrices(group.observations, options);
    const totals = componentTotals(group.observations);
    buckets.push({
      key: group.period.key,
      date: group.period.date,
      slotKey: group.period.slotKey,
      slotLabel: group.period.slotLabel,
      factor: group.period.factor,
      from: new Date(group.firstAt).toISOString(),
      to: new Date(group.lastAt).toISOString(),
      firstAt: group.firstAt,
      lastAt: group.lastAt,
      requests: totals.requests,
      totals: {
        input: totals.input,
        cacheRead: totals.cacheRead,
        cacheWrite: totals.cacheWrite,
        output: totals.output,
        tokens: totals.tokens,
        cost: totals.cost,
      },
      ...solved,
    });
  }
  buckets.sort((left, right) => left.firstAt - right.firstAt || (left.key < right.key ? -1 : left.key > right.key ? 1 : 0));
  return { buckets, skippedMixedPeriods };
}
