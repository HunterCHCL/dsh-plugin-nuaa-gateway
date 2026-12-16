'use strict';
/** Three-tab NUAA model dialog opened by right-clicking the campus chip. */
const { OPEN_MODELS_EVENT } = require('./constants.cjs');
const { modalCss } = require('./model-styles.cjs');
const {
  readModelState, writeModelConfig, groupModelsByVendor, filterModels, toggleModelId,
  takePendingReturnFocus, notifyModelsChanged,
} = require('./model-settings.cjs');
const { DEFAULT_PRICE_MODEL, priceDigit, scheduleLabel } = require('./model-pricing.cjs');
const {
  PRICE_BOOK_PRICE_FIELDS, createPriceDraft, entriesToDrafts, validatePriceDrafts,
  recordBucketPrice, bucketHasRecordablePrice, readPriceBook, writePriceBook,
  describePriceBookFailure,
} = require('./model-price-book.cjs');
const {
  REASONING_LEVELS, REASONING_LABELS, settingsDraft, resetSettingsDraft, validateSettingsDraft,
} = require('./model-preferences.cjs');
const {
  USAGE_COMPONENT_FIELDS, USAGE_COMPONENT_HEADERS, USAGE_BASE_PRICE_FIELDS,
  formatUnitPrice, formatTokenCount, formatMoney, formatMoment, factorText,
  inferenceStatusLabel, buildChartBars, readUsageReport,
} = require('./model-usage.cjs');

const DIALOG_TABS = Object.freeze([
  { id: 'models', label: '模型选择' },
  { id: 'pricing', label: '模型计价' },
  { id: 'settings', label: '模型设置' },
]);

/** Turn a Host error object into the short sentence shown in the dialog. */
function describeFailure(result) {
  const value = result !== null && result !== undefined && typeof result === 'object' ? result : {};
  const error = value.error;
  switch (error) {
    case 'SETTINGS_UNAVAILABLE': return '当前环境没有 DSH 设置服务，无法读取或保存模型配置。';
    case 'PROVIDER_NOT_FOUND': return '没有在 DSH 设置中找到 NUAA provider 配置。';
    case 'SETTINGS_READ_FAILED': return '读取 DSH 设置失败。';
    case 'SETTINGS_UNSUPPORTED': return '当前 DSH 设置服务不支持保存模型配置。';
    case 'STALE': return '模型配置已被另一个页面更新，已载入最新状态，请确认后重试。';
    case 'EMPTY_SELECTION': return '至少保留一个模型。';
    case 'UNKNOWN_MODEL': return '选择中包含未知的 NUAA 模型。';
    case 'INVALID_SELECTION': return '模型选择格式无效。';
    case 'INVALID_REVISION': return '模型配置版本无效，请重新载入。';
    case 'INVALID_REASONING': return '默认思考档位无效。';
    case 'INVALID_SETTINGS': return '模型设置格式无效。';
    case 'MODEL_NOT_ENABLED': return '只能修改已接入模型的设置。';
    case 'INVALID_CONTEXT_WINDOW': return '上下文长度必须是正整数。';
    case 'INVALID_MAX_TOKENS': return '最大输出长度必须是正整数。';
    case 'CONTEXT_WINDOW_TOO_LARGE': return '上下文长度超过该模型目录标称上限'
      + (Number.isFinite(value.limit) ? '（' + String(value.limit) + '）' : '') + '。';
    case 'MAX_TOKENS_TOO_LARGE': return '最大输出长度超过该模型目录标称上限'
      + (Number.isFinite(value.limit) ? '（' + String(value.limit) + '）' : '') + '。';
    case 'MAX_TOKENS_EXCEEDS_CONTEXT': return '最大输出长度必须小于上下文长度。';
    case 'SAVE_FAILED': return '保存失败：' + (typeof value.message === 'string' && value.message ? value.message : 'DSH 设置写入被拒绝');
    case 'LOAD_FAILED': return '读取模型状态失败：' + (typeof value.message === 'string' && value.message ? value.message : '请求未成功');
    case 'BAD_RESPONSE': return 'Host 返回了无法解析的响应。';
    default: break;
  }
  if (typeof value.message === 'string' && value.message !== '') return value.message;
  if (typeof error === 'string' && error !== '') return error;
  return '操作失败，请稍后重试。';
}

function failureFor(error, code) {
  if (error !== null && error !== undefined && error.body !== undefined && error.body !== null) return error.body;
  return {
    error: code,
    message: error instanceof Error ? error.message : String(error === undefined ? '未知错误' : error),
  };
}

function quotaErrorLabel(code) {
  switch (code) {
    case 'NO_KEY': return '未配置网关 Key';
    case 'BAD_BASE_URL': return 'baseURL 无效';
    case 'NO_QUOTA_SOURCE': return '没有额度读取器';
    case 'BAD_ACCOUNT': return '/v1/me 响应格式无效';
    case 'TIMEOUT': return '请求超时';
    case '': return '';
    default: return String(code);
  }
}

