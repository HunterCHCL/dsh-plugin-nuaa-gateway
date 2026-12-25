'use strict';
/** Model selection tab: pure view builder; state and effects stay in model-picker.cjs. */

function checkIcon(h) {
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

function renderModelsTab(view) {
  const {
    h, models, groups, selected, searchRef, query, saving, editing, busy, phase, fetching,
    runFetch, toggle, notice, fetchNotice,
  } = view;
  const listChildren = [h('p', { key: 'description', className: 'nuaa-models-description' },
    '选择要在 DSH 模型选单中显示的 NUAA 网关模型。默认全部接入；取消的模型不会出现在模型选单里。「拉取模型」会从网关合并当前模型；新模型默认不勾选，保存后才写入 DSH。')];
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
    h('button', {
      key: 'fetch',
      type: 'button',
      className: 'nuaa-models-btn nuaa-models-btn-outline',
      disabled: busy || phase !== 'ready',
      'aria-busy': fetching,
      title: '从网关 /v1/models 拉取当前模型目录；新模型默认不勾选，保存后才写入 DSH',
      onClick: () => { void runFetch('models'); },
    }, fetching ? '拉取中…' : '拉取模型'),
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
          const badge = model.gatewayMissing === true ? '网关未返回'
            : (model.source === 'gateway' ? '网关新增' : '');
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
              checkIcon(h),
            ]),
            h('span', { key: 'copy', className: 'nuaa-models-copy' }, [
              h('span', { key: 'name', className: 'nuaa-models-name' }, model.name),
              h('span', { key: 'id', className: 'nuaa-models-id' }, model.id),
              badge !== '' ? h('span', {
                key: 'badge',
                className: 'nuaa-models-badge' + (model.gatewayMissing === true ? ' nuaa-models-badge-warn' : ''),
              }, badge) : null,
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
  if (fetchNotice !== '') {
    listChildren.push(h('p', { key: 'fetch-notice', className: 'nuaa-models-info', role: 'status' }, fetchNotice));
  }
  listChildren.push(h('p', { key: 'note', className: 'nuaa-models-note' },
    '提示：模型选单的「推理等级」可选 Off、Minimal、Low、Medium、High、Xhigh、Max；未显式选择时使用「模型设置」中的全局默认档位。正在使用已取消模型的会话需要切换到其它模型。'));
  return listChildren;
}

module.exports = { renderModelsTab, checkIcon };
