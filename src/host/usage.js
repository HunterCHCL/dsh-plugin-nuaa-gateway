/**
 * Local NUAA usage monitoring.
 *
 * DSH emits a `usage` StreamChunk for each model call (inputTokens is uncached
 * input; cacheReadTokens/cacheWriteTokens are separate; outputTokens already
 * includes reasoning). The plugin records those chunks and pairs the accumulated
 * token vectors with increments of `/v1/me` `budget_spent`. Each paired batch
 * becomes one observation that price-inference.js can solve for unit prices.
 *
 * No prompts, responses, API keys or request headers are stored.
 */
import fs from 'node:fs';
import path from 'node:path';
import {
  baselineScheduleFor, scheduleSignature,
} from './price-schedules.js';
import {
  USAGE_TIME_ZONE, inferPriceBuckets, periodForModel,
} from './price-inference.js';

export const USAGE_STORE_VERSION = 1;
export const USAGE_MAX_OBSERVATIONS = 2000;
export const USAGE_RETENTION_MS = 14 * 24 * 60 * 60 * 1000;
export const USAGE_QUOTA_DELAY_MS = 250;
export const USAGE_QUOTA_RETRY_MS = 1200;
export const USAGE_BASELINE_FRESH_MS = 30000;
export const USAGE_QUOTA_RETRIES = 2;
export const USAGE_REPORT_CHART_POINTS = 160;
export const USAGE_REPORT_MAX_BUCKETS = 80;

const TERMINAL_QUOTA_ERRORS = new Set([
  'NO_KEY', 'BAD_BASE_URL', 'NO_QUOTA_SOURCE', 'BAD_ACCOUNT', 'RESPONSE_TOO_LARGE',
]);

function errorText(error) {
  if (error === null || error === undefined) return 'UNKNOWN';
  if (typeof error === 'string') return error;
  if (error instanceof Error) return error.code !== undefined ? String(error.code) : error.message;
  if (typeof error.error === 'string') return error.error;
  if (typeof error.message === 'string') return error.message;
  return String(error);
}

function toCount(value) {
  const number = typeof value === 'number' ? value : Number(value);
  if (!Number.isFinite(number) || number <= 0) return 0;
  return Math.min(Number.MAX_SAFE_INTEGER, Math.floor(number));
}

function roundMoney(value) {
  return Math.round(value * 1_000_000) / 1_000_000;
}

/** Normalize a DSH TokenUsage object (or its short internal field names). */
export function normalizeUsage(usage) {
  const source = usage !== null && typeof usage === 'object' ? usage : {};
  return {
    input: toCount(source.inputTokens ?? source.input),
    cacheRead: toCount(source.cacheReadTokens ?? source.cacheRead),
    cacheWrite: toCount(source.cacheWriteTokens ?? source.cacheWrite),
    output: toCount(source.outputTokens ?? source.output),
    reasoning: toCount(source.reasoningTokens ?? source.reasoning),
    total: toCount(source.totalTokens ?? source.total),
  };
}

export function usageTokenTotal(usage) {
  return usage.input + usage.cacheRead + usage.cacheWrite + usage.output;
}

function parseAccount(account) {
  if (account === null || account === undefined || typeof account !== 'object') return null;
  const spent = Number(account.budget_spent);
  if (!Number.isFinite(spent) || spent < 0) return null;
  return {
    spent: roundMoney(spent),
    resetAt: typeof account.budget_reset_at === 'string' ? account.budget_reset_at.trim() : '',
  };
}

function sanitizeObservation(raw) {
  if (raw === null || raw === undefined || typeof raw !== 'object') return null;
  const model = typeof raw.model === 'string' ? raw.model.trim() : '';
  if (model === '') return null;
  const at = Number(raw.at);
  const cost = Number(raw.cost);
  if (!Number.isFinite(at) || !Number.isFinite(cost) || cost <= 0) return null;
  const input = toCount(raw.input);
  const cacheRead = toCount(raw.cacheRead);
  const cacheWrite = toCount(raw.cacheWrite);
  const output = toCount(raw.output);
  if (input + cacheRead + cacheWrite + output <= 0) return null;
  const first = Number(raw.firstAt);
  const requests = toCount(raw.requests);
  const scheduleKey = typeof raw.scheduleKey === 'string' ? raw.scheduleKey.trim() : '';
  return {
    model,
    at,
    firstAt: Number.isFinite(first) ? Math.min(first, at) : at,
    requests: requests > 0 ? requests : 1,
    input,
    cacheRead,
    cacheWrite,
    output,
    cost: roundMoney(cost),
    mixedPeriods: raw.mixedPeriods === true,
    scheduleKey: scheduleKey.slice(0, 80),
  };
}

