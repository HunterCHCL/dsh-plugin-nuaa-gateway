/**
 * Per-model settings locks.
 *
 * A lock protects one model's contextWindow/maxTokens draft from automatic
 * bulk replacement (the gateway settings fetch and reset-all). It is stored
 * by the Host and saved to a local JSON file: an explicit modelLockStorePath
 * when configured, otherwise <DSH_PROFILE_DIR>/nuaa-gateway-model-locks.json
 * (or ~/.dsh/nuaa-gateway-model-locks.json). modelLockStorePath: false keeps
 * it in memory only. Only model ids and metadata are stored — never prompts,
 * responses or keys.
 */
import fs from 'node:fs';
import os from 'node:os';
import path from 'node:path';

export const MODEL_LOCK_VERSION = 1;
export const MODEL_LOCK_MAX_ENTRIES = 500;
export const MODEL_LOCK_MAX_ID_LENGTH = 200;
export const MODEL_LOCK_MAX_NAME_LENGTH = 300;
export const MODEL_LOCK_STORE_FILE_NAME = 'nuaa-gateway-model-locks.json';

/**
 * Default local JSON path when the plugin row does not configure
 * modelLockStorePath: <profile dir>/nuaa-gateway-model-locks.json, then
 * ~/.dsh/nuaa-gateway-model-locks.json as a fallback. An explicit
 * modelLockStorePath always wins; false disables persistence.
 */
export function defaultModelLockStorePath(env = process.env, home = os.homedir()) {
  const profileDir = env !== null && env !== undefined && typeof env === 'object'
    && typeof env.DSH_PROFILE_DIR === 'string' ? env.DSH_PROFILE_DIR.trim() : '';
  if (profileDir !== '') return path.join(profileDir, MODEL_LOCK_STORE_FILE_NAME);
  const homeDir = typeof home === 'string' ? home.trim() : '';
  if (homeDir !== '') return path.join(homeDir, '.dsh', MODEL_LOCK_STORE_FILE_NAME);
  return '';
}

function invalid(message, extra = {}) {
  return { ok: false, error: 'INVALID_LOCKS', message, ...extra };
}

function normalizeIds(raw) {
  if (!Array.isArray(raw)) return invalid('设置锁必须是模型 ID 数组。');
  const ids = [];
  const seen = new Set();
  for (let index = 0; index < raw.length; index += 1) {
    if (typeof raw[index] !== 'string') {
      return invalid('设置锁中的模型 ID 必须是字符串。', { index });
    }
    const id = raw[index].trim();
    if (id === '' || id.length > MODEL_LOCK_MAX_ID_LENGTH) {
      return invalid('设置锁中的模型 ID 无效。', { index });
    }
    if (seen.has(id)) continue;
    seen.add(id);
    ids.push(id);
    if (ids.length > MODEL_LOCK_MAX_ENTRIES) {
      return invalid('设置锁最多保存 ' + String(MODEL_LOCK_MAX_ENTRIES) + ' 个模型。');
    }
  }
  return { ok: true, ids };
}

function normalizeNames(raw) {
  if (raw === undefined || raw === null) return { ok: true, names: {} };
  if (typeof raw !== 'object' || Array.isArray(raw)) {
    return { ok: false, error: 'INVALID_NAMES', message: '模型名称必须是以模型 id 为键的对象。' };
  }
  const names = {};
  let count = 0;
  for (const [rawId, rawName] of Object.entries(raw)) {
    const id = rawId.trim();
    if (id === '' || id.length > MODEL_LOCK_MAX_ID_LENGTH) {
      return { ok: false, error: 'INVALID_NAMES', message: '模型名称映射的模型 id 无效。' };
    }
    if (typeof rawName !== 'string') {
      return { ok: false, error: 'INVALID_NAMES', message: '模型名称必须是字符串。' };
    }
    const name = rawName.trim();
    if (name === '' || name.length > MODEL_LOCK_MAX_NAME_LENGTH) {
      return { ok: false, error: 'INVALID_NAMES', message: '模型名称不能为空且不能过长。' };
    }
    names[id] = name;
    count += 1;
    if (count > MODEL_LOCK_MAX_ENTRIES) {
      return { ok: false, error: 'INVALID_NAMES', message: '模型名称最多保存 ' + String(MODEL_LOCK_MAX_ENTRIES) + ' 个。' };
    }
  }
  return { ok: true, names };
}

/** Optional flat-file lock store (atomic rename, version check, corrupt files ignored). */
export function createFileModelLockStore(filePath) {
  const resolved = path.resolve(String(filePath));
  return {
    path: resolved,
    load() {
      try {
        const parsed = JSON.parse(fs.readFileSync(resolved, 'utf8'));
        if (parsed === null || typeof parsed !== 'object'
          || parsed.version !== MODEL_LOCK_VERSION || !Array.isArray(parsed.ids)) return null;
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

/**
 * Create one in-process lock book. `store` is optional `{load, save}`.
 * replace(ids) validates the whole set before mutating.
 */
export function createModelLockBook(options = {}) {
  const now = typeof options.now === 'function' ? options.now : () => Date.now();
  const store = options.store !== undefined && options.store !== null
    && typeof options.store.save === 'function' ? options.store : null;
  let ids = [];
  let names = {};
  let updatedAt = null;
  let namesUpdatedAt = null;
  let lastStoreError = '';

  function nowIso() {
    return new Date(now()).toISOString();
  }

  function persist() {
    if (store === null) return;
    try {
      store.save({ version: MODEL_LOCK_VERSION, updatedAt, namesUpdatedAt, ids, names });
      lastStoreError = '';
    } catch (error) {
      lastStoreError = error instanceof Error ? error.message : String(error);
    }
  }

  if (store !== null && typeof store.load === 'function') {
    try {
      const loaded = store.load();
      if (loaded !== null && loaded !== undefined && loaded.version === MODEL_LOCK_VERSION
        && Array.isArray(loaded.ids)) {
        const checked = normalizeIds(loaded.ids);
        if (checked.ok) {
          ids = checked.ids;
          updatedAt = typeof loaded.updatedAt === 'string' && loaded.updatedAt !== ''
            ? loaded.updatedAt : null;
        }
        const checkedNames = normalizeNames(loaded.names);
        if (checkedNames.ok) {
          names = checkedNames.names;
          namesUpdatedAt = typeof loaded.namesUpdatedAt === 'string' && loaded.namesUpdatedAt !== ''
            ? loaded.namesUpdatedAt : null;
        }
      }
    } catch (error) {
      // Keep running in memory when an old/corrupt store cannot be read.
    }
  }

  function snapshot() {
    return {
      ok: true,
      ids: [...ids],
      names: { ...names },
      persistent: store !== null,
      lastStoreError,
      updatedAt,
      namesUpdatedAt,
      note: '设置锁只阻止「拉取模型设置」与「恢复全部默认」自动覆盖对应模型的上下文/最大输出；仍可手动编辑。',
    };
  }

  function replace(rawIds) {
    const checked = normalizeIds(rawIds);
    if (checked.ok !== true) return checked;
    ids = checked.ids;
    updatedAt = nowIso();
    persist();
    return snapshot();
  }

  function clear() {
    return replace([]);
  }

  function nameMap() {
    return { ...names };
  }

  function replaceNames(rawNames) {
    const checked = normalizeNames(rawNames);
    if (checked.ok !== true) return checked;
    names = checked.names;
    namesUpdatedAt = nowIso();
    persist();
    return snapshot();
  }

  return { snapshot, replace, clear, nameMap, replaceNames };
}
