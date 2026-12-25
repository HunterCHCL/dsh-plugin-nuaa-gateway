'use strict';
/** Model pricing tab (local usage inference, recorded price book, read-only snapshot). */
const { priceDigit, scheduleLabel } = require('./model-pricing.cjs');
const {
  PRICE_BOOK_PRICE_FIELDS, bucketHasRecordablePrice,
} = require('./model-price-book.cjs');
const {
  USAGE_COMPONENT_FIELDS, USAGE_COMPONENT_HEADERS, USAGE_BASE_PRICE_FIELDS,
  formatUnitPrice, formatTokenCount, formatMoney, formatMoment, factorText, inferenceStatusLabel,
} = require('./model-usage.cjs');
const { quotaErrorLabel } = require('./error-labels.cjs');

function renderPricingTab(view) {
  const {
    h, pricing, priceItems, selectedPrice, selectedPriceId, modelNameById, scheduleById,
    selectedUsage, usageMonitor, usageTimeZone, usageChart, usageError, usageLoading,
    setUsageReloadKey, setPriceModel, schedulePhase, scheduleError, scheduleNotice, setScheduleReloadKey,
    busy, phase, openScheduleEditor, effectiveScheduleForItem,
    priceBook, priceEntries, priceBookPhase, priceBookError, priceBookNotice, priceBookSaving,
    priceBookValidation, setPriceBookReloadKey, updatePriceEntry, addPriceEntry, removePriceEntry,
    recordBucket, savePriceBook, canSavePriceBook, editingPriceBook, knownPriceModelIds,
  } = view;
  const snapshot = pricing || {};
  const unitMillions = Math.max(1, Number(snapshot.unitTokens || 1000000) / 1000000);
  const baseMeta = [snapshot.capturedAt ? ('快照日期 ' + snapshot.capturedAt) : '',
    (snapshot.currency || 'CNY') + ' / 每 ' + String(unitMillions) + 'M tokens',
    '只读参考，不含动态折扣与高峰倍率；最终以 /v1/me 实扣为准'].filter((text) => text !== '').join(' · ');
  const usageSections = [];
  const selectedScheduleItem = scheduleById.get(selectedPriceId);
  const selectedScheduleSummary = scheduleLabel(effectiveScheduleForItem(selectedPriceId));
  const selectedScheduleText = selectedScheduleSummary !== ''
    ? '高峰时段：' + selectedScheduleSummary
    : '未设置高峰时段（全天基础价）';
  const selectedScheduleName = modelNameById.get(selectedPriceId) || selectedPriceId;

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
      h('button', {
        key: 'schedule-entry',
        type: 'button',
        className: 'nuaa-models-btn nuaa-models-btn-outline nuaa-schedule-entry',
        disabled: busy || phase !== 'ready' || schedulePhase !== 'ready' || selectedPriceId === '',
        title: '点击打开时段调整页；仅影响本机推断分桶，不改变网关实际计价',
        'aria-label': '调整 ' + selectedScheduleName + ' 的计价高峰时段',
        onClick: (event) => openScheduleEditor(selectedPriceId, event),
      }, schedulePhase === 'loading' ? '读取时段规则…'
        : selectedScheduleText
          + (selectedScheduleItem !== undefined && selectedScheduleItem.custom !== null ? '（自定义）' : '')
          + ' · 调整'),
    ]),
  ]));

  if (scheduleNotice !== '') {
    usageSections.push(h('p', { key: 'schedule-notice', className: 'nuaa-models-info', role: 'status' },
      scheduleNotice));
  }
  if (schedulePhase === 'error' && scheduleError !== '') {
    usageSections.push(h('p', { key: 'schedule-error', className: 'nuaa-models-message', role: 'status' }, [
      '读取高峰时段失败：' + scheduleError + ' ',
      h('button', {
        key: 'retry-schedules',
        type: 'button',
        className: 'nuaa-models-btn nuaa-models-btn-outline',
        onClick: () => setScheduleReloadKey((value) => value + 1),
      }, '重试读取时段'),
    ]));
  }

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
              disabled: editingPriceBook || priceBookPhase !== 'ready'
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
    if (Number.isFinite(selectedUsage.skippedStaleSchedules) && selectedUsage.skippedStaleSchedules > 0) {
      usageSections.push(h('p', { key: 'stale-schedules', className: 'nuaa-usage-warn-note', role: 'status' },
        '另有 ' + String(selectedUsage.skippedStaleSchedules)
        + ' 条观测是在旧的高峰时段规则下记录的，未参与当前推断；恢复默认规则后可重新使用。'));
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

  const panelChildren = [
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
              const itemSchedule = scheduleById.get(item.id);
              const schedule = scheduleLabel(effectiveScheduleForItem(item.id));
              const scheduleText = schedule !== ''
                ? '高峰时段：' + schedule
                : '未设置高峰时段（全天基础价）';
              const customText = itemSchedule !== undefined && itemSchedule.custom !== null
                ? '（自定义）' : '';
              return h('tr', { key: 'price:' + item.id, className: 'nuaa-price-row' }, [
                h('td', { key: 'model' }, [
                  h('span', { key: 'name', className: 'nuaa-price-name' }, name),
                  h('span', { key: 'id', className: 'nuaa-models-id' }, item.id),
                  h('button', {
                    key: 'schedule',
                    type: 'button',
                    className: 'nuaa-price-schedule nuaa-price-schedule-btn',
                    disabled: busy || schedulePhase !== 'ready',
                    title: '点击打开时段调整页；仅影响本机推断分桶，不改变网关实际计价',
                    'aria-label': '调整 ' + name + ' 的计价高峰时段',
                    onClick: (event) => openScheduleEditor(item.id, event),
                  }, scheduleText + customText + ' · 调整'),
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
  return panelChildren;
}

module.exports = { renderPricingTab };