/** Optional flat-file store. Callers decide whether persistence is enabled. */
export function createFileUsageStore(filePath) {
  const resolved = path.resolve(String(filePath));
  return {
    path: resolved,
    load() {
      try {
        const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        if (parsed === null || typeof parsed !== 'object'
          || parsed.version !== USAGE_STORE_VERSION || !Array.isArray(parsed.observations)) return null;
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

/** A report with no monitored usage yet. */
export function emptyUsageReport(timeZone = USAGE_TIME_ZONE) {
  return {
    ok: true,
    generatedAt: new Date().toISOString(),
    currency: 'CNY',
    unitTokens: 1000000,
    timeZone,
    note: '本地观测推断，不是账单；短期有效，跨天或调价后需重新累计。',
    monitor: {
      persistent: false,
      retentionMs: USAGE_RETENTION_MS,
      maxObservations: USAGE_MAX_OBSERVATIONS,
      sampleCount: 0,
      baseline: null,
      pending: null,
      lastQuotaError: '',
      lastStoreError: '',
      unattributedCost: 0,
      dropped: { mixedModels: 0, unpriced: 0, resets: 0, beforeBaseline: 0 },
    },
    items: [],
  };
}

/**
 * Create one in-process usage meter. `readQuota` must resolve to
 * `{ ok:true, account }` or `{ ok:false, error }`; it is called after request
 * batches and never blocks the model stream.
 */
export function createUsageMeter(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const readQuota = typeof options.readQuota === 'function' ? options.readQuota : null;
  const setTimer = typeof options.setTimer === 'function'
    ? options.setTimer
    : (fn, ms) => {
      const handle = setTimeout(fn, ms);
      if (handle !== null && handle !== undefined && typeof handle.unref === 'function') handle.unref();
      return handle;
    };
  const clearTimer = typeof options.clearTimer === 'function'
    ? options.clearTimer
    : (handle) => clearTimeout(handle);
  const quotaDelayMs = Number.isFinite(options.quotaDelayMs) ? Math.max(0, options.quotaDelayMs) : USAGE_QUOTA_DELAY_MS;
  const quotaRetryMs = Number.isFinite(options.quotaRetryMs) ? Math.max(0, options.quotaRetryMs) : USAGE_QUOTA_RETRY_MS;
  const baselineFreshMs = Number.isFinite(options.baselineFreshMs)
    ? Math.max(0, options.baselineFreshMs) : USAGE_BASELINE_FRESH_MS;
  const quotaRetries = Number.isFinite(options.quotaRetries)
    ? Math.max(0, Math.floor(options.quotaRetries)) : USAGE_QUOTA_RETRIES;
  const maxObservations = Number.isFinite(options.maxObservations)
    ? Math.max(1, Math.floor(options.maxObservations)) : USAGE_MAX_OBSERVATIONS;
  const retentionMs = Number.isFinite(options.retentionMs)
    ? Math.max(0, options.retentionMs) : USAGE_RETENTION_MS;
  const chartPoints = Number.isFinite(options.chartPoints)
    ? Math.max(1, Math.floor(options.chartPoints)) : USAGE_REPORT_CHART_POINTS;
  const maxBuckets = Number.isFinite(options.maxBuckets)
    ? Math.max(1, Math.floor(options.maxBuckets)) : USAGE_REPORT_MAX_BUCKETS;
  const timeZone = typeof options.timeZone === 'string' && options.timeZone.trim() !== ''
    ? options.timeZone.trim() : USAGE_TIME_ZONE;
  const store = options.store !== undefined
    && options.store !== null && typeof options.store.save === 'function'
    ? options.store : null;
  const scheduleFor = typeof options.scheduleFor === 'function' ? options.scheduleFor : null;

  function currentRules(modelId) {
    if (scheduleFor !== null) {
      try {
        const resolved = scheduleFor(modelId);
        if (resolved !== null && resolved !== undefined && Array.isArray(resolved.schedule)) {
          return {
            schedule: resolved.schedule,
            key: typeof resolved.key === 'string' && resolved.key !== ''
              ? resolved.key : scheduleSignature(resolved.schedule),
          };
        }
      } catch (error) {
        // Fall back to the baseline schedule when a resolver fails.
      }
    }
    const fallback = baselineScheduleFor(modelId);
    return { schedule: fallback, key: scheduleSignature(fallback) };
  }

  let observations = [];
  if (store !== null && typeof store.load === 'function') {
    try {
      const loaded = store.load();
      if (loaded !== null && loaded !== undefined && Array.isArray(loaded.observations)) {
        observations = loaded.observations.map(sanitizeObservation).filter((entry) => entry !== null);
      }
    } catch (error) {
      // Keep running in memory when an old/corrupt store cannot be read.
    }
  }

  let baseline = null;
  let pending = null;
  let lastQuotaError = '';
  let lastStoreError = '';
  let unattributedCost = 0;
  const dropped = { mixedModels: 0, unpriced: 0, resets: 0, beforeBaseline: 0 };
  let timerHandle = null;
  let timerDue = 0;
  let inFlight = false;
  let wantRead = false;
  let disposed = false;

  function persist() {
    if (store === null) return;
    try {
      store.save({ version: USAGE_STORE_VERSION, observations });
      lastStoreError = '';
    } catch (error) {
      lastStoreError = errorText(error);
    }
  }

  function prune() {
    const cutoff = now() - retentionMs;
    const kept = observations.filter((entry) => entry.at >= cutoff);
    kept.sort((left, right) => left.at - right.at);
    observations = kept.length > maxObservations ? kept.slice(kept.length - maxObservations) : kept;
  }

  function requestRead(delayMs) {
    if (disposed || readQuota === null) {
      if (readQuota === null) lastQuotaError = 'NO_QUOTA_SOURCE';
      return;
    }
    if (inFlight) {
      wantRead = true;
      return;
    }
    const delay = Math.max(0, Number.isFinite(delayMs) ? delayMs : 0);
    const due = now() + delay;
    if (timerHandle !== null) {
      if (due >= timerDue) return;
      clearTimer(timerHandle);
      timerHandle = null;
      timerDue = 0;
    }
    timerDue = due;
    timerHandle = setTimer(() => {
      timerHandle = null;
      timerDue = 0;
      void runRead();
    }, delay);
  }

  function observeAccount(account, at) {
    const parsed = parseAccount(account);
    if (parsed === null) {
      lastQuotaError = 'BAD_ACCOUNT';
      return;
    }
    const snapshot = { at, spent: parsed.spent, resetAt: parsed.resetAt };
    if (baseline === null) {
      baseline = snapshot;
      if (pending !== null) {
        dropped.beforeBaseline += 1;
        pending = null;
      }
      return;
    }
    const resetChanged = snapshot.resetAt !== baseline.resetAt || snapshot.spent + 1e-9 < baseline.spent;
    if (resetChanged) {
      baseline = snapshot;
      if (pending !== null) {
        dropped.resets += 1;
        pending = null;
      }
      return;
    }
    const delta = roundMoney(snapshot.spent - baseline.spent);
    if (delta === 0) {
      if (pending !== null) {
        if ((pending.zeroTries || 0) < quotaRetries) {
          pending.zeroTries = (pending.zeroTries || 0) + 1;
          requestRead(quotaRetryMs);
          return;
        }
        dropped.unpriced += 1;
        pending = null;
      }
      baseline = snapshot;
      return;
    }
    // A positive delta without any locally observed request likely belongs to
    // another client using the same key; do not assign it to our token rows.
    if (pending === null) {
      unattributedCost = roundMoney(unattributedCost + delta);
      baseline = snapshot;
      return;
    }
    const batch = pending;
    pending = null;
    baseline = snapshot;
    if (batch.models.size !== 1) {
      dropped.mixedModels += 1;
      return;
    }
    const [model, entry] = [...batch.models.entries()][0];
    const observation = {
      model,
      at: batch.lastAt,
      firstAt: batch.firstAt,
      requests: entry.requests,
      input: entry.input,
      cacheRead: entry.cacheRead,
      cacheWrite: entry.cacheWrite,
      output: entry.output,
      cost: delta,
      mixedPeriods: entry.mixedPeriods === true,
      scheduleKey: typeof entry.scheduleKey === 'string' ? entry.scheduleKey : '',
    };
    observations.push(observation);
    prune();
    persist();
  }

  async function runRead() {
    if (disposed || readQuota === null) return;
    if (inFlight) {
      wantRead = true;
      return;
    }
    inFlight = true;
    let result;
    try {
      result = await readQuota();
    } catch (error) {
      result = { ok: false, error: errorText(error) };
    }
    inFlight = false;
    if (disposed) return;
    if (result !== null && result !== undefined && result.ok === true && result.account) {
      lastQuotaError = '';
      observeAccount(result.account, now());
    } else {
      lastQuotaError = result !== null && result !== undefined && result.ok === true
        ? 'BAD_ACCOUNT' : errorText(result);
      if (pending !== null && !TERMINAL_QUOTA_ERRORS.has(lastQuotaError)
        && (pending.failures || 0) < quotaRetries) {
        pending.failures = (pending.failures || 0) + 1;
        requestRead(quotaRetryMs);
      }
    }
    if (wantRead) {
      wantRead = false;
      requestRead(0);
    }
  }

  function noteRequestStart(at) {
    if (disposed) return;
    const when = Number.isFinite(at) ? at : now();
    if (pending === null && (baseline === null || when - baseline.at > baselineFreshMs)) requestRead(0);
  }

  function recordUsage({ model, usage, at } = {}) {
    if (disposed) return false;
    const modelId = typeof model === 'string' ? model.trim() : '';
    if (modelId === '') return false;
    const normalized = normalizeUsage(usage);
    if (usageTokenTotal(normalized) <= 0) return false;
    const when = Number.isFinite(at) ? at : now();
    if (pending === null) {
      pending = {
        models: new Map(), requests: 0, firstAt: when, lastAt: when, zeroTries: 0, failures: 0,
      };
    }
    let entry = pending.models.get(modelId);
    if (entry === undefined) {
      entry = {
        requests: 0, input: 0, cacheRead: 0, cacheWrite: 0, output: 0,
        bucketKey: null, mixedPeriods: false, scheduleKey: '',
      };
      pending.models.set(modelId, entry);
    }
    entry.requests += 1;
    entry.input += normalized.input;
    entry.cacheRead += normalized.cacheRead;
    entry.cacheWrite += normalized.cacheWrite;
    entry.output += normalized.output;
    const rules = currentRules(modelId);
    const period = periodForModel(modelId, when, { schedule: rules.schedule }, timeZone);
    const key = period === null ? 'unknown' : period.key;
    if (entry.bucketKey === null) entry.bucketKey = key;
    else if (entry.bucketKey !== key) entry.mixedPeriods = true;
    if (entry.scheduleKey === '') entry.scheduleKey = rules.key;
    else if (entry.scheduleKey !== rules.key) entry.mixedPeriods = true;
    pending.requests += 1;
    pending.firstAt = Math.min(pending.firstAt, when);
    pending.lastAt = Math.max(pending.lastAt, when);
    pending.zeroTries = 0;
    pending.failures = 0;
    requestRead(quotaDelayMs);
    return true;
  }

  function refresh() {
    if (!disposed) requestRead(0);
  }

  function buildReport() {
    prune();
    const groups = new Map();
    for (const observation of observations) {
      let list = groups.get(observation.model);
      if (list === undefined) {
        list = [];
        groups.set(observation.model, list);
      }
      list.push(observation);
    }
    const items = [];
    for (const [model, list] of groups) {
      list.sort((left, right) => left.at - right.at);
      let requests = 0;
      const totals = { input: 0, cacheRead: 0, cacheWrite: 0, output: 0, tokens: 0, cost: 0 };
      for (const entry of list) {
        requests += entry.requests;
        for (const component of ['input', 'cacheRead', 'cacheWrite', 'output']) totals[component] += entry[component];
        totals.tokens += entry.input + entry.cacheRead + entry.cacheWrite + entry.output;
        totals.cost += entry.cost;
      }
      totals.cost = roundMoney(totals.cost);
      const rules = currentRules(model);
      const baselineKey = scheduleSignature(baselineScheduleFor(model));
      let skippedStaleSchedules = 0;
      let staleMixedPeriods = 0;
      const active = [];
      for (const entry of list) {
        const entryKey = typeof entry.scheduleKey === 'string' && entry.scheduleKey !== ''
          ? entry.scheduleKey : baselineKey;
        if (entryKey !== rules.key) {
          if (entry.mixedPeriods !== true) skippedStaleSchedules += 1;
          else staleMixedPeriods += 1;
          continue;
        }
        active.push(entry);
      }
      const inference = inferPriceBuckets(model, active, timeZone, { schedule: rules.schedule });
      const skippedMixedPeriods = inference.skippedMixedPeriods + staleMixedPeriods;
      const publicObservations = active.slice(-chartPoints).map((entry) => {
        const period = entry.mixedPeriods === true || !Number.isFinite(entry.at)
          ? null : periodForModel(model, entry.at, { schedule: rules.schedule }, timeZone);
        return {
          at: new Date(entry.at).toISOString(),
          firstAt: new Date(entry.firstAt).toISOString(),
          requests: entry.requests,
          input: entry.input,
          cacheRead: entry.cacheRead,
          cacheWrite: entry.cacheWrite,
          output: entry.output,
          cost: entry.cost,
          mixedPeriods: entry.mixedPeriods === true,
          bucket: period === null ? null : period.key,
          slotLabel: period === null ? '' : period.slotLabel,
          factor: period === null ? null : period.factor,
        };
      });
      items.push({
        id: model,
        requests,
        totals,
        skippedMixedPeriods,
        skippedStaleSchedules,
        observations: publicObservations,
        buckets: inference.buckets.slice(-maxBuckets),
      });
    }
    items.sort((left, right) => (left.id < right.id ? -1 : left.id > right.id ? 1 : 0));

    let pendingView = null;
    if (pending !== null) {
      let tokens = 0;
      for (const entry of pending.models.values()) {
        tokens += entry.input + entry.cacheRead + entry.cacheWrite + entry.output;
      }
      pendingView = {
        requests: pending.requests,
        since: new Date(pending.firstAt).toISOString(),
        models: [...pending.models.keys()],
        tokens,
      };
    }
    return {
      ok: true,
      generatedAt: new Date(now()).toISOString(),
      currency: 'CNY',
      unitTokens: 1000000,
      timeZone,
      note: '本地观测推断，不是账单；只在短期有效，跨天或网关调价后应重新累计。',
      monitor: {
        persistent: store !== null,
        retentionMs,
        maxObservations,
        sampleCount: observations.length,
        baseline: baseline === null ? null : {
          at: new Date(baseline.at).toISOString(),
          spent: baseline.spent,
          resetAt: baseline.resetAt,
        },
        pending: pendingView,
        lastQuotaError,
        lastStoreError,
        unattributedCost: roundMoney(unattributedCost),
        dropped: { ...dropped },
      },
      items,
    };
  }

  function dispose() {
    disposed = true;
    if (timerHandle !== null) {
      clearTimer(timerHandle);
      timerHandle = null;
      timerDue = 0;
    }
    wantRead = false;
  }

  if (readQuota === null) lastQuotaError = 'NO_QUOTA_SOURCE';

  return {
    noteRequestStart,
    recordUsage,
    refresh,
    report: buildReport,
    dispose,
  };
}

/**
 * Pass every StreamChunk through and record the final usage chunk at finish (or
 * when the stream closes). Wrap only NUAA provider streams at their source, so
 * retries are counted once and an official fallback is never attributed here.
 */
export async function* monitorUsageStream(meter, options, stream) {
  let seen = null;
  let committed = false;
  if (meter !== null && meter !== undefined && typeof meter.noteRequestStart === 'function') {
    try { meter.noteRequestStart(); } catch (error) { /* monitoring must not break the stream */ }
  }
  function commit() {
    if (committed || seen === null) return;
    committed = true;
    if (meter !== null && meter !== undefined && typeof meter.recordUsage === 'function') {
      try { meter.recordUsage({ model: options?.model, usage: seen }); } catch (error) { /* never break the stream */ }
    }
  }
  try {
    for await (const chunk of stream) {
      if (chunk !== null && typeof chunk === 'object' && chunk.type === 'usage'
        && chunk.usage !== null && typeof chunk.usage === 'object') {
        seen = chunk.usage;
      }
      if (chunk !== null && typeof chunk === 'object' && chunk.type === 'finish') commit();
      yield chunk;
    }
  } finally {
    commit();
  }
}
