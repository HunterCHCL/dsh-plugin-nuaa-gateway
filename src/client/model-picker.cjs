'use strict';
/** Three-tab NUAA model dialog opened by right-clicking the campus chip. */
const { OPEN_MODELS_EVENT } = require('./constants.cjs');
const { modalCss } = require('./model-styles.cjs');
const {
  readModelState, writeModelConfig, groupModelsByVendor, filterModels, toggleModelId,
  takePendingReturnFocus, notifyModelsChanged, fetchGatewayCatalog, writeModelLocks,
} = require('./model-settings.cjs');
const { DEFAULT_PRICE_MODEL, scheduleLabel } = require('./model-pricing.cjs');
const {
  createPriceDraft, entriesToDrafts, validatePriceDrafts,
  recordBucketPrice, readPriceBook, writePriceBook,
  describePriceBookFailure,
} = require('./model-price-book.cjs');
const {
  settingsDraft, resetSettingsDraft, validateSettingsDraft,
  mergeCatalogState, applyFetchedSettings, toggleLockId, lockIdsFromSnapshot, lockMetaFromSnapshot,
} = require('./model-preferences.cjs');
const {
  draftFromSchedule, toggleScheduleDay, addScheduleRange,
  removeScheduleRange, updateScheduleRange, copyScheduleDay, validateScheduleDraft,
  scheduleMatchesBaseline, scheduleEqualsWindows, readPriceSchedules, writePriceSchedule,
  describeScheduleFailure,
} = require('./model-schedule.cjs');
const {
  clampInteger, hour24From, splitHour24, clockPickerFromValue, clockPreview,
} = require('./model-clock.cjs');
const { buildChartBars, readUsageReport } = require('./model-usage.cjs');
const { describeFailure, failureFor, quotaErrorLabel } = require('./error-labels.cjs');
const { renderModelsTab } = require('./tab-models.cjs');
const { renderPricingTab } = require('./tab-pricing.cjs');
const { renderSettingsTab } = require('./tab-settings.cjs');
const { renderScheduleEditor, renderScheduleFooter } = require('./schedule-editor.cjs');

const DIALOG_TABS = Object.freeze([
  { id: 'models', label: '模型选择' },
  { id: 'pricing', label: '模型计价' },
  { id: 'settings', label: '模型设置' },
]);