function createModelPicker(React, h) {
  function checkIcon() {
    return h('svg', {
      className: 'nuaa-models-checkmark',
      viewBox: '0 0 12 12',
      'aria-hidden': 'true',
      focusable: 'false',
    }, h('path', {
      d: 'M2.1 6.2 4.8 8.8 9.9 3.2',
      fill: 'none', stroke: 'currentColor', strokeWidth: '1.8', strokeLinecap: 'round', strokeLinejoin: 'round',
    }));
  }

  /** Build the overlay mount for the NUAA model dialog. */
  function ModelDialog({ onClose }) {
    const dialogRef = React.useRef(null);
    const searchRef = React.useRef(null);
    const previousFocusRef = React.useRef(null);
    const aliveRef = React.useRef(true);
    const tabRefs = React.useRef({});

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

    const editing = saving || !writable || phase !== 'ready';
    const editingPriceBook = saving || priceBookSaving || phase !== 'ready';
    const canSave = phase === 'ready' && writable && !saving && !priceBookSaving
      && enabled.length > 0 && validation.ok;
    const canSavePriceBook = priceBookPhase === 'ready' && !saving && !priceBookSaving && priceBookValidation.ok;
    const requestClose = () => { if (!saving && !priceBookSaving) onClose(); };
    const reload = () => { setReloadKey((value) => value + 1); };

    const toggle = (id, checked) => {
      if (editing) return;
      setEnabled((current) => toggleModelId(current, id, checked, allIds));
      setNotice('');
    };
    const selectAll = () => {
      if (editing) return;
      setEnabled(allIds);
      setNotice('');
    };
    const clearAll = () => {
      if (editing) return;
      setEnabled([]);
      setNotice('至少保留一个模型才能保存。');
    };

    const setDraftField = (id, field, value) => {
      if (editing) return;
      setDraft((current) => ({
        ...current,
        [id]: { ...(current[id] || {}), [field]: value },
      }));
      setNotice('');
    };
    const resetOne = (id) => {
      if (editing) return;
      setDraft((current) => resetSettingsDraft(current, models, [id]));
      setNotice('');
    };
    const resetAll = () => {
      if (editing) return;
      setDraft((current) => resetSettingsDraft(current, models, enabled));
      setNotice('');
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
      if (saving || priceBookSaving) return false;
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
      if (saving || priceBookSaving || priceBookPhase !== 'ready') return;
      const next = recordBucketPrice(priceEntries, selectedPriceId, bucket, {
        window: selectedPrice !== null ? scheduleLabel(selectedPrice.schedule) : '',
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
      if (saving || priceBookSaving) return;
      setTab(nextId);
    };
    const onTabKeyDown = (event, currentId) => {
      if (saving || priceBookSaving) return;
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
        if (!saving && !priceBookSaving) onClose();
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
      const listChildren = [h('p', { key: 'description', className: 'nuaa-models-description' },
        '选择要在 DSH 模型选单中显示的 NUAA 网关模型。默认全部接入；取消的模型不会出现在模型选单里。')];
      listChildren.push(h('div', { key: 'toolbar', className: 'nuaa-models-toolbar' }, [
        h('input', {
          key: 'search',
          ref: searchRef,
          type: 'text',
          className: 'nuaa-models-search',
          placeholder: '筛选模型或 ID…',
          'aria-label': '筛选 NUAA 模型',
          value: query,
          disabled: saving,
          onChange: (event) => { setQuery(event.target.value); },
        }),
      ]));
      const rows = [];
      if (groups.length === 0) {
        rows.push(h('div', { key: 'empty', className: 'nuaa-models-empty', role: 'status' },
          models.length === 0 ? '当前没有可管理的模型。' : '没有匹配的模型。'));
      } else {
        for (const group of groups) {
          rows.push(h('div', { key: 'group:' + group.vendor, className: 'nuaa-models-group' }, [
            h('div', { key: 'title', className: 'nuaa-models-group-title' }, group.label),
            ...group.models.map((model) => {
              const hint = model.id + ' · 上下文 ' + String(model.contextWindow)
                + ' · 输出上限 ' + String(model.maxTokens)
                + (Array.isArray(model.input) && model.input.includes('image') ? ' · 支持图片' : '');
              const checked = selected.has(model.id);
              return h('label', {
                key: 'model:' + model.id,
                className: 'nuaa-models-row',
                title: hint,
              }, [
                h('span', { key: 'box', className: 'nuaa-models-checkbox' }, [
                  h('input', {
                    key: 'input',
                    type: 'checkbox',
                    checked,
                    disabled: editing,
                    'aria-label': model.name + ' (' + model.id + ')',
                    onChange: (event) => toggle(model.id, event.target.checked),
                  }),
                  checkIcon(),
                ]),
                h('span', { key: 'copy', className: 'nuaa-models-copy' }, [
                  h('span', { key: 'name', className: 'nuaa-models-name' }, model.name),
                  h('span', { key: 'id', className: 'nuaa-models-id' }, model.id),
                ]),
              ]);
            }),
          ]));
        }
      }
      listChildren.push(h('div', { key: 'list', className: 'nuaa-models-list' }, rows));
      if (notice !== '') {
        listChildren.push(h('p', { key: 'notice', className: 'nuaa-models-message', role: 'status' }, notice));
      }
      listChildren.push(h('p', { key: 'note', className: 'nuaa-models-note' },
        '提示：模型选单的「推理等级」可选 Off、Minimal、Low、Medium、High、Xhigh、Max；未显式选择时使用「模型设置」中的全局默认档位。正在使用已取消模型的会话需要切换到其它模型。'));
      panelChildren = listChildren;
    } else if (tab === 'pricing') {
      const snapshot = pricing || {};
      const unitMillions = Math.max(1, Number(snapshot.unitTokens || 1000000) / 1000000);
      const baseMeta = [snapshot.capturedAt ? ('快照日期 ' + snapshot.capturedAt) : '',
        (snapshot.currency || 'CNY') + ' / 每 ' + String(unitMillions) + 'M tokens',
        '只读参考，不含动态折扣与高峰倍率；最终以 /v1/me 实扣为准'].filter((text) => text !== '').join(' · ');
      const usageSections = [];

      usageSections.push(h('div', { key: 'usage-head', className: 'nuaa-usage-head' }, [
        h('div', { key: 'copy', className: 'nuaa-usage-head-copy' }, [
          h('h3', { key: 'title', className: 'nuaa-usage-title' }, '本地监测推断'),
          h('p', { key: 'hint', className: 'nuaa-usage-hint' },
            '把每次 NUAA 请求的 token 用量与 /v1/me 的 budget_spent 增量配对，按模型和本地时段反推各 token 类型的真实单价；比例不够分散时无法唯一确定。'),
        ]),
        h('div', { key: 'controls', className: 'nuaa-usage-controls' }, [
          h('label', { key: 'model', className: 'nuaa-usage-model-label' }, [
            h('span', { key: 'label' }, '查看模型'),
            h('select', {
              key: 'select',
              className: 'nuaa-models-select nuaa-usage-model-select',
              value: selectedPriceId,
              disabled: priceItems.length === 0,
              'aria-label': '查看模型（监测与试算）',
              onChange: (event) => setPriceModel(event.target.value),
            }, priceItems.map((item) => h('option', { key: item.id, value: item.id },
              (modelNameById.get(item.id) || item.id) + ' · ' + item.id))),
          ]),
          h('button', {
            key: 'refresh',
            type: 'button',
            className: 'nuaa-models-btn nuaa-models-btn-outline',
            disabled: usageLoading,
            onClick: () => setUsageReloadKey((value) => value + 1),
          }, usageLoading ? '读取中…' : '刷新用量'),
        ]),
      ]));

      if (usageError !== '') {
        usageSections.push(h('p', { key: 'usage-error', className: 'nuaa-models-message', role: 'status' },
          '读取本地用量失败：' + usageError));
      }

      if (usageMonitor !== null) {
        const monitorParts = [];
        monitorParts.push(usageMonitor.persistent ? '本地文件持久化' : '仅本次 DSH 运行内保存');
        if (usageMonitor.baseline !== null && usageMonitor.baseline !== undefined
          && typeof usageMonitor.baseline.spent === 'number') {
          monitorParts.push('额度基线 ' + formatMoney(usageMonitor.baseline.spent));
        } else {
          monitorParts.push('尚未读取额度基线');
        }
        if (typeof usageMonitor.sampleCount === 'number' && usageMonitor.sampleCount > 0) {
          monitorParts.push('已记录 ' + String(usageMonitor.sampleCount) + ' 条观测');
        }
        if (usageMonitor.pending !== null && usageMonitor.pending !== undefined
          && usageMonitor.pending.requests > 0) {
          monitorParts.push('待确认额度 ' + String(usageMonitor.pending.requests) + ' 次请求');
        }
        if (typeof usageMonitor.lastQuotaError === 'string' && usageMonitor.lastQuotaError !== '') {
          monitorParts.push('额度读取：' + quotaErrorLabel(usageMonitor.lastQuotaError));
        }
        if (typeof usageMonitor.lastStoreError === 'string' && usageMonitor.lastStoreError !== '') {
          monitorParts.push('存储错误：' + usageMonitor.lastStoreError);
        }
        if (typeof usageMonitor.unattributedCost === 'number' && usageMonitor.unattributedCost > 0) {
          monitorParts.push('未归属消费 ' + formatMoney(usageMonitor.unattributedCost));
        }
        const dropped = usageMonitor.dropped !== null && typeof usageMonitor.dropped === 'object'
          ? usageMonitor.dropped : {};
        const skipped = ['mixedModels', 'unpriced', 'resets', 'beforeBaseline']
          .reduce((sum, key) => sum + (Number.isFinite(dropped[key]) ? dropped[key] : 0), 0);
        if (skipped > 0) {
          monitorParts.push('已跳过 ' + String(skipped) + ' 个无法归属的批次（混合模型 '
            + String(dropped.mixedModels || 0) + '、无增量 ' + String(dropped.unpriced || 0)
            + '、周期重置 ' + String(dropped.resets || 0) + '、缺基线 '
            + String(dropped.beforeBaseline || 0) + '）');
        }
        usageSections.push(h('p', { key: 'usage-monitor', className: 'nuaa-usage-monitor' },
          monitorParts.join(' · ')));
      }

      if (selectedUsage === null) {
        usageSections.push(h('p', { key: 'usage-empty', className: 'nuaa-usage-empty' },
          '这个模型还没有本地观测。发起 NUAA 请求后会自动记录 token 与额度增量；样本需要覆盖不同的缓存命中比例才能反推出各项单价。'));
      } else {
        const totals = selectedUsage.totals !== null && typeof selectedUsage.totals === 'object'
          ? selectedUsage.totals : {};
        const totalTokens = Number.isFinite(totals.tokens) ? totals.tokens : 0;
        const totalCost = Number.isFinite(totals.cost) ? totals.cost : 0;
        const averagePrice = totalTokens > 0 ? totalCost / totalTokens * 1000000 : null;
        usageSections.push(h('div', { key: 'usage-summary', className: 'nuaa-usage-summary' }, [
          h('span', { key: 'requests' }, '已采用 ' + String(selectedUsage.requests || 0) + ' 次请求 · '
            + formatTokenCount(totalTokens) + ' tokens'),
          h('span', { key: 'cost' }, '额度增量 ' + formatMoney(totalCost)),
          h('span', { key: 'average' }, '平均有效价 ' + formatUnitPrice(averagePrice) + ' / 1M tokens'),
        ]));
        if (usageChart.bars.length === 0) {
          usageSections.push(h('p', { key: 'usage-no-chart', className: 'nuaa-usage-empty' },
            '暂无可绘制的有效价观测（需要同时有 token 用量和额度增量）。'));
        } else {
          const hasPeak = usageChart.bars.some((bar) => bar.factor !== 1);
          const firstBar = usageChart.bars[0];
          const lastBar = usageChart.bars[usageChart.bars.length - 1];
          usageSections.push(h('figure', { key: 'usage-chart', className: 'nuaa-usage-chart' }, [
            h('svg', {
              key: 'svg',
              viewBox: '0 0 ' + String(usageChart.width) + ' ' + String(usageChart.height),
              preserveAspectRatio: 'none',
              role: 'img',
              'aria-label': '所选模型按观测时间的有效单价柱状图（CNY / 每 1M tokens）',
            }, usageChart.bars.map((bar, index) => h('rect', {
              key: 'bar:' + String(index),
              x: bar.x,
              y: bar.y,
              width: bar.width,
              height: bar.height,
              rx: 1,
              className: 'nuaa-usage-bar' + (bar.factor !== 1 ? ' nuaa-usage-bar-peak' : ''),
            }))),
            h('figcaption', { key: 'caption', className: 'nuaa-usage-chart-caption' }, [
              h('span', { key: 'range' }, formatMoment(firstBar.at, usageTimeZone) + ' – '
                + formatMoment(lastBar.at, usageTimeZone) + ' · 纵轴最高 '
                + formatUnitPrice(usageChart.maxPrice) + ' / 1M tokens · 柱高=该批次扣费÷tokens×1M · 每柱一条已配对请求批次'),
              h('span', { key: 'legend', className: 'nuaa-usage-legend' }, [
                h('span', { key: 'base', className: 'nuaa-usage-legend-item' }, '非高峰'),
                hasPeak
                  ? h('span', { key: 'peak', className: 'nuaa-usage-legend-item nuaa-usage-legend-peak' }, '高峰')
                  : null,
              ]),
            ]),
          ]));
        }
        const buckets = Array.isArray(selectedUsage.buckets) ? selectedUsage.buckets : [];
        if (buckets.length > 0) {
          usageSections.push(h('h4', { key: 'buckets-title', className: 'nuaa-usage-subtitle' },
            '按时段推断的真实单价（CNY / 1M tokens）'));
          const headCells = [
            h('th', { key: 'slot', scope: 'col' }, '时段'),
            ...USAGE_COMPONENT_FIELDS.map((field) => h('th', {
              key: field, scope: 'col', className: 'nuaa-price-number',
            }, USAGE_COMPONENT_HEADERS[field])),
            h('th', { key: 'samples', scope: 'col', className: 'nuaa-price-number' }, '样本'),
            h('th', { key: 'fit', scope: 'col' }, '拟合 / 状态'),
            h('th', { key: 'record', scope: 'col' }, '记录'),
          ];
          const bucketRows = buckets.map((bucket) => {
            const prices = bucket.prices !== null && typeof bucket.prices === 'object' ? bucket.prices : {};
            const cells = USAGE_COMPONENT_FIELDS.map((field) => {
              const price = prices[field];
              const basePrice = selectedPrice !== null && selectedPrice !== undefined
                ? selectedPrice[USAGE_BASE_PRICE_FIELDS[field]] : null;
              const ratio = factorText(price, basePrice);
              return h('td', { key: field, className: 'nuaa-price-number' }, [
                h('span', { key: 'value' }, formatUnitPrice(price)),
                ratio !== '' ? h('span', { key: 'factor', className: 'nuaa-usage-factor' }, '基准 ' + ratio) : null,
              ]);
            });
            const status = inferenceStatusLabel(bucket);
            const hasFit = typeof bucket.rmseCny === 'number' && Number.isFinite(bucket.rmseCny);
            const bucketRequests = Number.isFinite(bucket.requests) ? bucket.requests : 0;
            const bucketTokens = bucket.totals !== null && typeof bucket.totals === 'object'
              && Number.isFinite(bucket.totals.tokens) ? bucket.totals.tokens : 0;
            return h('tr', {
              key: bucket.key || String(bucket.date) + ':' + String(bucket.slotKey),
              className: 'nuaa-price-row',
            }, [
              h('td', { key: 'slot' }, [
                h('span', { key: 'date', className: 'nuaa-price-name' },
                  String(bucket.date || '') + ' · ' + String(bucket.slotLabel || '')),
                h('span', { key: 'detail', className: 'nuaa-usage-slot-info' },
                  String(bucketRequests) + ' 次请求 · ' + formatTokenCount(bucketTokens) + ' tokens'),
              ]),
              ...cells,
              h('td', { key: 'samples', className: 'nuaa-price-number' }, String(bucket.samples || 0)),
              h('td', { key: 'fit' }, [
                hasFit
                  ? h('span', { key: 'rmse', className: 'nuaa-usage-rmse' }, 'RMSE ' + formatMoney(bucket.rmseCny))
                  : h('span', { key: 'status', className: 'nuaa-usage-status' }, status || '—'),
                hasFit && status !== ''
                  ? h('span', { key: 'warning', className: 'nuaa-usage-warn' }, status) : null,
              ]),
              h('td', { key: 'record' }, [
                h('button', {
                  key: 'record-button',
                  type: 'button',
                  className: 'nuaa-models-btn nuaa-models-btn-outline',
                  disabled: saving || priceBookSaving || priceBookPhase !== 'ready'
                    || !bucketHasRecordablePrice(bucket),
                  title: bucketHasRecordablePrice(bucket)
                    ? '把这一行推断出的各分量单价记录到下方价格表；相同模型和时段会更新已有记录'
                    : '该时段尚未推断出唯一单价，暂时无法记录',
                  'aria-label': '记录价格：' + String(bucket.date || '') + ' · ' + String(bucket.slotLabel || ''),
                  onClick: () => recordBucket(bucket),
                }, priceBookSaving ? '保存中…' : '记录价格'),
              ]),
            ]);
          });
          usageSections.push(h('div', { key: 'buckets-wrap', className: 'nuaa-usage-table-wrap' }, [
            h('table', {
              key: 'buckets',
              className: 'nuaa-price-table nuaa-usage-table',
              'aria-label': '按模型和时段推断的真实单价',
            }, [
              h('thead', { key: 'head' }, h('tr', null, headCells)),
              h('tbody', { key: 'body' }, bucketRows),
            ]),
          ]));
          if (Number.isFinite(selectedUsage.skippedMixedPeriods) && selectedUsage.skippedMixedPeriods > 0) {
            usageSections.push(h('p', { key: 'mixed-periods', className: 'nuaa-usage-warn-note' },
              '另有 ' + String(selectedUsage.skippedMixedPeriods) + ' 条观测跨了时段或日期分界，未纳入推断。'));
          }
        }
      }

      usageSections.push(h('p', { key: 'usage-formula', className: 'nuaa-usage-formula' },
        '求解式：扣费增量 ≈ (未缓存输入 × 输入价 + 缓存读取 × 缓存读取价 + 缓存写入 × 缓存写入价 + 输出 × 输出价) ÷ 1000000。每行对同一模型、同一本地日期与同一时段做带非负约束的最小二乘；缓存读取即缓存命中输入，未缓存输入即缓存未命中输入，输出已包含思考 tokens。'));
      usageSections.push(h('p', { key: 'usage-limits', className: 'nuaa-usage-note' },
        '只在短期有效：单价可能按峰谷变化或跨天调整；/v1/me 只有账户总额且只有 6 位小数，共享同一个 Key 的其它客户端、失败请求计费、舍入与动态折扣都会污染观测。推断价不是账单，最终以 /v1/me 实扣为准。'));

      const bookParts = [
        '已记录 ' + String(priceEntries.length) + ' 条',
        priceBook !== null && priceBook.persistent === true ? '本地文件持久化' : '仅本次 DSH 运行内保存',
        (priceBook !== null && typeof priceBook.currency === 'string' && priceBook.currency !== ''
          ? priceBook.currency : 'CNY') + ' / 每 ' + String(unitMillions) + 'M tokens',
      ];
      if (priceBook !== null && typeof priceBook.updatedAt === 'string' && priceBook.updatedAt !== '') {
        const savedAt = formatMoment(priceBook.updatedAt, usageTimeZone);
        if (savedAt !== '') bookParts.push('最后保存 ' + savedAt);
      }
      if (priceBook !== null && typeof priceBook.lastStoreError === 'string' && priceBook.lastStoreError !== '') {
        bookParts.push('存储错误：' + priceBook.lastStoreError);
      }

      const priceBookRows = [];
      for (let index = 0; index < priceEntries.length; index += 1) {
        const entry = priceEntries[index];
        const rowNumber = index + 1;
        const rowErrors = priceBookValidation.errors[entry.id] || {};
        const rowErrorText = [];
        for (const key of ['model', 'slot', 'window', 'note', 'prices', ...PRICE_BOOK_PRICE_FIELDS.map((info) => info.field)]) {
          if (typeof rowErrors[key] === 'string' && rowErrors[key] !== '') rowErrorText.push(rowErrors[key]);
        }
        const modelOptions = priceItems.map((item) => h('option', { key: item.id, value: item.id },
          (modelNameById.get(item.id) || item.id) + ' · ' + item.id));
        if (entry.model !== '' && !knownPriceModelIds.includes(entry.model)) {
          modelOptions.unshift(h('option', { key: 'unknown', value: entry.model }, entry.model));
        }
        priceBookRows.push(h('tr', { key: 'book:' + entry.id, className: 'nuaa-price-row' }, [
          h('td', { key: 'model' }, [
            h('select', {
              key: 'select',
              className: 'nuaa-models-select nuaa-pricebook-select',
              value: entry.model,
              disabled: editingPriceBook,
              'aria-label': '模型：' + String(rowNumber),
              onChange: (event) => updatePriceEntry(entry.id, { model: event.target.value }),
            }, modelOptions),
          ]),
          h('td', { key: 'slot' }, [
            h('input', {
              key: 'input',
              type: 'text',
              className: 'nuaa-pricebook-input',
              placeholder: '如 高峰 ×2',
              value: entry.slot,
              disabled: editingPriceBook,
              'aria-label': '时段：' + String(rowNumber),
              'aria-invalid': rowErrors.slot ? 'true' : undefined,
              onChange: (event) => updatePriceEntry(entry.id, { slot: event.target.value }),
            }),
          ]),
          h('td', { key: 'window' }, [
            h('input', {
              key: 'input',
              type: 'text',
              className: 'nuaa-pricebook-input',
              placeholder: '如 工作日 09:00–12:00',
              value: entry.window,
              disabled: editingPriceBook,
              'aria-label': '时段说明：' + String(rowNumber),
              'aria-invalid': rowErrors.window ? 'true' : undefined,
              onChange: (event) => updatePriceEntry(entry.id, { window: event.target.value }),
            }),
          ]),
          ...PRICE_BOOK_PRICE_FIELDS.map((info) => h('td', { key: info.field }, [
            h('input', {
              key: 'input',
              type: 'number',
              min: 0,
              step: 'any',
              className: 'nuaa-models-number nuaa-pricebook-price',
              placeholder: '—',
              value: entry[info.field] ?? '',
              disabled: editingPriceBook,
              'aria-label': info.label + '：' + String(rowNumber),
              'aria-invalid': rowErrors[info.field] ? 'true' : undefined,
              onChange: (event) => updatePriceEntry(entry.id, { [info.field]: event.target.value }),
            }),
          ])),
          h('td', { key: 'note' }, [
            h('input', {
              key: 'input',
              type: 'text',
              className: 'nuaa-pricebook-input',
              placeholder: '来源/日期',
              value: entry.note,
              disabled: editingPriceBook,
              'aria-label': '备注：' + String(rowNumber),
              'aria-invalid': rowErrors.note ? 'true' : undefined,
              onChange: (event) => updatePriceEntry(entry.id, { note: event.target.value }),
            }),
          ]),
          h('td', { key: 'actions' }, [
            h('button', {
              key: 'delete',
              type: 'button',
              className: 'nuaa-models-btn nuaa-models-btn-outline',
              disabled: editingPriceBook,
              'aria-label': '删除记录：' + String(rowNumber),
              onClick: () => removePriceEntry(entry.id),
            }, '删除'),
          ]),
        ]));
        if (rowErrorText.length > 0) {
          priceBookRows.push(h('tr', { key: 'book-error:' + entry.id, className: 'nuaa-pricebook-error-row' }, [
            h('td', { key: 'error', colSpan: 9, role: 'status' }, rowErrorText.join('；')),
          ]));
        }
      }

      let priceBookBody;
      if (priceBookPhase === 'loading') {
        priceBookBody = h('p', { key: 'book-loading', className: 'nuaa-usage-empty' }, '正在读取已记录的价格…');
      } else if (priceBookPhase === 'error') {
        priceBookBody = h('div', { key: 'book-failed' }, [
          h('p', { key: 'book-error', className: 'nuaa-pricebook-error', role: 'status' }, priceBookError),
          h('button', {
            key: 'book-retry',
            type: 'button',
            className: 'nuaa-models-btn nuaa-models-btn-outline',
            disabled: priceBookSaving,
            onClick: () => setPriceBookReloadKey((value) => value + 1),
          }, '重试读取价格表'),
        ]);
      } else if (priceEntries.length === 0) {
        priceBookBody = h('p', { key: 'book-empty', className: 'nuaa-usage-empty' },
          '还没有记录价格。可点击上方推断表的「记录价格」，或点「新增记录」手动填写不同时段的价格。');
      } else {
        priceBookBody = h('div', { key: 'book-wrap', className: 'nuaa-usage-table-wrap' }, [
          h('table', {
            key: 'book',
            className: 'nuaa-price-table nuaa-pricebook-table',
            'aria-label': '已记录的各时段价格表',
          }, [
            h('thead', { key: 'head' }, h('tr', null, [
              h('th', { key: 'model', scope: 'col' }, '模型'),
              h('th', { key: 'slot', scope: 'col' }, '时段'),
              h('th', { key: 'window', scope: 'col' }, '时段说明'),
              ...PRICE_BOOK_PRICE_FIELDS.map((info) => h('th', {
                key: info.field, scope: 'col', className: 'nuaa-price-number',
              }, info.label)),
              h('th', { key: 'note', scope: 'col' }, '备注'),
              h('th', { key: 'actions', scope: 'col' }, '操作'),
            ])),
            h('tbody', { key: 'body' }, priceBookRows),
          ]),
        ]);
      }

      panelChildren = [
        h('p', { key: 'description', className: 'nuaa-models-description' },
          '「本地监测推断」用本机观察到的 token 用量与额度增量反推真实单价；可把各时段推断价记录到下方「已记录的价格」表并手动编辑（同一模型可保存不同时段的不同价格）。最下方保留只读基准价快照。'),
        h('div', { key: 'pricing-scroll', className: 'nuaa-models-list nuaa-pricing-scroll' }, [
          h('div', { key: 'usage', className: 'nuaa-usage-section' }, usageSections),
          h('div', { key: 'price-book', className: 'nuaa-pricebook-section' }, [
            h('div', { key: 'head', className: 'nuaa-usage-head' }, [
              h('div', { key: 'copy', className: 'nuaa-usage-head-copy' }, [
                h('h3', { key: 'title', className: 'nuaa-usage-title' }, '已记录的价格'),
                h('p', { key: 'hint', className: 'nuaa-usage-hint' },
                  '把已获取的时段单价记录在这里，可编辑、新增或删除；同一模型可保存多个时段的不同价格（CNY / 每 1M tokens）。记录只保存在本机，不是账单。'),
              ]),
              h('div', { key: 'controls', className: 'nuaa-usage-controls' }, [
                h('button', {
                  key: 'add',
                  type: 'button',
                  className: 'nuaa-models-btn nuaa-models-btn-outline',
                  disabled: editingPriceBook || priceBookPhase !== 'ready',
                  onClick: addPriceEntry,
                }, '新增记录'),
                h('button', {
                  key: 'save-book',
                  type: 'button',
                  className: 'nuaa-models-btn nuaa-models-btn-primary',
                  disabled: !canSavePriceBook,
                  'aria-busy': priceBookSaving,
                  title: priceBookValidation.ok ? '保存整张价格表' : '价格表中有无效记录，请先修正',
                  onClick: savePriceBook,
                }, priceBookSaving ? '保存中…' : '保存价格表'),
              ]),
            ]),
            h('p', { key: 'meta', className: 'nuaa-pricebook-meta' }, bookParts.join(' · ')),
            priceBookError !== '' && priceBookPhase !== 'error'
              ? h('p', { key: 'book-error', className: 'nuaa-pricebook-error', role: 'status' }, priceBookError)
              : null,
            priceBookNotice !== ''
              ? h('p', { key: 'book-notice', className: 'nuaa-pricebook-notice', role: 'status' }, priceBookNotice)
              : null,
            priceBookBody,
          ]),
          h('div', { key: 'base', className: 'nuaa-price-base' }, [
            h('h3', { key: 'base-title', className: 'nuaa-usage-title' }, '基准价快照（只读参考）'),
            h('p', { key: 'base-meta', className: 'nuaa-price-meta' }, baseMeta),
            h('div', { key: 'price-list', className: 'nuaa-usage-table-wrap' }, [
              h('table', { key: 'table', className: 'nuaa-price-table', 'aria-label': 'NUAA 模型价格快照' }, [
                h('thead', { key: 'head' }, h('tr', null, [
                  h('th', { key: 'model', scope: 'col' }, '模型'),
                  h('th', { key: 'input', scope: 'col', className: 'nuaa-price-number' }, '输入'),
                  h('th', { key: 'output', scope: 'col', className: 'nuaa-price-number' }, '输出'),
                  h('th', { key: 'cache-read', scope: 'col', className: 'nuaa-price-number' }, '缓存读取'),
                  h('th', { key: 'cache-write', scope: 'col', className: 'nuaa-price-number' }, '缓存写入'),
                ])),
                h('tbody', { key: 'body' }, priceItems.map((item) => {
                  const name = modelNameById.get(item.id) || item.id;
                  const schedule = scheduleLabel(item.schedule);
                  return h('tr', { key: 'price:' + item.id, className: 'nuaa-price-row' }, [
                    h('td', { key: 'model' }, [
                      h('span', { key: 'name', className: 'nuaa-price-name' }, name),
                      h('span', { key: 'id', className: 'nuaa-models-id' }, item.id),
                      schedule !== '' ? h('span', { key: 'schedule', className: 'nuaa-price-schedule' }, '高峰时段：' + schedule) : null,
                    ]),
                    h('td', { key: 'input', className: 'nuaa-price-number' }, priceDigit(item.inputPrice)),
                    h('td', { key: 'output', className: 'nuaa-price-number' }, priceDigit(item.outputPrice)),
                    h('td', { key: 'cache-read', className: 'nuaa-price-number' }, priceDigit(item.cacheReadPrice)),
                    h('td', { key: 'cache-write', className: 'nuaa-price-number' }, priceDigit(item.cacheWritePrice)),
                  ]);
                })),
              ]),
            ]),
          ]),
        ]),
      ];
    } else {
      const settingsChildren = [
        h('p', { key: 'description', className: 'nuaa-models-description' },
          '调整 DSH 的 NUAA 模型参数；这里只列出已接入模型，未接入的请先在「模型选择」页勾选。保存时只改这些字段，保留其它手工字段与自定义模型。'),
        h('div', { key: 'reasoning', className: 'nuaa-settings-reasoning' }, [
          h('div', { key: 'copy', className: 'nuaa-settings-reasoning-copy' }, [
            h('span', { key: 'label', className: 'nuaa-settings-label' }, '默认思考档位'),
            h('span', { key: 'hint', className: 'nuaa-settings-hint' },
              'DSH 0.3.0-rc.2 只提供 provider 级默认，作用于全部 NUAA 模型；会话里显式选择会覆盖它。'),
          ]),
          h('select', {
            key: 'select',
            className: 'nuaa-models-select',
            value: reasoning,
            disabled: editing,
            'aria-label': '默认思考档位',
            onChange: (event) => { setReasoning(event.target.value); setNotice(''); },
          }, REASONING_LEVELS.map((level) => h('option', { key: level, value: level }, REASONING_LABELS[level] || level))),
        ]),
        h('div', { key: 'toolbar', className: 'nuaa-models-toolbar' }, [
          h('input', {
            key: 'search',
            ref: searchRef,
            type: 'text',
            className: 'nuaa-models-search',
            placeholder: '筛选已接入模型或 ID…',
            'aria-label': '筛选 NUAA 模型设置',
            value: query,
            disabled: saving,
            onChange: (event) => { setQuery(event.target.value); },
          }),
        ]),
      ];
      const settingRows = [];
      if (visibleSettings.length === 0) {
        settingRows.push(h('div', { key: 'empty', className: 'nuaa-models-empty', role: 'status' },
          enabled.length === 0 ? '当前没有已接入的模型。' : '没有匹配的已接入模型。'));
      } else {
        settingRows.push(h('div', { key: 'head', className: 'nuaa-settings-grid nuaa-settings-head', 'aria-hidden': 'true' }, [
          h('span', { key: 'model', className: 'nuaa-settings-modelcol' }, '模型'),
          h('span', { key: 'context', className: 'nuaa-settings-numcol' }, '上下文长度'),
          h('span', { key: 'max', className: 'nuaa-settings-numcol' }, '最大输出'),
          h('span', { key: 'action', className: 'nuaa-settings-actioncol' }, '操作'),
        ]));
        for (const model of visibleSettings) {
          const row = draft[model.id] || { contextWindow: String(model.contextWindow), maxTokens: String(model.maxTokens) };
          const rowErrors = validation.errors[model.id] || {};
          const hints = [];
          if (rowErrors.contextWindow) hints.push('上下文：' + rowErrors.contextWindow);
          if (rowErrors.maxTokens) hints.push('最大输出：' + rowErrors.maxTokens);
          settingRows.push(h('div', { key: 'setting:' + model.id, className: 'nuaa-settings-item' }, [
            h('div', { key: 'row', className: 'nuaa-settings-grid nuaa-settings-row' }, [
              h('div', { key: 'model', className: 'nuaa-settings-modelcol' }, [
                h('span', { key: 'name', className: 'nuaa-models-name' }, model.name),
                h('span', { key: 'id', className: 'nuaa-models-id' }, model.id),
              ]),
              h('input', {
                key: 'context',
                type: 'number', min: 1, step: 1,
                className: 'nuaa-models-number nuaa-settings-numcol',
                value: row.contextWindow ?? '',
                'aria-label': '上下文长度：' + model.name,
                'aria-invalid': rowErrors.contextWindow ? 'true' : undefined,
                title: '上下文长度（tokens）' + (model.limits ? '；上限 ' + String(model.limits.contextWindowMax) : ''),
                disabled: editing,
                onChange: (event) => setDraftField(model.id, 'contextWindow', event.target.value),
              }),
              h('input', {
                key: 'max',
                type: 'number', min: 1, step: 1,
                className: 'nuaa-models-number nuaa-settings-numcol',
                value: row.maxTokens ?? '',
                'aria-label': '最大输出长度：' + model.name,
                'aria-invalid': rowErrors.maxTokens ? 'true' : undefined,
                title: '最大输出长度（tokens）' + (model.limits ? '；上限 ' + String(model.limits.maxTokensMax) : ''),
                disabled: editing,
                onChange: (event) => setDraftField(model.id, 'maxTokens', event.target.value),
              }),
              h('button', {
                key: 'reset',
                type: 'button',
                className: 'nuaa-models-btn nuaa-settings-actioncol',
                disabled: editing,
                title: '恢复这个模型的目录默认值',
                'aria-label': '恢复 ' + model.name + ' 的默认值',
                onClick: () => resetOne(model.id),
              }, '恢复默认'),
            ]),
            hints.length > 0
              ? h('div', { key: 'error', className: 'nuaa-settings-error', role: 'status' }, hints.join('；'))
              : null,
          ]));
        }
      }
      settingsChildren.push(h('div', { key: 'list', className: 'nuaa-models-list' }, settingRows));
      if (notice !== '') {
        settingsChildren.push(h('p', { key: 'notice', className: 'nuaa-models-message', role: 'status' }, notice));
      }
      settingsChildren.push(h('p', { key: 'note', className: 'nuaa-models-note' },
        '数值使用 tokens。上限来自网关目录标称值；目录默认值是保守配置，不代表网关实际硬顶。没有逐模型实测的容量请谨慎调高。'));
      panelChildren = settingsChildren;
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
      disabled: saving || priceBookSaving,
      ref: (node) => { if (node) tabRefs.current[entry.id] = node; else delete tabRefs.current[entry.id]; },
      onClick: () => activateTab(entry.id),
      onKeyDown: (event) => onTabKeyDown(event, entry.id),
    }, entry.label));

    return h('div', { className: 'nuaa-models-modal-root', role: 'presentation', onKeyDown }, [
      h('style', { key: 'style' }, modalCss),
      h('div', { key: 'mask', className: 'nuaa-models-mask', 'aria-hidden': 'true', onClick: requestClose }),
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
            'aria-label': '关闭',
            title: '关闭',
            disabled: saving,
            onClick: requestClose,
          }, '×'),
        ]),
        h('div', { key: 'tabs', className: 'nuaa-models-tabs', role: 'tablist', 'aria-label': 'NUAA 模型功能' }, tabButtons),
        h('div', {
          key: 'panel',
          id: 'nuaa-models-panel-' + tab,
          className: 'nuaa-models-panel',
          role: 'tabpanel',
          'aria-labelledby': 'nuaa-models-tab-' + tab,
        }, panelChildren),
        ...sharedWarnings,
        h('div', { key: 'footer', className: 'nuaa-models-footer' }, [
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
        ]),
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
