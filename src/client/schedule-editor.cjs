'use strict';
/** Peak-schedule editor page and its footer: pure view builders for the model dialog. */
const { DAY_OPTIONS, describeSchedule } = require('./model-schedule.cjs');
const { renderClockPopover } = require('./model-clock.cjs');

function renderScheduleEditor(view) {
  const {
    h, modelNameById, scheduleTarget, scheduleDraft, targetScheduleItem, targetBaselineSchedule,
    targetEffectiveSchedule, scheduleReset, scheduleValidation, scheduleSaving, closeScheduleEditor,
    scheduleTitleRef, applyScheduleDraft, toggleScheduleWeekday, copyDayForSchedule, clockPicker,
    openClockPicker, removeRangeForDay, addRangeForDay, scheduleSaveError, clockRef,
    setClockAmpm, setClockHour12, setClockHour24, setClockMinute, setClockStage, setClockEndOfDay,
    confirmClock, closeClockPicker,
  } = view;
  const targetName = modelNameById.get(scheduleTarget) || scheduleTarget;
  const draft = scheduleDraft !== null && typeof scheduleDraft === 'object'
    ? scheduleDraft : { factor: '2', days: [] };
  const targetCustomized = targetScheduleItem !== undefined
    && targetScheduleItem.custom !== null && targetScheduleItem.custom !== undefined;
  const currentRule = targetCustomized
    ? describeSchedule(targetEffectiveSchedule)
    : describeSchedule(targetBaselineSchedule);
  const previewWindows = scheduleReset
    ? targetBaselineSchedule
    : (scheduleValidation.ok && scheduleValidation.value !== null
      ? scheduleValidation.value.slots.map((slot) => ({
        days: slot.days, start: slot.start, end: slot.end, factor: scheduleValidation.value.factor,
      }))
      : []);
  let previewText;
  if (scheduleReset) {
    previewText = '保存后将恢复默认规则：' + describeSchedule(targetBaselineSchedule);
  } else if (scheduleValidation.ok) {
    previewText = '保存后生效规则：' + describeSchedule(previewWindows);
  } else {
    previewText = '请先修正下方错误后再保存。';
  }

  const scheduleChildren = [];
  scheduleChildren.push(h('div', { key: 'head', className: 'nuaa-schedule-head' }, [
    h('button', {
      key: 'back',
      type: 'button',
      className: 'nuaa-models-btn nuaa-models-btn-outline',
      disabled: scheduleSaving,
      onClick: closeScheduleEditor,
    }, '← 返回模型计价'),
    h('div', { key: 'copy', className: 'nuaa-schedule-head-copy' }, [
      h('h3', {
        key: 'title',
        id: 'nuaa-schedule-title',
        ref: scheduleTitleRef,
        tabIndex: -1,
        className: 'nuaa-schedule-title',
      }, '时段调整 · ' + targetName),
      h('span', { key: 'id', className: 'nuaa-models-id' }, scheduleTarget),
    ]),
  ]));
  scheduleChildren.push(h('p', { key: 'desc', className: 'nuaa-schedule-desc' },
    '按 Asia/Shanghai 本地时间，为周一至周日分别设置高峰时段；同一天可添加多个时段，所有自定义时段共用下方倍率。'
    + '该规则只影响本机对后续请求的单价推断分桶，不改变网关实际计价，最终以 /v1/me 实扣为准；旧规则下记录的观测不参与新规则推断。'));
  scheduleChildren.push(h('p', { key: 'current', className: 'nuaa-schedule-current' },
    '当前规则：' + (targetCustomized ? '已自定义' : '内置默认') + ' · ' + currentRule));
  scheduleChildren.push(h('label', { key: 'factor', className: 'nuaa-schedule-factor' }, [
    h('span', { key: 'label', className: 'nuaa-schedule-label' }, '高峰倍率'),
    h('input', {
      key: 'input',
      type: 'number',
      min: '1.01',
      step: '0.01',
      className: 'nuaa-models-number nuaa-schedule-factor-input',
      value: draft.factor,
      disabled: scheduleSaving,
      'aria-label': '高峰倍率',
      'aria-invalid': scheduleValidation.errors.factor !== '' ? 'true' : undefined,
      onChange: (event) => applyScheduleDraft((current) => ({ ...current, factor: event.target.value })),
    }),
    h('span', { key: 'hint', className: 'nuaa-settings-hint' }, '必须大于 1（默认 2）'),
  ]));
  if (scheduleValidation.errors.factor !== '') {
    scheduleChildren.push(h('p', { key: 'factor-error', className: 'nuaa-schedule-error', role: 'status' },
      scheduleValidation.errors.factor));
  }
  const selectedDays = Array.isArray(draft.days) ? draft.days : [];
  scheduleChildren.push(h('div', {
    key: 'days', className: 'nuaa-schedule-days', role: 'group', 'aria-label': '选择高峰星期',
  }, DAY_OPTIONS.map((option) => {
    const active = selectedDays.some((entry) => entry.day === option.day);
    return h('button', {
      key: 'day:' + String(option.day),
      type: 'button',
      className: 'nuaa-schedule-day' + (active ? ' nuaa-schedule-day-active' : ''),
      'aria-pressed': active ? 'true' : 'false',
      disabled: scheduleSaving,
      onClick: () => toggleScheduleWeekday(option.day, !active),
    }, option.label);
  })));
  if (selectedDays.length === 0) {
    scheduleChildren.push(h('p', { key: 'empty-days', className: 'nuaa-usage-empty' },
      '未选择星期：保存后该模型全天按基础价，不设高峰时段。'));
  }
  for (const entry of selectedDays) {
    const dayOption = DAY_OPTIONS.find((option) => option.day === entry.day);
    const dayLabel = dayOption !== undefined ? dayOption.label : '周' + String(entry.day);
    const dayError = scheduleValidation.errors.days[entry.day] || '';
    const ranges = Array.isArray(entry.ranges) ? entry.ranges : [];
    const dayChildren = [
      h('div', { key: 'day-head', className: 'nuaa-schedule-day-head' }, [
        h('h4', { key: 'label', className: 'nuaa-schedule-day-title' }, dayLabel),
        h('button', {
          key: 'copy',
          type: 'button',
          className: 'nuaa-models-btn nuaa-models-btn-outline',
          disabled: scheduleSaving || selectedDays.length <= 1,
          title: selectedDays.length <= 1 ? '请先选择至少两个星期' : '把这一天的时段复制到其他已选星期',
          onClick: () => copyDayForSchedule(entry.day),
        }, '复制到其他已选星期'),
      ]),
    ];
    if (dayError !== '') {
      dayChildren.push(h('p', { key: 'day-error', className: 'nuaa-schedule-error', role: 'status' }, dayError));
    }
    for (const range of ranges) {
      const rangeError = scheduleValidation.errors.ranges[range.id] || '';
      const startOpen = clockPicker !== null && clockPicker.day === entry.day
        && clockPicker.rangeId === range.id && clockPicker.field === 'start';
      const endOpen = clockPicker !== null && clockPicker.day === entry.day
        && clockPicker.rangeId === range.id && clockPicker.field === 'end';
      const clockButton = (field, open) => h('button', {
        key: field,
        type: 'button',
        className: 'nuaa-clock-trigger' + (open ? ' nuaa-clock-trigger-active' : ''),
        disabled: scheduleSaving,
        'aria-label': dayLabel + (field === 'start' ? ' 开始时间：' : ' 结束时间：')
          + (range[field] !== '' ? range[field] : '未设置'),
        'aria-haspopup': 'dialog',
        'aria-expanded': open ? 'true' : 'false',
        onClick: (event) => openClockPicker(entry.day, range.id, field, event),
      }, [
        h('svg', {
          key: 'icon',
          className: 'nuaa-clock-icon',
          viewBox: '0 0 16 16',
          'aria-hidden': 'true',
          focusable: 'false',
        }, [
          h('circle', { key: 'face', cx: 8, cy: 8, r: 6, fill: 'none', stroke: 'currentColor', strokeWidth: 1.2 }),
          h('path', {
            key: 'hands', d: 'M8 4.5V8l2.4 1.6', fill: 'none', stroke: 'currentColor',
            strokeWidth: 1.2, strokeLinecap: 'round',
          }),
        ]),
        h('span', { key: 'value', className: 'nuaa-clock-value' },
          typeof range[field] === 'string' && range[field] !== '' ? range[field] : '选择时间'),
      ]);
      dayChildren.push(h('div', { key: 'range:' + range.id, className: 'nuaa-schedule-range' }, [
        clockButton('start', startOpen),
        h('span', { key: 'dash', className: 'nuaa-schedule-dash', 'aria-hidden': 'true' }, '–'),
        clockButton('end', endOpen),
        h('button', {
          key: 'remove',
          type: 'button',
          className: 'nuaa-models-btn nuaa-models-btn-outline',
          disabled: scheduleSaving,
          'aria-label': '删除 ' + dayLabel + ' 的时段',
          onClick: () => removeRangeForDay(entry.day, range.id),
        }, '删除'),
      ]));
      if (rangeError !== '') {
        dayChildren.push(h('p', { key: 'range-error:' + range.id, className: 'nuaa-schedule-error', role: 'status' },
          dayLabel + ' ' + rangeError));
      }
    }
    dayChildren.push(h('button', {
      key: 'add',
      type: 'button',
      className: 'nuaa-models-btn nuaa-models-btn-outline',
      disabled: scheduleSaving,
      onClick: () => addRangeForDay(entry.day),
    }, '+ 添加时段'));
    scheduleChildren.push(h('section', {
      key: 'day-panel:' + String(entry.day),
      className: 'nuaa-schedule-day-panel',
      'aria-label': dayLabel + '时段',
    }, dayChildren));
  }
  if (scheduleValidation.errors.general !== '') {
    scheduleChildren.push(h('p', { key: 'general-error', className: 'nuaa-schedule-error', role: 'status' },
      scheduleValidation.errors.general));
  }
  scheduleChildren.push(h('p', { key: 'preview', className: 'nuaa-schedule-preview', role: 'status' }, previewText));
  if (scheduleSaveError !== '') {
    scheduleChildren.push(h('p', { key: 'save-error', className: 'nuaa-models-message', role: 'alert' },
      '保存时段失败：' + scheduleSaveError));
  }
  scheduleChildren.push(h('p', { key: 'note', className: 'nuaa-usage-note' },
    '不同天的时段可以不同；不支持跨午夜，跨午夜请拆成两天的时段。旧规则观测仍计入总用量，但不会用于新规则下的单价推断；恢复默认规则后可重新使用。'));
  if (clockPicker !== null) {
    scheduleChildren.push(renderClockPopover(h, {
      picker: clockPicker,
      fieldLabel: clockPicker.field,
      allowEndOfDay: clockPicker.field === 'end',
      clockRef,
      onAmpm: setClockAmpm,
      onHour12: setClockHour12,
      onHour24: setClockHour24,
      onMinute: setClockMinute,
      onStage: setClockStage,
      onEndOfDay: setClockEndOfDay,
      onConfirm: confirmClock,
      onCancel: () => closeClockPicker(),
    }));
  }
  const panelChildren = [
    h('div', { key: 'schedule-page', className: 'nuaa-schedule-page' }, scheduleChildren),
  ];
  return panelChildren;
}

