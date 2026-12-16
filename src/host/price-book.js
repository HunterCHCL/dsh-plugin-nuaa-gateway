/**
 * Locally recorded model/time-slot prices ("price book").
 *
 * Users record component unit prices (CNY per 1M tokens) per model and slot
 * (e.g. peak / off-peak / custom time window) either from the locally inferred
 * usage table or by hand-editing the table. The entries are stored in memory by
 * default, or in an optional local JSON file when the plugin row config sets
 * `priceStorePath`. No prompts, responses, API keys or request headers are
 * stored here. Recorded prices are user notes, not billing evidence.
 */
import fs from 'node:fs';
import path from 'node:path';
import { nuaaPricingFor } from './pricing.js';

export const PRICE_BOOK_VERSION = 1;
export const PRICE_BOOK_MAX_ENTRIES = 500;
export const PRICE_BOOK_MAX_SLOT_LENGTH = 80;
export const PRICE_BOOK_MAX_WINDOW_LENGTH = 160;
export const PRICE_BOOK_MAX_NOTE_LENGTH = 200;
export const PRICE_BOOK_MAX_ID_LENGTH = 96;
export const PRICE_BOOK_PRICE_FIELDS = Object.freeze([
  'inputPrice', 'cacheReadPrice', 'cacheWritePrice', 'outputPrice',
]);

function invalid(error, message, extra = {}) {
  return { ok: false, error, message, ...extra };
}

function cleanText(value, maxLength) {
  if (typeof value !== 'string') return null;
  const trimmed = value.trim();
  if (trimmed.length > maxLength) return null;
  return trimmed;
}

/**
 * Optional flat-file price-book store (atomic rename, version check, corrupt
 * files ignored). Callers decide whether persistence is enabled.
 */