function createModelPicker(React, h) {
  /** Build the overlay mount for the NUAA model dialog. */
  function ModelDialog({ onClose }) {
    const dialogRef = React.useRef(null);
    const searchRef = React.useRef(null);
    const previousFocusRef = React.useRef(null);
    const aliveRef = React.useRef(true);
    const tabRefs = React.useRef({});
    const scheduleReturnFocusRef = React.useRef(null);
    const clockReturnFocusRef = React.useRef(null);
    const scheduleTitleRef = React.useRef(null);
    const clockRef = React.useRef(null);

    const [phase, setPhase] = React.useState('loading');
    const [tab, setTab] = React.useState('models');
    const [models, setModels] = React.useState([]);
    const [enabled, setEnabled] = React.useState([]);
    const [revision, setRevision] = React.useState(null);
    const [writable, setWritable] = React.useState(false);
    const [reasoning, setReasoning] = React.useState('high');
    const [draft, setDraft] = React.useState({});
    const [pricing, setPricing] = React.useState(null);
    const [priceModel, setPriceModel] = React.useState(DEFAULT_PRICE_MODEL);
    const [priceBook, setPriceBook] = React.useState(null);
    const [priceEntries, setPriceEntries] = React.useState([]);
    const [priceBookPhase, setPriceBookPhase] = React.useState('loading');
    const [priceBookError, setPriceBookError] = React.useState('');
    const [priceBookNotice, setPriceBookNotice] = React.useState('');
    const [priceBookSaving, setPriceBookSaving] = React.useState(false);
    const [priceBookReloadKey, setPriceBookReloadKey] = React.useState(0);
    const [saving, setSaving] = React.useState(false);
    const [query, setQuery] = React.useState('');
    const [notice, setNotice] = React.useState('');
    const [reloadKey, setReloadKey] = React.useState(0);
    const [usage, setUsage] = React.useState(null);
    const [usageLoading, setUsageLoading] = React.useState(false);
    const [usageError, setUsageError] = React.useState('');
    const [usageReloadKey, setUsageReloadKey] = React.useState(0);
    const [fetching, setFetching] = React.useState(false);
    const [fetchNotice, setFetchNotice] = React.useState('');
    const [locked, setLocked] = React.useState([]);
    const [lockMeta, setLockMeta] = React.useState(null);
    const [lockSaving, setLockSaving] = React.useState(false);
    const [schedules, setSchedules] = React.useState(null);
    const [schedulePhase, setSchedulePhase] = React.useState('idle');
    const [scheduleError, setScheduleError] = React.useState('');
    const [scheduleNotice, setScheduleNotice] = React.useState('');
    const [scheduleReloadKey, setScheduleReloadKey] = React.useState(0);
    const [scheduleTarget, setScheduleTarget] = React.useState('');
    const [scheduleDraft, setScheduleDraft] = React.useState(null);
    const [scheduleReset, setScheduleReset] = React.useState(false);
    const [scheduleSaving, setScheduleSaving] = React.useState(false);
    const [scheduleSaveError, setScheduleSaveError] = React.useState('');
    const [clockPicker, setClockPicker] = React.useState(null);

    const applyServerState = (state) => {
      const nextModels = Array.isArray(state.models) ? state.models : [];
      setModels(nextModels);
      setEnabled(Array.isArray(state.enabled) ? state.enabled : []);
      setRevision(typeof state.revision === 'number' ? state.revision : null);
      setWritable(state.writable !== false);
      setReasoning(typeof state.reasoning === 'string' ? state.reasoning : 'high');
      setDraft(settingsDraft(nextModels, state.settings));
      setPricing(state.pricing !== null && typeof state.pricing === 'object' ? state.pricing : null);
      const priceIds = state.pricing && Array.isArray(state.pricing.items)
        ? state.pricing.items.map((item) => item.id) : [];
      setPriceModel((current) => priceIds.includes(current) ? current
        : priceIds.includes(DEFAULT_PRICE_MODEL) ? DEFAULT_PRICE_MODEL : (priceIds[0] || DEFAULT_PRICE_MODEL));
      const lockSnapshot = state.locks !== null && typeof state.locks === 'object' ? state.locks : null;
      setLocked(lockIdsFromSnapshot(lockSnapshot));
      setLockMeta(lockMetaFromSnapshot(lockSnapshot));
    };

    React.useEffect(() => {
      aliveRef.current = true;
      if (previousFocusRef.current === null) previousFocusRef.current = takePendingReturnFocus();
      if (dialogRef.current && typeof dialogRef.current.focus === 'function') dialogRef.current.focus();
      return () => {
        aliveRef.current = false;
        const target = previousFocusRef.current;
        if (target && typeof target.focus === 'function' && typeof document !== 'undefined'
          && (typeof document.contains !== 'function' || document.contains(target))) target.focus();
      };
    }, []);

    React.useEffect(() => {
      let alive = true;
      setPhase('loading');
      setNotice('');
      void (async () => {
        try {
          const state = await readModelState();
          if (!alive) return;
          if (!state || state.ok !== true) {
            setNotice(describeFailure(state));
            setPhase('error');
            return;
          }
          applyServerState(state);
          setPhase('ready');
        } catch (error) {
          if (!alive) return;
          setNotice(describeFailure(failureFor(error, 'LOAD_FAILED')));
          setPhase('error');
        }
      })();
      return () => { alive = false; };
    }, [reloadKey]);

    React.useEffect(() => {
      if (phase !== 'ready' || typeof document === 'undefined') return;
      if (document.activeElement === dialogRef.current && searchRef.current && !searchRef.current.disabled) {
        searchRef.current.focus();
      }
    }, [phase]);

    React.useEffect(() => {
      if (phase !== 'ready') return undefined;
      let alive = true;
      setPriceBookPhase('loading');
      setPriceBookError('');
      void (async () => {
        try {
          const book = await readPriceBook();
          if (!alive) return;
          setPriceBook(book);
          setPriceEntries(entriesToDrafts(book.entries));
          setPriceBookPhase('ready');
        } catch (error) {
          if (!alive) return;
          setPriceBookPhase('error');
          setPriceBookError(describePriceBookFailure(failureFor(error, 'PRICE_LOAD_FAILED')));
        }
      })();
      return () => { alive = false; };
    }, [phase, priceBookReloadKey]);

    React.useEffect(() => {
      if (phase !== 'ready' || tab !== 'pricing') return undefined;
      let alive = true;
      setUsageLoading(true);
      setUsageError('');
      void (async () => {
        try {
          const report = await readUsageReport();
          if (!alive) return;
          setUsage(report);
        } catch (error) {
          if (!alive) return;
          setUsageError(error instanceof Error ? error.message : String(error));
        } finally {
          if (alive) setUsageLoading(false);
        }
      })();
      return () => { alive = false; };
    }, [phase, tab, usageReloadKey]);

    React.useEffect(() => {
      if (phase !== 'ready' || tab !== 'pricing') return undefined;
      let alive = true;
      setSchedulePhase('loading');
      setScheduleError('');
      void (async () => {
        try {
          const body = await readPriceSchedules();
          if (!alive) return;
          setSchedules(body);
          setSchedulePhase('ready');
        } catch (error) {
          if (!alive) return;
          setSchedulePhase('error');
          setScheduleError(error instanceof Error ? error.message : String(error));
        }
      })();
      return () => { alive = false; };
    }, [phase, tab, scheduleReloadKey]);

    React.useEffect(() => {
      if (scheduleTarget === '') return;
      const node = scheduleTitleRef.current;
      if (node && typeof node.focus === 'function') node.focus();
    }, [scheduleTarget]);

    React.useEffect(() => {
      if (scheduleTarget !== '' || !scheduleReturnFocusRef.current) return;
      const target = scheduleReturnFocusRef.current;
      scheduleReturnFocusRef.current = null;
      if (target && typeof target.focus === 'function') target.focus();
    }, [scheduleTarget]);

    React.useEffect(() => {
      if (clockPicker === null) return;
      const root = clockRef.current;
      if (root && typeof root.querySelector === 'function') {
        const first = root.querySelector('button');
        if (first && typeof first.focus === 'function') first.focus();
      }
    }, [clockPicker !== null]);

    const allIds = React.useMemo(() => models.map((model) => model.id), [models]);
    const selected = new Set(enabled);
    const enabledModels = models.filter((model) => selected.has(model.id));
    const groups = React.useMemo(
      () => groupModelsByVendor(filterModels(models, query)),
      [models, query],
    );
    const visibleSettings = React.useMemo(
      () => filterModels(enabledModels, query),
      [enabledModels, query],
    );
    const validation = React.useMemo(
      () => validateSettingsDraft(draft, models, enabled),
      [draft, models, enabled],
    );

    const priceItems = pricing && Array.isArray(pricing.items) ? pricing.items : [];
    const priceById = new Map(priceItems.map((item) => [item.id, item]));
    const modelNameById = new Map(models.map((model) => [model.id, model.name]));
    const selectedPrice = priceById.get(priceModel) || priceItems[0] || null;
    const selectedPriceId = selectedPrice ? selectedPrice.id : '';
    const knownPriceModelIds = React.useMemo(() => priceItems.map((item) => item.id), [priceItems]);
    const scheduleItems = schedules !== null && Array.isArray(schedules.items) ? schedules.items : [];
    const scheduleById = new Map(scheduleItems.map((item) => [item.id, item]));
    const baselineScheduleForItem = (id) => {
      const item = priceById.get(id);
      return item !== undefined && Array.isArray(item.schedule) ? item.schedule : [];
    };
    const effectiveScheduleForItem = (id) => {
      const item = scheduleById.get(id);
      if (item !== undefined && Array.isArray(item.effective)) return item.effective;
      return baselineScheduleForItem(id);
    };
    const scheduleValidation = React.useMemo(
      () => validateScheduleDraft(scheduleDraft),
      [scheduleDraft],
    );
    const priceBookValidation = React.useMemo(
      () => validatePriceDrafts(priceEntries, knownPriceModelIds),
      [priceEntries, knownPriceModelIds],
    );
    const usageItems = usage !== null && Array.isArray(usage.items) ? usage.items : [];
    const usageById = new Map(usageItems.map((item) => [item.id, item]));
    const selectedUsage = selectedPriceId !== '' ? (usageById.get(selectedPriceId) || null) : null;
    const usageMonitor = usage !== null && usage.monitor !== null && typeof usage.monitor === 'object'
      ? usage.monitor : null;
    const usageTimeZone = usage !== null && typeof usage.timeZone === 'string' && usage.timeZone !== ''
      ? usage.timeZone : 'Asia/Shanghai';
    const usageChart = buildChartBars(
      selectedUsage !== null && Array.isArray(selectedUsage.observations)
        ? selectedUsage.observations.slice(-48) : [],
    );

    const scheduleOpen = scheduleTarget !== '';
    const busy = saving || priceBookSaving || fetching || lockSaving || scheduleSaving;
    const editing = busy || !writable || phase !== 'ready';
    const editingPriceBook = busy || phase !== 'ready';
    const canSave = phase === 'ready' && writable && !busy
      && enabled.length > 0 && validation.ok;
    const canSavePriceBook = priceBookPhase === 'ready' && !busy && priceBookValidation.ok;
    const targetScheduleItem = scheduleOpen ? scheduleById.get(scheduleTarget) : undefined;
    const targetBaselineSchedule = scheduleOpen ? baselineScheduleForItem(scheduleTarget) : [];
    const targetEffectiveSchedule = scheduleOpen ? effectiveScheduleForItem(scheduleTarget) : [];
    const scheduleDirty = scheduleOpen && (
      scheduleReset
        ? Boolean(targetScheduleItem && targetScheduleItem.custom !== null && targetScheduleItem.custom !== undefined)
        : scheduleValidation.ok && !scheduleEqualsWindows(scheduleValidation.value, targetEffectiveSchedule)
    );
    const canSaveSchedule = scheduleOpen && schedulePhase === 'ready' && scheduleValidation.ok
      && scheduleDirty && !busy && clockPicker === null;
    const requestClose = () => {
      if (!saving && !priceBookSaving && !lockSaving && !scheduleSaving) onClose();
    };
    const reload = () => { setReloadKey((value) => value + 1); };

    const toggle = (id, checked) => {
      if (editing) return;
      setEnabled((current) => toggleModelId(current, id, checked, allIds));
      setNotice('');
      setFetchNotice('');
    };
    const selectAll = () => {
      if (editing) return;
      setEnabled(allIds);
      setNotice('');
      setFetchNotice('');
    };
    const clearAll = () => {
      if (editing) return;
      setEnabled([]);
      setNotice('至少保留一个模型才能保存。');
      setFetchNotice('');
    };

    const setDraftField = (id, field, value) => {
      if (editing) return;
      setDraft((current) => ({
        ...current,
        [id]: { ...(current[id] || {}), [field]: value },
      }));
      setNotice('');
      setFetchNotice('');
    };
    const resetOne = (id) => {
      if (editing || locked.includes(id)) return;
      setDraft((current) => resetSettingsDraft(current, models, [id]));
      setNotice('');
      setFetchNotice('');
    };
    const resetAll = () => {
      if (editing) return;
      const unlockedIds = enabled.filter((id) => !locked.includes(id));
      if (unlockedIds.length === 0) {
        setNotice('');
        setFetchNotice('所有已接入模型均已锁定，未修改设置。');
        return;
      }
      setDraft((current) => resetSettingsDraft(current, models, unlockedIds));
      const skipped = enabled.length - unlockedIds.length;
      setNotice('');
      setFetchNotice(skipped > 0
        ? '已恢复未锁定模型的默认值，跳过 ' + String(skipped) + ' 个已锁定模型。'
        : '');
    };

    const toggleLock = async (id) => {
      if (busy || phase !== 'ready') return;
      const next = toggleLockId(locked, id);
      setLockSaving(true);
      setNotice('');
      try {
        const result = await writeModelLocks(next);
        if (!aliveRef.current) return;
        if (result && result.ok === true) {
          setLocked(lockIdsFromSnapshot(result));
          setLockMeta(lockMetaFromSnapshot(result));
          setFetchNotice('');
        } else {
          setNotice(describeFailure(result));
        }
      } catch (error) {
        if (aliveRef.current) setNotice(describeFailure(failureFor(error, 'LOCK_WRITE_FAILED')));
      } finally {
        if (aliveRef.current) setLockSaving(false);
      }
    };

    const runFetch = async (target) => {
      if (busy || phase !== 'ready') return;
      setFetching(true);
      setNotice('');
      setFetchNotice('');
      try {
        const result = await fetchGatewayCatalog();
        if (!aliveRef.current) return;
        if (!result || result.ok !== true) {
          setNotice(describeFailure(result));
          return;
        }
        const merged = mergeCatalogState(models, enabled, draft, result);
        const latestLocks = result.locks !== undefined
          ? lockIdsFromSnapshot(result.locks) : locked;
        if (result.locks !== undefined) {
          setLocked(latestLocks);
          setLockMeta(lockMetaFromSnapshot(result.locks));
        }
        setModels(merged.models);
        setEnabled(merged.enabled);
        let nextDraft = merged.draft;
        let message;
        if (target === 'settings') {
          const applied = applyFetchedSettings(nextDraft, merged.models, merged.enabled, latestLocks);
          nextDraft = applied.draft;
          const parts = [];
          parts.push(applied.applied > 0
            ? '已用网关标称值更新 ' + String(applied.applied) + ' 个模型'
            : '没有模型被更新');
          if (applied.skippedLocked > 0) parts.push('跳过 ' + String(applied.skippedLocked) + ' 个已锁定模型');
          if (applied.skippedMissing > 0) parts.push('跳过 ' + String(applied.skippedMissing) + ' 个网关未返回或无标称值的模型');
          if (applied.clamped > 0) {
            parts.push(String(applied.clamped) + ' 个模型的最大输出因必须小于上下文/不超过网关硬顶已下调');
          }
          message = parts.join('；') + '。';
          if (merged.addedIds.length > 0) {
            message += ' 同时发现 ' + String(merged.addedIds.length) + ' 个新模型，可在「模型选择」页勾选。';
          }
          message += ' 保存前不会写入 DSH；标称值不等于实际硬顶（部分路由拒绝 max_completion_tokens > 393216；deepseek-v4.1-flash 的 272144 仅为保守默认），请按需调小。';
        } else {
          const gatewayCount = result.summary && Number.isFinite(result.summary.gatewayCount)
            ? result.summary.gatewayCount : merged.models.length;
          const parts = ['已从网关拉取 ' + String(gatewayCount) + ' 个模型'];
          if (merged.addedIds.length > 0) parts.push('新增 ' + String(merged.addedIds.length) + ' 个（默认未勾选）');
          if (merged.missingIds.length > 0) {
            parts.push(String(merged.missingIds.length) + ' 个模型网关当前未返回（已保留）');
          }
          parts.push('当前列表共 ' + String(merged.models.length) + ' 个');
          message = parts.join('，') + '。保存后才写入 DSH；如需按网关标称值设置，请到「模型设置」页点「拉取模型设置」。';
        }
        setDraft(nextDraft);
        setFetchNotice(message);
      } catch (error) {
        if (aliveRef.current) setNotice(describeFailure(failureFor(error, 'FETCH_FAILED')));
      } finally {
        if (aliveRef.current) setFetching(false);
      }
    };

    const updatePriceEntry = (id, patch) => {
      if (editingPriceBook) return;
      setPriceEntries((current) => current.map((entry) => (
        entry.id === id ? { ...entry, ...patch } : entry
      )));
      setPriceBookNotice('');
      setPriceBookError('');
    };
    const addPriceEntry = () => {
      if (editingPriceBook || priceBookPhase !== 'ready') return;
      const model = selectedPriceId !== '' ? selectedPriceId
        : (knownPriceModelIds[0] || DEFAULT_PRICE_MODEL);
      setPriceEntries((current) => [...current, createPriceDraft(model)]);
      setPriceBookNotice('已新增一行，请填写时段与单价后保存。');
      setPriceBookError('');
    };
    const removePriceEntry = (id) => {
      if (editingPriceBook) return;
      setPriceEntries((current) => current.filter((entry) => entry.id !== id));
      setPriceBookNotice('');
      setPriceBookError('');
    };
    const submitPriceBook = async (nextEntries, successMessage) => {
      if (busy) return false;
      const parsed = validatePriceDrafts(nextEntries, knownPriceModelIds);
      if (!parsed.ok) {
        setPriceBookNotice('');
        setPriceBookError('价格表中有无效记录，请先修正后再保存。');
        return false;
      }
      setPriceBookSaving(true);
      setPriceBookError('');
      setPriceBookNotice('');
      try {
        const result = await writePriceBook(parsed.values);
        if (!aliveRef.current) return false;
        if (result && result.ok === true) {
          setPriceBook(result);
          setPriceEntries(entriesToDrafts(Array.isArray(result.entries) ? result.entries : []));
          setPriceBookPhase('ready');
          setPriceBookNotice(successMessage);
          return true;
        }
        if (result && Array.isArray(result.entries)) {
          setPriceBook(result);
          setPriceEntries(entriesToDrafts(result.entries));
        }
        setPriceBookError(describePriceBookFailure(result));
        return false;
      } catch (error) {
        if (aliveRef.current) setPriceBookError(describePriceBookFailure(failureFor(error, 'PRICE_SAVE_FAILED')));
        return false;
      } finally {
        if (aliveRef.current) setPriceBookSaving(false);
      }
    };
    const savePriceBook = () => {
      if (!canSavePriceBook) return;
      void submitPriceBook(priceEntries, '价格表已保存。');
    };
    const recordBucket = (bucket) => {
      if (busy || priceBookPhase !== 'ready') return;
      const next = recordBucketPrice(priceEntries, selectedPriceId, bucket, {
        window: selectedPriceId !== '' ? scheduleLabel(effectiveScheduleForItem(selectedPriceId)) : '',
      });
      if (!next.ok) {
        setPriceBookError('该时段还没有可记录的唯一价格。');
        return;
      }
      const message = next.action === 'updated'
        ? '已更新「' + next.slot + '」的记录。'
        : '已记录「' + next.slot + '」的价格。';
      void submitPriceBook(next.entries, message);
    };

    const applyScheduleDraft = (updater) => {
      if (scheduleSaving) return;
      setScheduleDraft((current) => {
        const base = current !== null && typeof current === 'object'
          ? current : { factor: '2', days: [] };
        return typeof updater === 'function' ? updater(base) : updater;
      });
      setScheduleReset(false);
      setScheduleSaveError('');
    };

    const openScheduleEditor = (modelId, event) => {
      if (busy || schedulePhase !== 'ready' || modelId === '') return;
      if (event && event.currentTarget) scheduleReturnFocusRef.current = event.currentTarget;
      const item = scheduleById.get(modelId);
      const pricingItem = priceById.get(modelId);
      const effective = item !== undefined && Array.isArray(item.effective)
        ? item.effective
        : (pricingItem !== undefined && Array.isArray(pricingItem.schedule) ? pricingItem.schedule : []);
      const custom = item !== undefined && item.custom !== null && typeof item.custom === 'object'
        ? item.custom : null;
      setClockPicker(null);
      setScheduleTarget(modelId);
      setScheduleDraft(draftFromSchedule(effective, custom));
      setScheduleReset(false);
      setScheduleSaveError('');
      setScheduleNotice('');
    };

    const closeScheduleEditor = () => {
      if (scheduleSaving) return;
      setClockPicker(null);
      setScheduleTarget('');
      setScheduleDraft(null);
      setScheduleReset(false);
      setScheduleSaveError('');
    };

    const closeClockPicker = (restoreFocus) => {
      const target = clockReturnFocusRef.current;
      clockReturnFocusRef.current = null;
      setClockPicker(null);
      if (restoreFocus !== false && target && typeof target.focus === 'function') target.focus();
    };

    const openClockPicker = (day, rangeId, field, event) => {
      if (scheduleSaving) return;
      const dayEntry = scheduleDraft !== null && Array.isArray(scheduleDraft.days)
        ? scheduleDraft.days.find((entry) => entry.day === day) : undefined;
      const range = dayEntry !== undefined ? dayEntry.ranges.find((entry) => entry.id === rangeId) : undefined;
      if (range === undefined) return;
      if (event && event.currentTarget) clockReturnFocusRef.current = event.currentTarget;
      setClockPicker({
        day,
        rangeId,
        field,
        ...clockPickerFromValue(range[field], field),
      });
      setScheduleSaveError('');
    };

    const updateClock = (updater) => {
      setClockPicker((current) => {
        if (current === null) return current;
        return typeof updater === 'function' ? updater(current) : { ...current, ...updater };
      });
      setScheduleSaveError('');
    };

    const setClockAmpm = (ampm) => {
      updateClock((current) => ({
        ...current,
        ampm,
        hour24: hour24From(ampm, current.hour12),
        endOfDay: false,
      }));
    };

    const setClockHour12 = (hour12) => {
      updateClock((current) => ({
        ...current,
        hour12,
        hour24: hour24From(current.ampm, hour12),
        endOfDay: false,
      }));
    };

    const setClockHour24 = (raw) => {
      if (String(raw).trim() === '') return;
      const parts = splitHour24(clampInteger(raw, 0, 23));
      updateClock((current) => ({ ...current, ...parts, endOfDay: false }));
    };

    const setClockMinute = (raw) => {
      if (String(raw).trim() === '') return;
      const minute = clampInteger(raw, 0, 59);
      updateClock((current) => (
        current.endOfDay === true
          ? { ...current, ...splitHour24(23), minute, endOfDay: false }
          : { ...current, minute, endOfDay: false }
      ));
    };

    const setClockStage = (stage) => {
      updateClock((current) => ({ ...current, stage: stage === 'minute' ? 'minute' : 'hour' }));
    };

    const setClockEndOfDay = () => {
      updateClock((current) => ({ ...current, endOfDay: true }));
    };

    const confirmClock = () => {
      const picker = clockPicker;
      if (picker === null) return;
      const value = clockPreview(picker);
      applyScheduleDraft((current) => updateScheduleRange(current, picker.day, picker.rangeId, {
        [picker.field]: value,
      }));
      closeClockPicker();
    };

    const toggleScheduleWeekday = (day, selected) => {
      if (scheduleSaving) return;
      if (!selected && clockPicker !== null && clockPicker.day === day) {
        closeClockPicker(false);
      }
      applyScheduleDraft((current) => toggleScheduleDay(current, day, selected));
    };

    const addRangeForDay = (day) => {
      applyScheduleDraft((current) => addScheduleRange(current, day));
    };

    const removeRangeForDay = (day, id) => {
      if (scheduleSaving) return;
      if (clockPicker !== null && clockPicker.rangeId === id) closeClockPicker(false);
      applyScheduleDraft((current) => removeScheduleRange(current, day, id));
    };

    const copyDayForSchedule = (day) => {
      applyScheduleDraft((current) => copyScheduleDay(current, day));
    };

    const resetScheduleDraft = () => {
      if (scheduleSaving) return;
      setClockPicker(null);
      setScheduleDraft(draftFromSchedule(targetBaselineSchedule, null));
      setScheduleReset(true);
      setScheduleSaveError('');
    };

    const saveSchedule = async () => {
      if (scheduleTarget === '' || scheduleSaving || saving || priceBookSaving || fetching || lockSaving) return;
      if (clockPicker !== null) {
        setScheduleSaveError('请先完成钟表时间选择，或点取消关闭选择器。');
        return;
      }
      const checked = validateScheduleDraft(scheduleDraft);
      if (!checked.ok) {
        setScheduleSaveError('请先修正时段规则中的错误。');
        return;
      }
      const useDefault = scheduleReset
        || scheduleMatchesBaseline(checked.value, baselineScheduleForItem(scheduleTarget));
      setScheduleSaving(true);
      setScheduleSaveError('');
      try {
        const result = await writePriceSchedule(scheduleTarget, useDefault ? null : checked.value);
        if (!aliveRef.current) return;
        if (!result || result.ok !== true) {
          setScheduleSaveError(describeScheduleFailure(result));
          return;
        }
        setSchedules(result);
        setSchedulePhase('ready');
        setClockPicker(null);
        const savedName = modelNameById.get(scheduleTarget) || scheduleTarget;
        setScheduleNotice('已保存「' + savedName + '」的高峰时段'
          + (useDefault ? '（恢复默认规则）' : '')
          + '；后续请求按新规则推断，旧规则下的观测不再参与。');
        setScheduleTarget('');
        setScheduleDraft(null);
        setScheduleReset(false);
        setUsageReloadKey((value) => value + 1);
      } catch (error) {
        if (aliveRef.current) setScheduleSaveError(describeScheduleFailure(error));
      } finally {
        if (aliveRef.current) setScheduleSaving(false);
      }
    };

    const save = async () => {
      if (!canSave) return;
      setSaving(true);
      setNotice('');
      try {
        const result = await writeModelConfig({
          enabled,
          reasoning,
          settings: validation.values,
        }, revision);
        if (!aliveRef.current) return;
        if (result && result.ok === true) {
          notifyModelsChanged();
          onClose();
          return;
        }
        if (result && result.error === 'STALE') {
          applyServerState(result);
          setPhase('ready');
        }
        setNotice(describeFailure(result));
      } catch (error) {
        if (aliveRef.current) setNotice(describeFailure(failureFor(error, 'SAVE_FAILED')));
      } finally {
        if (aliveRef.current) setSaving(false);
      }
    };

    const activateTab = (nextId) => {
      if (saving || priceBookSaving || scheduleSaving || scheduleOpen) return;
      setTab(nextId);
    };
    const onTabKeyDown = (event, currentId) => {
      if (saving || priceBookSaving || scheduleSaving || scheduleOpen) return;
      const index = DIALOG_TABS.findIndex((entry) => entry.id === currentId);
      let nextIndex = -1;
      if (event.key === 'ArrowRight') nextIndex = (index + 1) % DIALOG_TABS.length;
      else if (event.key === 'ArrowLeft') nextIndex = (index - 1 + DIALOG_TABS.length) % DIALOG_TABS.length;
      else if (event.key === 'Home') nextIndex = 0;
      else if (event.key === 'End') nextIndex = DIALOG_TABS.length - 1;
      if (nextIndex < 0) return;
      event.preventDefault();
      event.stopPropagation();
      const nextId = DIALOG_TABS[nextIndex].id;
      setTab(nextId);
      const target = tabRefs.current[nextId];
      if (target && typeof target.focus === 'function') target.focus();
    };

    const onKeyDown = (event) => {
      if (event.key === 'Escape') {
        if (event.nativeEvent && event.nativeEvent.isComposing) return;
        event.preventDefault();
        event.stopPropagation();
        if (clockPicker !== null) {
          closeClockPicker();
          return;
        }
        if (scheduleOpen) {
          closeScheduleEditor();
          return;
        }
        if (!saving && !priceBookSaving && !lockSaving && !scheduleSaving) onClose();
        return;
      }
      if (event.key !== 'Tab') return;
      const dialog = dialogRef.current;
      if (!dialog) return;
      const focusable = Array.from(dialog.querySelectorAll(
        'button:not([disabled]),input:not([disabled]),select:not([disabled]),textarea:not([disabled]),a[href],[tabindex]:not([tabindex="-1"])',
      )).filter((node) => node !== dialog);
      if (focusable.length === 0) return;
      const first = focusable[0];
      const last = focusable[focusable.length - 1];
      const active = document.activeElement;
      if (active === dialog) {
        event.preventDefault();
        (event.shiftKey ? last : first).focus();
      } else if (event.shiftKey && (active === first || !dialog.contains(active))) {
        event.preventDefault();
        last.focus();
      } else if (!event.shiftKey && active === last) {
        event.preventDefault();
        first.focus();
      }
    };

    const retry = h('button', {
      key: 'retry', type: 'button', className: 'nuaa-models-btn nuaa-models-btn-outline', onClick: reload,
    }, '重试');

    let panelChildren = [];
    if (phase === 'loading') {
      panelChildren = [h('div', { key: 'loading', className: 'nuaa-models-status', role: 'status' }, '正在读取模型配置…')];
    } else if (phase === 'error') {
      panelChildren = [h('div', { key: 'load-error', className: 'nuaa-models-status', role: 'status' }, [
        h('span', { key: 'text' }, notice + ' '),
        retry,
      ])];
    } else if (tab === 'models') {
      panelChildren = renderModelsTab({
        h, models, groups, selected, searchRef, query, saving, editing, busy, phase, fetching,
        runFetch, toggle, notice, fetchNotice,
      });
    } else if (tab === 'pricing') {
      panelChildren = renderPricingTab({
        h, pricing, priceItems, selectedPrice, selectedPriceId, modelNameById, scheduleById,
        selectedUsage, usageMonitor, usageTimeZone, usageChart, usageError, usageLoading,
        setUsageReloadKey, setPriceModel, schedulePhase, scheduleError, scheduleNotice, setScheduleReloadKey,
        busy, phase, openScheduleEditor, effectiveScheduleForItem,
        priceBook, priceEntries, priceBookPhase, priceBookError, priceBookNotice, priceBookSaving,
        priceBookValidation, setPriceBookReloadKey, updatePriceEntry, addPriceEntry, removePriceEntry,
        recordBucket, savePriceBook, canSavePriceBook, editingPriceBook, knownPriceModelIds,
      });
    } else {
      panelChildren = renderSettingsTab({
        h, locked, lockMeta, editing, reasoning, setReasoning, setNotice, setFetchNotice,
        searchRef, query, setQuery, saving, busy, phase, fetching, runFetch,
        visibleSettings, enabled, draft, validation, setDraftField, toggleLock, resetOne, notice, fetchNotice,
      });
    }

    if (scheduleOpen) {
      panelChildren = renderScheduleEditor({
        h, modelNameById, scheduleTarget, scheduleDraft, targetScheduleItem, targetBaselineSchedule,
        targetEffectiveSchedule, scheduleReset, scheduleValidation, scheduleSaving, closeScheduleEditor,
        scheduleTitleRef, applyScheduleDraft, toggleScheduleWeekday, copyDayForSchedule, clockPicker,
        openClockPicker, removeRangeForDay, addRangeForDay, scheduleSaveError, clockRef,
        setClockAmpm, setClockHour12, setClockHour24, setClockMinute, setClockStage, setClockEndOfDay,
        confirmClock, closeClockPicker,
      });
    }


    const counts = '已接入 ' + String(enabled.length) + '/' + String(models.length);
    let footerLeft;
    if (tab === 'models') {
      footerLeft = [
        h('button', {
          key: 'all', type: 'button', className: 'nuaa-models-btn',
          disabled: editing || models.length === 0 || enabled.length === models.length,
          onClick: selectAll,
        }, '全选'),
        h('button', {
          key: 'none', type: 'button', className: 'nuaa-models-btn',
          disabled: editing || enabled.length === 0,
          onClick: clearAll,
        }, '清空'),
        h('span', { key: 'count', className: 'nuaa-models-count', 'aria-live': 'polite' }, counts),
      ];
    } else if (tab === 'settings') {
      footerLeft = [
        h('button', {
          key: 'reset-all', type: 'button', className: 'nuaa-models-btn',
          disabled: editing || enabled.length === 0,
          onClick: resetAll,
        }, '恢复全部默认'),
        h('span', { key: 'count', className: 'nuaa-models-count', 'aria-live': 'polite' }, counts),
      ];
    } else {
      footerLeft = [
        h('span', { key: 'pricing-note', className: 'nuaa-models-count' }, '价格表为本机记录 · 实际以 /v1/me 为准'),
      ];
    }

    const sharedWarnings = [];
    if (phase === 'ready' && !writable) {
      sharedWarnings.push(h('p', { key: 'readonly', className: 'nuaa-models-message' }, '当前 DSH 设置为只读，无法保存模型配置。'));
    }
    if (phase === 'ready' && !validation.ok) {
      sharedWarnings.push(h('p', { key: 'invalid-settings', className: 'nuaa-models-message', role: 'status' },
        '「模型设置」中有无效输入，请先修正再保存。'));
    }

    const tabButtons = DIALOG_TABS.map((entry) => h('button', {
      key: 'tab:' + entry.id,
      id: 'nuaa-models-tab-' + entry.id,
      type: 'button',
      role: 'tab',
      className: 'nuaa-models-tab' + (tab === entry.id ? ' nuaa-models-tab-active' : ''),
      'aria-selected': tab === entry.id ? 'true' : 'false',
      'aria-controls': 'nuaa-models-panel-' + entry.id,
      tabIndex: tab === entry.id ? 0 : -1,
      disabled: saving || priceBookSaving || scheduleSaving,
      ref: (node) => { if (node) tabRefs.current[entry.id] = node; else delete tabRefs.current[entry.id]; },
      onClick: () => activateTab(entry.id),
      onKeyDown: (event) => onTabKeyDown(event, entry.id),
    }, entry.label));

    const topClose = () => {
      if (scheduleOpen) closeScheduleEditor();
      else requestClose();
    };
    const topCloseLabel = scheduleOpen ? '返回模型计价（放弃未保存的时段修改）' : '关闭';
    let footerNode;
    if (scheduleOpen) {
      footerNode = renderScheduleFooter({
        h,
        targetCustomized: targetScheduleItem !== undefined
          && targetScheduleItem.custom !== null && targetScheduleItem.custom !== undefined,
        scheduleSaving, scheduleReset, resetScheduleDraft, closeScheduleEditor,
        canSaveSchedule, scheduleDirty, scheduleValidation, saveSchedule,
      });
    } else {
      footerNode = h('div', { key: 'footer', className: 'nuaa-models-footer' }, [
        h('div', { key: 'left', className: 'nuaa-models-footer-left' }, footerLeft),
        h('div', { key: 'actions', className: 'nuaa-models-footer-actions' }, [
          h('button', {
            key: 'cancel', type: 'button', className: 'nuaa-models-btn nuaa-models-btn-outline',
            disabled: saving, onClick: requestClose,
          }, '取消'),
          h('button', {
            key: 'save', type: 'button', className: 'nuaa-models-btn nuaa-models-btn-primary',
            disabled: !canSave, 'aria-busy': saving, onClick: () => { void save(); },
          }, saving ? '保存中…' : '保存'),
        ]),
      ]);
    }

    return h('div', { className: 'nuaa-models-modal-root', role: 'presentation', onKeyDown }, [
      h('style', { key: 'style' }, modalCss),
      h('div', { key: 'mask', className: 'nuaa-models-mask', 'aria-hidden': 'true', onClick: topClose }),
      h('section', {
        key: 'dialog',
        ref: dialogRef,
        className: 'nuaa-models-dialog',
        role: 'dialog',
        'aria-modal': 'true',
        'aria-labelledby': 'nuaa-models-title',
        tabIndex: -1,
      }, [
        h('div', { key: 'header', className: 'nuaa-models-header' }, [
          h('h2', { key: 'title', id: 'nuaa-models-title', className: 'nuaa-models-title' }, 'NUAA 模型'),
          h('button', {
            key: 'close',
            type: 'button',
            className: 'nuaa-models-close',
            'aria-label': scheduleOpen ? '返回模型计价' : '关闭',
            title: topCloseLabel,
            disabled: saving || scheduleSaving,
            onClick: topClose,
          }, '×'),
        ]),
        scheduleOpen
          ? null
          : h('div', { key: 'tabs', className: 'nuaa-models-tabs', role: 'tablist', 'aria-label': 'NUAA 模型功能' }, tabButtons),
        scheduleOpen
          ? h('div', {
            key: 'panel',
            id: 'nuaa-schedule-panel',
            className: 'nuaa-models-panel',
            role: 'region',
            'aria-labelledby': 'nuaa-schedule-title',
          }, panelChildren)
          : h('div', {
            key: 'panel',
            id: 'nuaa-models-panel-' + tab,
            className: 'nuaa-models-panel',
            role: 'tabpanel',
            'aria-labelledby': 'nuaa-models-tab-' + tab,
          }, panelChildren),
        ...(scheduleOpen ? [] : sharedWarnings),
        footerNode,
      ]),
    ]);
  }

  function ModelPickerMount() {
    const [open, setOpen] = React.useState(false);
    React.useEffect(() => {
      const onOpen = () => setOpen(true);
      window.addEventListener(OPEN_MODELS_EVENT, onOpen);
      return () => { window.removeEventListener(OPEN_MODELS_EVENT, onOpen); };
    }, []);
    if (!open) return null;
    return h(ModelDialog, { key: 'dialog', onClose: () => { setOpen(false); } });
  }

  return { ModelPickerMount, ModelDialog };
}

module.exports = { createModelPicker, describeFailure, DIALOG_TABS };