function renderScheduleFooter(view) {
  const {
    h, targetCustomized, scheduleSaving, scheduleReset, resetScheduleDraft, closeScheduleEditor,
    canSaveSchedule, scheduleDirty, scheduleValidation, saveSchedule,
  } = view;
  return h('div', { key: 'footer', className: 'nuaa-models-footer' }, [
    h('div', { key: 'left', className: 'nuaa-models-footer-left' }, [
      h('button', {
        key: 'reset-schedule',
        type: 'button',
        className: 'nuaa-models-btn nuaa-models-btn-outline',
        disabled: scheduleSaving || !targetCustomized || scheduleReset,
        title: targetCustomized ? '把草稿恢复为内置默认规则；保存后生效' : '当前已经是内置默认规则',
        onClick: resetScheduleDraft,
      }, '恢复默认时段'),
      h('span', { key: 'state', className: 'nuaa-models-count' },
        targetCustomized ? '当前为自定义规则' : '当前为内置默认规则'),
    ]),
    h('div', { key: 'actions', className: 'nuaa-models-footer-actions' }, [
      h('button', {
        key: 'cancel', type: 'button', className: 'nuaa-models-btn nuaa-models-btn-outline',
        disabled: scheduleSaving, onClick: closeScheduleEditor,
      }, '取消'),
      h('button', {
        key: 'save', type: 'button', className: 'nuaa-models-btn nuaa-models-btn-primary',
        disabled: !canSaveSchedule, 'aria-busy': scheduleSaving,
        title: !scheduleDirty ? '没有需要保存的更改' : (!scheduleValidation.ok ? '请先修正时段规则' : undefined),
        onClick: () => { void saveSchedule(); },
      }, scheduleSaving ? '保存中…' : '保存时段'),
    ]),
      ]);
}

module.exports = { renderScheduleEditor, renderScheduleFooter };