export function createFilePriceStore(filePath) {
  const resolved = path.resolve(String(filePath));
  return {
    path: resolved,
    load() {
      try {
        const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        if (parsed === null || typeof parsed !== 'object'
          || parsed.version !== PRICE_BOOK_VERSION || !Array.isArray(parsed.entries)) return null;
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

function sanitizeEntry(raw, options) {
  if (raw === null || typeof raw !== 'object' || Array.isArray(raw)) {
    return invalid('INVALID_ENTRY', '价格表条目必须是对象。', { index: options.index });
  }
  let id = '';
  if (raw.id === undefined || raw.id === null || raw.id === '') {
    id = options.generateId();
  } else if (typeof raw.id === 'string') {
    id = raw.id.trim();
    if (id === '' || id.length > PRICE_BOOK_MAX_ID_LENGTH) {
      return invalid('INVALID_ENTRY', '价格表记录 ID 无效。', { index: options.index, field: 'id' });
    }
  } else {
    return invalid('INVALID_ENTRY', '价格表记录 ID 无效。', { index: options.index, field: 'id' });
  }
  if (options.seenIds.has(id)) {
    return invalid('DUPLICATE_ID', '价格表记录 ID 重复。', { index: options.index, field: 'id' });
  }
  const model = typeof raw.model === 'string' ? raw.model.trim() : '';
  if (model === '' || nuaaPricingFor(model) === undefined) {
    return invalid('UNKNOWN_MODEL', '价格表中包含未知的 NUAA 模型。', { index: options.index, field: 'model' });
  }
  const slot = typeof raw.slot === 'string' ? raw.slot.trim() : '';
  if (slot === '' || slot.length > PRICE_BOOK_MAX_SLOT_LENGTH) {
    return invalid('INVALID_SLOT', '时段名称不能为空且不能超过 ' + String(PRICE_BOOK_MAX_SLOT_LENGTH) + ' 个字符。',
      { index: options.index, field: 'slot' });
  }
  let windowText = '';
  if (raw.window !== undefined && raw.window !== null) {
    const cleaned = cleanText(raw.window, PRICE_BOOK_MAX_WINDOW_LENGTH);
    if (cleaned === null) {
      return invalid('INVALID_ENTRY', '时段说明格式无效或过长。', { index: options.index, field: 'window' });
    }
    windowText = cleaned;
  }
  let note = '';
  if (raw.note !== undefined && raw.note !== null) {
    const cleaned = cleanText(raw.note, PRICE_BOOK_MAX_NOTE_LENGTH);
    if (cleaned === null) {
      return invalid('INVALID_ENTRY', '备注格式无效或过长。', { index: options.index, field: 'note' });
    }
    note = cleaned;
  }
  const prices = {};
  let priced = 0;
  for (const field of PRICE_BOOK_PRICE_FIELDS) {
    const value = raw[field];
    if (value === undefined || value === null) {
      prices[field] = null;
      continue;
    }
    if (typeof value !== 'number' || !Number.isFinite(value) || value < 0) {
      return invalid('INVALID_PRICE', '单价必须是非负数字或留空。', { index: options.index, field });
    }
    prices[field] = value;
    priced += 1;
  }
  if (priced === 0) {
    return invalid('EMPTY_PRICES', '每条价格记录至少填写一项单价。', { index: options.index, field: 'prices' });
  }
  const updatedAt = options.preserveUpdatedAt === true
    && typeof raw.updatedAt === 'string' && raw.updatedAt !== ''
    ? raw.updatedAt : options.nowIso();
  options.seenIds.add(id);
  return {
    ok: true,
    value: {
      id,
      model,
      slot,
      window: windowText,
      note,
      ...prices,
      updatedAt,
    },
    generatedId: raw.id === undefined || raw.id === null || raw.id === '',
  };
}

function validateEntries(rawEntries, options) {
  if (!Array.isArray(rawEntries)) {
    return invalid('INVALID_ENTRIES', '价格表必须是条目数组。');
  }
  if (rawEntries.length > PRICE_BOOK_MAX_ENTRIES) {
    return invalid('INVALID_ENTRIES', '价格表最多保存 ' + String(PRICE_BOOK_MAX_ENTRIES) + ' 条记录。');
  }
  const entries = [];
  const seenIds = new Set();
  for (let index = 0; index < rawEntries.length; index += 1) {
    let generated = 0;
    const result = sanitizeEntry(rawEntries[index], {
      index,
      seenIds,
      nowIso: options.nowIso,
      preserveUpdatedAt: options.preserveUpdatedAt,
      generateId: () => {
        generated += 1;
        const id = 'pb-' + options.nowMs().toString(36) + '-' + String(options.idCounter.value + generated);
        return id;
      },
    });
    if (!result.ok) return result;
    if (result.generatedId) options.idCounter.value += generated;
    entries.push(result.value);
  }
  return { ok: true, entries };
}

/**
 * Create one in-process price book. `store` is optional `{load, save}`.
 * replace(entries) validates the whole table atomically before mutating.
 */
export function createPriceBook(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const store = options.store !== undefined && options.store !== null
    && typeof options.store.save === 'function' ? options.store : null;
  const idCounter = { value: 0 };
  let entries = [];
  let updatedAt = null;
  let lastStoreError = '';

  function nowIso() {
    return new Date(now()).toISOString();
  }

  function persist() {
    if (store === null) return;
    try {
      store.save({ version: PRICE_BOOK_VERSION, updatedAt, entries });
      lastStoreError = '';
    } catch (error) {
      lastStoreError = error instanceof Error ? error.message : String(error);
    }
  }

  if (store !== null && typeof store.load === 'function') {
    try {
      const loaded = store.load();
      if (loaded !== null && loaded !== undefined && Array.isArray(loaded.entries)) {
        const checked = validateEntries(loaded.entries, {
          nowIso,
          preserveUpdatedAt: true,
          nowMs: now,
          idCounter,
        });
        if (checked.ok) entries = checked.entries;
        updatedAt = typeof loaded.updatedAt === 'string' && loaded.updatedAt !== ''
          ? loaded.updatedAt : null;
      }
    } catch (error) {
      // Keep running in memory when an old/corrupt store cannot be read.
    }
  }

  function snapshot() {
    return {
      ok: true,
      currency: 'CNY',
      unitTokens: 1000000,
      persistent: store !== null,
      lastStoreError,
      updatedAt,
      note: '本机记录的各时段单价（CNY / 每 1M tokens），不是账单；以 /v1/me 实扣为准。',
      entries: entries.map((entry) => ({ ...entry })),
    };
  }

  function replace(rawEntries) {
    const checked = validateEntries(rawEntries, {
      nowIso,
      preserveUpdatedAt: false,
      nowMs: now,
      idCounter,
    });
    if (!checked.ok) return checked;
    entries = checked.entries;
    updatedAt = nowIso();
    persist();
    return snapshot();
  }

  function clear() {
    return replace([]);
  }

  return { snapshot, replace, clear };
}
