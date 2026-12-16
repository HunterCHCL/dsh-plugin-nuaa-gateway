/** Local NUAA price snapshot and pure cost estimation helpers. */

export const NUAA_PRICING_CAPTURED_AT = '2026-12-14';
export const NUAA_PRICING_CURRENCY = 'CNY';
export const NUAA_PRICING_UNIT_TOKENS = 1000000;

/**
 * Base prices from the 2026-12-14 GET /v1/models pricing_profile snapshot,
 * CNY per 1M tokens. The snapshot intentionally does not include the volatile
 * discounts.default / current composite factor: that value changes with the
 * gateway pricing windows and has not been individually reconciled against
 * /v1/me for every model. The model pricing tab labels this as a base price.
 */
const PRICING_TABLE = [
  { id: 'deepseek-v4.1-flash', inputPrice: 1, outputPrice: 4, cacheReadPrice: 0.02, cacheWritePrice: null,
    schedule: [{ days: [1, 2, 3, 4, 5], start: '09:00', end: '12:00', factor: 2 },
      { days: [1, 2, 3, 4, 5], start: '14:00', end: '18:00', factor: 2 }] },
  { id: 'deepseek-flash', inputPrice: 2, outputPrice: 8, cacheReadPrice: 0.04, cacheWritePrice: 0.04, schedule: [] },
  { id: 'deepseek-v4-pro-0813', inputPrice: 9, outputPrice: 27, cacheReadPrice: 0.3, cacheWritePrice: 0.3, schedule: [] },
  { id: 'deepseek/deepseek-v4-pro-0813', inputPrice: 9, outputPrice: 27, cacheReadPrice: 0.3, cacheWritePrice: 0.3, schedule: [] },
  { id: 'deepseek/deepseek-v4.1-flash', inputPrice: 2, outputPrice: 8, cacheReadPrice: 0.04, cacheWritePrice: 0.04, schedule: [] },
  { id: 'glm-5.3', inputPrice: 8, outputPrice: 28, cacheReadPrice: 2, cacheWritePrice: 2, schedule: [] },
  { id: 'glm-5.3-flash', inputPrice: 0.8, outputPrice: 2.8, cacheReadPrice: 0.23, cacheWritePrice: 0.23, schedule: [] },
  { id: 'glm-5.3-flashx', inputPrice: 2, outputPrice: 7, cacheReadPrice: 0.57, cacheWritePrice: 0.57, schedule: [] },
  { id: 'glm-5.4', inputPrice: 8, outputPrice: 28, cacheReadPrice: 2, cacheWritePrice: null, schedule: [] },
  { id: 'kimi-k2.7-code-highspeed', inputPrice: 13, outputPrice: 54, cacheReadPrice: 2.6, cacheWritePrice: 2.6, schedule: [] },
  { id: 'kimi-k2.8-preview', inputPrice: 6.5, outputPrice: 27, cacheReadPrice: 1.7, cacheWritePrice: 1.7, schedule: [] },
  { id: 'kimi-k3', inputPrice: 20, outputPrice: 100, cacheReadPrice: 2, cacheWritePrice: 20, schedule: [] },
  { id: 'minimax-m3.1-flash', inputPrice: 1, outputPrice: 4, cacheReadPrice: 0.1, cacheWritePrice: 0.1, schedule: [] },
  { id: 'minimax-m4', inputPrice: 5, outputPrice: 20, cacheReadPrice: 0.3, cacheWritePrice: null, schedule: [] },
  { id: 'mimo-v2.6-flash', inputPrice: 1, outputPrice: 2, cacheReadPrice: 0.02, cacheWritePrice: 0.02, schedule: [] },
  { id: 'mimo-v2.6-pro', inputPrice: 3, outputPrice: 6, cacheReadPrice: 0.025, cacheWritePrice: 0.025, schedule: [] },
  { id: 'hy:latest', inputPrice: 2, outputPrice: 12, cacheReadPrice: 0.2, cacheWritePrice: 2, schedule: [] },
  { id: 'step-5', inputPrice: 7, outputPrice: 20, cacheReadPrice: 0.7, cacheWritePrice: null, schedule: [] },
  { id: 'step-5-preview', inputPrice: 7, outputPrice: 20, cacheReadPrice: 0.7, cacheWritePrice: null, schedule: [] },
];

const PRICING_BY_ID = new Map(PRICING_TABLE.map((entry) => [entry.id, entry]));

function cloneSchedule(schedule) {
  return Array.isArray(schedule) ? schedule.map((window) => ({ ...window, days: [...window.days] })) : [];
}

/** Return a detached local pricing snapshot for the model dialog. */
export function publicNuaaPricing() {
  return {
    capturedAt: NUAA_PRICING_CAPTURED_AT,
    currency: NUAA_PRICING_CURRENCY,
    unitTokens: NUAA_PRICING_UNIT_TOKENS,
    basis: 'base',
    note: '基准价，不含动态折扣和高峰时段倍率；实际扣费以 /v1/me 为准。',
    items: PRICING_TABLE.map((entry) => ({
      id: entry.id,
      inputPrice: entry.inputPrice,
      outputPrice: entry.outputPrice,
      cacheReadPrice: entry.cacheReadPrice,
      cacheWritePrice: entry.cacheWritePrice,
      schedule: cloneSchedule(entry.schedule),
    })),
  };
}

/** Look up one snapshot row (detached) or undefined for an unknown id. */
export function nuaaPricingFor(id) {
  const entry = PRICING_BY_ID.get(id);
  if (entry === undefined) return undefined;
  return {
    id: entry.id,
    inputPrice: entry.inputPrice,
    outputPrice: entry.outputPrice,
    cacheReadPrice: entry.cacheReadPrice,
    cacheWritePrice: entry.cacheWritePrice,
    schedule: cloneSchedule(entry.schedule),
  };
}

function positiveNumber(value) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : 0;
}

/**
 * Estimate base-price CNY charges for one usage sample. reasoning tokens are
 * already included in outputTokens (as in gateway usage), so callers must not
 * add them twice. The optional multiplier lets the caller model a known window
 * or discount factor; the returned value is an estimate, not an account charge.
 */
export function estimateNuaaCost(id, usage, multiplier = 1) {
  const price = nuaaPricingFor(id);
  if (price === undefined) return null;
  const input = positiveNumber(usage?.input);
  const output = positiveNumber(usage?.output);
  const cacheRead = positiveNumber(usage?.cacheRead);
  const cacheWrite = positiveNumber(usage?.cacheWrite);
  const factor = Number.isFinite(multiplier) && multiplier >= 0 ? multiplier : 1;
  const total = input * price.inputPrice
    + cacheRead * price.cacheReadPrice
    + cacheWrite * (price.cacheWritePrice ?? 0)
    + output * price.outputPrice;
  return total * factor / NUAA_PRICING_UNIT_TOKENS;
}
