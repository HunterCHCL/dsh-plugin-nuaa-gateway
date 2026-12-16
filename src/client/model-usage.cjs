'use strict';
/** Pure helpers and fetch wrapper for locally monitored usage inference. */
const { USAGE_PATH } = require('./constants.cjs');

const USAGE_UNIT_TOKENS = 1000000;
const USAGE_COMPONENT_FIELDS = Object.freeze(['input', 'cacheRead', 'cacheWrite', 'output']);
const USAGE_COMPONENT_HEADERS = Object.freeze({
  input: '未缓存输入',
  cacheRead: '缓存读取',
  cacheWrite: '缓存写入',
  output: '输出（含思考）',
});
const USAGE_BASE_PRICE_FIELDS = Object.freeze({
  input: 'inputPrice',
  cacheRead: 'cacheReadPrice',
  cacheWrite: 'cacheWritePrice',
  output: 'outputPrice',
});

function numberOrZero(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : 0;
}

function observationTotalTokens(observation) {
  const source = observation !== null && typeof observation === 'object' ? observation : {};
  let total = 0;
  for (const field of USAGE_COMPONENT_FIELDS) total += numberOrZero(source[field]);
  return total;
}

/** Blended price of one observed batch: CNY per 1M total tokens. */
function effectiveUnitPrice(observation) {
  const tokens = observationTotalTokens(observation);
  const cost = numberOrZero(observation?.cost);
  if (tokens <= 0 || cost <= 0) return null;
  return cost / tokens * USAGE_UNIT_TOKENS;
}

/** Up to 6 decimal places, without noisy float tails. */
function formatUnitPrice(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  return String(Number(value.toFixed(6)));
}

function formatTokenCount(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  const rounded = Math.round(value);
  const text = String(rounded);
  const grouped = text.replace(/\B(?=(\d{3})+(?!\d))/g, ',');
  return grouped;
}

function formatMoney(value) {
  if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) return '—';
  return '¥' + value.toFixed(6);
}

function formatClock(value, timeZone) {
  const at = new Date(value);
  if (!Number.isFinite(at.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: typeof timeZone === 'string' && timeZone !== '' ? timeZone : 'Asia/Shanghai',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(at);
  } catch (error) {
    return String(at.getUTCHours()).padStart(2, '0') + ':' + String(at.getUTCMinutes()).padStart(2, '0');
  }
}

function formatMoment(value, timeZone) {
  const at = new Date(value);
  if (!Number.isFinite(at.getTime())) return '';
  try {
    return new Intl.DateTimeFormat('zh-CN', {
      timeZone: typeof timeZone === 'string' && timeZone !== '' ? timeZone : 'Asia/Shanghai',
      month: '2-digit', day: '2-digit',
      hour: '2-digit', minute: '2-digit', hourCycle: 'h23',
    }).format(at);
  } catch (error) {
    return String(at.getUTCMonth() + 1).padStart(2, '0') + '-' + String(at.getUTCDate()).padStart(2, '0')
      + ' ' + String(at.getUTCHours()).padStart(2, '0') + ':' + String(at.getUTCMinutes()).padStart(2, '0');
  }
}

function factorText(inferred, base) {
  if (typeof inferred !== 'number' || !Number.isFinite(inferred)
    || typeof base !== 'number' || !Number.isFinite(base) || base <= 0) return '';
  return '×' + Number((inferred / base).toFixed(2));
}

function inferenceStatusLabel(bucket) {
  if (bucket === null || bucket === undefined || typeof bucket !== 'object') return '';
  switch (bucket.status) {
    case 'underdetermined':
      return '样本不足（还差 ' + String(numberOrZero(bucket.needed)) + ' 个独立方向）';
    case 'inconsistent':
      return '残差偏大';
    case 'boundary':
      return '边界解（有单价被压到 0）';
    case 'empty':
      return '没有可求解的样本';
    case 'ok':
      return '';
    default:
      return typeof bucket.status === 'string' ? bucket.status : '';
  }
}

function normalizeObservationSeries(observations) {
  const list = Array.isArray(observations) ? observations : [];
  return list.map((observation) => {
    const atMs = new Date(observation.at).getTime();
    return {
      at: observation.at,
      atMs: Number.isFinite(atMs) ? atMs : 0,
      tokens: observationTotalTokens(observation),
      cost: numberOrZero(observation.cost),
      effectivePrice: effectiveUnitPrice(observation),
      factor: typeof observation.factor === 'number' && Number.isFinite(observation.factor)
        ? observation.factor : 1,
      slotLabel: typeof observation.slotLabel === 'string' ? observation.slotLabel : '',
      mixedPeriods: observation.mixedPeriods === true,
    };
  }).filter((row) => row.effectivePrice !== null && row.atMs > 0)
    .sort((left, right) => left.atMs - right.atMs);
}

/** Normalize observation rows into SVG bars scaled by blended ¥/1M tokens. */
function buildChartBars(observations, options = {}) {
  const series = normalizeObservationSeries(observations);
  const width = Number.isFinite(options.width) ? options.width : 600;
  const height = Number.isFinite(options.height) ? options.height : 96;
  const gap = Number.isFinite(options.gap) ? options.gap : 2;
  const maxPrice = series.reduce((highest, row) => Math.max(highest, row.effectivePrice), 0);
  const slot = series.length > 0 ? width / series.length : width;
  const bars = series.map((row, index) => {
    const rawHeight = maxPrice > 0 ? row.effectivePrice / maxPrice * height : 0;
    const barHeight = Math.max(2, Math.min(height, rawHeight));
    return {
      ...row,
      x: index * slot,
      width: Math.max(1, slot - gap),
      height: barHeight,
      y: height - barHeight,
    };
  });
  return { bars, maxPrice, width, height };
}

/** Read the Host's local usage/inference report; throws on transport or shape failure. */
async function readUsageReport(fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const response = await doFetch(USAGE_PATH, { credentials: 'include', cache: 'no-store' });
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

module.exports = {
  USAGE_COMPONENT_FIELDS,
  USAGE_COMPONENT_HEADERS,
  USAGE_BASE_PRICE_FIELDS,
  numberOrZero,
  observationTotalTokens,
  effectiveUnitPrice,
  formatUnitPrice,
  formatTokenCount,
  formatMoney,
  formatClock,
  formatMoment,
  factorText,
  inferenceStatusLabel,
  normalizeObservationSeries,
  buildChartBars,
  readUsageReport,
};
