'use strict';
/** Pure helpers and fetch wrappers for the locally recorded price book. */
const { PRICE_BOOK_PATH } = require('./constants.cjs');

const PRICE_BOOK_PRICE_FIELDS = Object.freeze([
  { field: 'inputPrice', component: 'input', label: '未缓存输入' },
  { field: 'cacheReadPrice', component: 'cacheRead', label: '缓存读取' },
  { field: 'cacheWritePrice', component: 'cacheWrite', label: '缓存写入' },
  { field: 'outputPrice', component: 'output', label: '输出（含思考）' },
]);
const PRICE_BOOK_FIELD_NAMES = Object.freeze(PRICE_BOOK_PRICE_FIELDS.map((entry) => entry.field));
const PRICE_BOOK_MAX_SLOT_LENGTH = 80;
const PRICE_BOOK_MAX_WINDOW_LENGTH = 160;
const PRICE_BOOK_MAX_NOTE_LENGTH = 200;

let entryCounter = 0;

function nextPriceEntryId() {
  entryCounter += 1;
  return 'price-' + Date.now().toString(36) + '-' + String(entryCounter);
}

function priceText(value) {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? String(value) : '';
}

/** Parse one editable price input; blank means "not recorded" (null). */
function parsePriceInput(raw) {
  const text = String(raw === undefined || raw === null ? '' : raw).trim();
  if (text === '') return { ok: true, value: null };
  if (!/^(?:\d+(?:\.\d*)?|\.\d+)$/.test(text)) {
    return { ok: false, value: null, error: '请输入非负数字单价（或留空）' };
  }
  const value = Number(text);
  if (!Number.isFinite(value) || value < 0) {
    return { ok: false, value: null, error: '请输入非负数字单价（或留空）' };
  }
  return { ok: true, value };
}

function draftFromEntry(entry) {
  const source = entry !== null && typeof entry === 'object' ? entry : {};
  const draft = {
    id: typeof source.id === 'string' ? source.id : '',
    model: typeof source.model === 'string' ? source.model : '',
    slot: typeof source.slot === 'string' ? source.slot : '',
    window: typeof source.window === 'string' ? source.window : '',
    note: typeof source.note === 'string' ? source.note : '',
  };
  for (const field of PRICE_BOOK_FIELD_NAMES) draft[field] = priceText(source[field]);
  return draft;
}

function entriesToDrafts(entries) {
  const list = Array.isArray(entries) ? entries : [];
  const seen = new Set();
  return list.map((entry) => {
    const draft = draftFromEntry(entry);
    if (draft.id === '' || seen.has(draft.id)) draft.id = nextPriceEntryId();
    seen.add(draft.id);
    return draft;
  });
}

function createPriceDraft(model) {
  return {
    id: nextPriceEntryId(),
    model: typeof model === 'string' ? model : '',
    slot: '',
    window: '',
    note: '',
    inputPrice: '',
    cacheReadPrice: '',
    cacheWritePrice: '',
    outputPrice: '',
  };
}

/** Validate editable drafts; returns parsed Host-shaped values and per-row errors. */
function validatePriceDrafts(drafts, modelIds) {
  const list = Array.isArray(drafts) ? drafts : [];
  const allowed = Array.isArray(modelIds) && modelIds.length > 0 ? new Set(modelIds) : null;
  const errors = {};
  const values = [];
  const seenIds = new Set();
  for (let index = 0; index < list.length; index += 1) {
    const draft = list[index] !== null && typeof list[index] === 'object' ? list[index] : {};
    const id = typeof draft.id === 'string' ? draft.id.trim() : '';
    const rowErrors = {};
    if (id === '') rowErrors.id = '记录 ID 缺失';
    else if (seenIds.has(id)) rowErrors.id = '记录 ID 重复';
    else seenIds.add(id);
    const model = typeof draft.model === 'string' ? draft.model.trim() : '';
    if (model === '') rowErrors.model = '请选择模型';
    else if (allowed !== null && !allowed.has(model)) rowErrors.model = '未知模型';
    const slot = typeof draft.slot === 'string' ? draft.slot.trim() : '';
    if (slot === '') rowErrors.slot = '请填写时段名称';
    else if (slot.length > PRICE_BOOK_MAX_SLOT_LENGTH) rowErrors.slot = '时段名称过长';
    const windowText = typeof draft.window === 'string' ? draft.window.trim() : '';
    if (windowText.length > PRICE_BOOK_MAX_WINDOW_LENGTH) rowErrors.window = '时段说明过长';
    const note = typeof draft.note === 'string' ? draft.note.trim() : '';
    if (note.length > PRICE_BOOK_MAX_NOTE_LENGTH) rowErrors.note = '备注过长';
    const prices = {};
    let priced = 0;
    let priceInvalid = false;
    for (const info of PRICE_BOOK_PRICE_FIELDS) {
      const parsed = parsePriceInput(draft[info.field]);
      if (!parsed.ok) {
        rowErrors[info.field] = parsed.error;
        priceInvalid = true;
        prices[info.field] = null;
      } else {
        prices[info.field] = parsed.value;
        if (parsed.value !== null) priced += 1;
      }
    }
    if (!priceInvalid && priced === 0) rowErrors.prices = '至少填写一项单价';
    if (Object.keys(rowErrors).length > 0) errors[id !== '' ? id : '#' + String(index)] = rowErrors;
    values.push({ id, model, slot, window: windowText, note, ...prices });
  }
  return { ok: Object.keys(errors).length === 0, errors, values };
}

