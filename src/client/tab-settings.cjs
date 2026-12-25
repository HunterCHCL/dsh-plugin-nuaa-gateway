'use strict';
/** Model settings tab: pure view builder; state, loading and saving stay in model-picker.cjs. */
const { REASONING_LEVELS, REASONING_LABELS } = require('./model-preferences.cjs');

function renderSettingsTab(view) {
  const {
    h, locked, lockMeta, editing, reasoning, setReasoning, setNotice, setFetchNotice,
    searchRef, query, setQuery, saving, busy, phase, fetching, runFetch,
    visibleSettings, enabled, draft, validation, setDraftField, toggleLock, resetOne, notice, fetchNotice,
  } = view;
  const lockMetaParts = ['设置锁：已锁定 ' + String(locked.length) + ' 个'];
  if (lockMeta !== null) {
    lockMetaParts.push(lockMeta.persistent ? '本地文件持久化' : '仅本次 DSH 运行内保存');
    if (lockMeta.lastStoreError !== '') lockMetaParts.push('存储错误：' + lockMeta.lastStoreError);
  }
  const settingsChildren = [
    h('p', { key: 'description', className: 'nuaa-models-description' },
      '调整 DSH 的 NUAA 模型参数；这里只列出已接入模型，未接入的请先在「模型选择」页勾选。保存时只改这些字段，保留其它手工字段与自定义模型。「拉取模型设置」会填入网关标称值并覆盖未锁定草稿；锁定的模型不会被自动替换，但仍可手动编辑。'),
    h('p', { key: 'lock-meta', className: 'nuaa-settings-lock-meta' }, lockMetaParts.join(' · ')),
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
        onChange: (event) => { setReasoning(event.target.value); setNotice(''); setFetchNotice(''); },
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
      h('button', {
        key: 'fetch-settings',
        type: 'button',
        className: 'nuaa-models-btn nuaa-models-btn-outline',
        disabled: busy || phase !== 'ready',
        'aria-busy': fetching,
        title: '从网关 /v1/models 读取 context_window 与 max_tokens 填入输入框；已锁定的模型不会被覆盖；保存前不会写入 DSH',
        onClick: () => { void runFetch('settings'); },
      }, fetching ? '拉取中…' : '拉取模型设置'),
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
          h('div', { key: 'actions', className: 'nuaa-settings-actioncol nuaa-settings-actions' }, [
            h('button', {
              key: 'lock',
              type: 'button',
              className: 'nuaa-models-btn nuaa-models-btn-outline',
              disabled: editing,
              'aria-pressed': locked.includes(model.id) ? 'true' : 'false',
              'aria-label': '设置锁：' + model.name,
              title: locked.includes(model.id)
                ? '已锁定：拉取模型设置/恢复全部默认不会覆盖此模型；仍可手动编辑'
                : '锁定此模型的上下文/最大输出，防止被拉取设置或恢复全部默认覆盖',
              onClick: () => { void toggleLock(model.id); },
            }, locked.includes(model.id) ? '已锁定' : '锁定'),
            h('button', {
              key: 'reset',
              type: 'button',
              className: 'nuaa-models-btn',
              disabled: editing || locked.includes(model.id),
              title: locked.includes(model.id) ? '已锁定，解锁后才能恢复默认' : '恢复这个模型的目录默认值',
              'aria-label': '恢复 ' + model.name + ' 的默认值',
              onClick: () => resetOne(model.id),
            }, '恢复默认'),
          ]),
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
  if (fetchNotice !== '') {
    settingsChildren.push(h('p', { key: 'fetch-notice', className: 'nuaa-models-info', role: 'status' }, fetchNotice));
  }
  settingsChildren.push(h('p', { key: 'note', className: 'nuaa-models-note' },
    '数值使用 tokens。上限取网关目录标称值与已知硬顶的较小值（max_completion_tokens 部分路由上限 393216；deepseek-v4.1-flash 的 272144 只是保守默认）；「拉取模型设置」填入网关标称值后也会按上限钳制，请按需调小。设置锁只阻止拉取/恢复默认的自动替换，仍可手动编辑。'));
  return settingsChildren;
}

module.exports = { renderSettingsTab };