/** True when an inferred bucket has at least one finite component price to record. */
function bucketHasRecordablePrice(bucket) {
  const prices = bucket !== null && typeof bucket === 'object'
    && bucket.prices !== null && typeof bucket.prices === 'object' ? bucket.prices : {};
  return PRICE_BOOK_PRICE_FIELDS.some((info) => {
    const value = prices[info.component];
    return typeof value === 'number' && Number.isFinite(value) && value >= 0;
  });
}

/**
 * Record one inferred bucket into the draft list, upserting the row for the
 * same model + slot label so repeated recordings update rather than duplicate.
 */
function recordBucketPrice(entries, model, bucket, options = {}) {
  const list = (Array.isArray(entries) ? entries : []).map((entry) => ({ ...entry }));
  if (!bucketHasRecordablePrice(bucket)) {
    return { ok: false, entries: list, error: 'EMPTY_PRICES' };
  }
  const prices = bucket.prices;
  const priceFields = {};
  for (const info of PRICE_BOOK_PRICE_FIELDS) {
    const value = prices[info.component];
    priceFields[info.field] = typeof value === 'number' && Number.isFinite(value) && value >= 0
      ? String(value) : '';
  }
  const slot = String(bucket.slotLabel || bucket.slotKey || '时段').trim() || '时段';
  const windowText = typeof options.window === 'string' ? options.window.trim() : '';
  const date = typeof bucket.date === 'string' ? bucket.date.trim() : '';
  const samples = typeof bucket.samples === 'number' && Number.isFinite(bucket.samples)
    ? bucket.samples : 0;
  const parts = [];
  if (date !== '') parts.push(date);
  parts.push('推断');
  parts.push(String(samples) + ' 样本');
  const note = parts.join(' · ');
  const existingIndex = list.findIndex((entry) => entry.model === model && String(entry.slot || '').trim() === slot);
  if (existingIndex >= 0) {
    const existing = list[existingIndex];
    list[existingIndex] = {
      ...existing,
      ...priceFields,
      window: windowText !== '' ? windowText : (existing.window || ''),
      note,
    };
    return { ok: true, entries: list, action: 'updated', slot };
  }
  list.push({
    id: nextPriceEntryId(),
    model: typeof model === 'string' ? model : '',
    slot,
    window: windowText,
    note,
    ...priceFields,
  });
  return { ok: true, entries: list, action: 'added', slot };
}

function describePriceBookFailure(result) {
  const value = result !== null && result !== undefined && typeof result === 'object' ? result : {};
  if (typeof value.message === 'string' && value.message !== '') return value.message;
  switch (value.error) {
    case 'INVALID_ENTRIES': return '价格表格式无效（最多 500 条）。';
    case 'INVALID_ENTRY': return '价格表记录格式无效。';
    case 'UNKNOWN_MODEL': return '价格表中包含未知的 NUAA 模型。';
    case 'INVALID_SLOT': return '时段名称不能为空且不能过长。';
    case 'INVALID_PRICE': return '单价必须是非负数字或留空。';
    case 'EMPTY_PRICES': return '每条价格记录至少填写一项单价。';
    case 'DUPLICATE_ID': return '价格表记录 ID 重复。';
    case 'BAD_RESPONSE': return 'Host 返回了无法解析的响应。';
    default: break;
  }
  if (typeof value.error === 'string' && value.error !== '') return '价格表操作失败：' + value.error;
  if (value instanceof Error) return value.message;
  return '价格表操作失败，请稍后重试。';
}

async function readPriceBook(fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const response = await doFetch(PRICE_BOOK_PATH, { credentials: 'include', cache: 'no-store' });
  let body = null;
  try { body = await response.json(); } catch (error) { body = null; }
  if (body === null || typeof body !== 'object' || body.ok !== true || !Array.isArray(body.entries)) {
    const failure = new Error('HTTP ' + String(response.status));
    failure.status = response.status;
    failure.body = body;
    throw failure;
  }
  return body;
}

async function writePriceBook(entries, fetchImpl) {
  const doFetch = fetchImpl || fetch;
  const payload = { entries: Array.isArray(entries) ? entries : [] };
  const response = await doFetch(PRICE_BOOK_PATH, {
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

module.exports = {
  PRICE_BOOK_PRICE_FIELDS,
  PRICE_BOOK_FIELD_NAMES,
  nextPriceEntryId,
  parsePriceInput,
  draftFromEntry,
  entriesToDrafts,
  createPriceDraft,
  validatePriceDrafts,
  bucketHasRecordablePrice,
  recordBucketPrice,
  describePriceBookFailure,
  readPriceBook,
  writePriceBook,
};
