'use strict';
/** Clock-face time picker helpers and pure renderer for the schedule editor. */
const { parseClockMinutes, formatClockMinutes } = require('./model-schedule.cjs');

function clampInteger(value, min, max) {
  const number = Number(value);
  if (!Number.isFinite(number)) return min;
  return Math.min(max, Math.max(min, Math.trunc(number)));
}

function hour24From(ampm, hour12) {
  const twelve = clampInteger(hour12, 1, 12);
  return (twelve % 12) + (ampm === 'pm' ? 12 : 0);
}

function splitHour24(hour24) {
  const hour = clampInteger(hour24, 0, 23);
  return {
    ampm: hour >= 12 ? 'pm' : 'am',
    hour12: hour % 12 === 0 ? 12 : hour % 12,
    hour24: hour,
  };
}

/** Initial picker state from an existing time string (or sensible defaults). */
function clockPickerFromValue(value, field) {
  if (value === '24:00') {
    return {
      stage: 'hour', ampm: 'pm', hour12: 12, hour24: 24, minute: 0, endOfDay: true,
    };
  }
  const parsed = parseClockMinutes(typeof value === 'string' ? value : '');
  const total = parsed === null || parsed >= 24 * 60 ? (field === 'end' ? 10 * 60 : 9 * 60) : parsed;
  const hour = Math.floor(total / 60);
  const minute = total % 60;
  return {
    stage: 'hour',
    ...splitHour24(hour),
    minute,
    endOfDay: false,
  };
}

function clockPreview(picker) {
  const source = picker !== null && typeof picker === 'object' ? picker : {};
  if (source.endOfDay === true) return '24:00';
  const hour = clampInteger(source.hour24, 0, 23);
  const minute = clampInteger(source.minute, 0, 59);
  return formatClockMinutes(hour * 60 + minute);
}

function dialStyle(index) {
  const angle = (index * 30 - 90) * Math.PI / 180;
  return {
    left: (50 + 37 * Math.cos(angle)).toFixed(2) + '%',
    top: (50 + 37 * Math.sin(angle)).toFixed(2) + '%',
  };
}

function hourDialItems() {
  return Array.from({ length: 12 }, (_, index) => {
    const hour12 = index === 0 ? 12 : index;
    return { key: 'h:' + String(hour12), hour12, label: String(hour12), style: dialStyle(index) };
  });
}

function minuteDialItems() {
  return Array.from({ length: 12 }, (_, index) => {
    const minute = index * 5;
    return {
      key: 'm:' + String(minute),
      minute,
      label: String(minute).padStart(2, '0'),
      style: dialStyle(index),
    };
  });
}

/**
 * Render the nested clock dialog. All state lives in the parent ModelDialog so
 * hook order stays stable and tests can drive the picker without a DOM.
 */
function renderClockPopover(h, props) {
  const picker = props.picker || {};
  const isHour = picker.stage !== 'minute';
  const fieldLabel = props.fieldLabel === 'end' ? '结束时间' : '开始时间';
  const preview = clockPreview(picker);
  const faceChildren = [];
  if (isHour) {
    for (const item of hourDialItems()) {
      const active = picker.endOfDay !== true && picker.hour12 === item.hour12;
      faceChildren.push(h('button', {
        key: item.key,
        type: 'button',
        className: 'nuaa-clock-number' + (active ? ' nuaa-clock-number-active' : ''),
        style: item.style,
        'aria-label': (picker.ampm === 'pm' ? '下午 ' : '上午 ') + String(item.label) + ' 点',
        'aria-pressed': active ? 'true' : 'false',
        onClick: () => props.onHour12(item.hour12),
      }, item.label));
    }
    faceChildren.push(h('span', { key: 'center', className: 'nuaa-clock-center', 'aria-hidden': 'true' },
      picker.ampm === 'pm' ? '下午' : '上午'));
  } else {
    for (const item of minuteDialItems()) {
      const active = picker.endOfDay !== true && picker.minute === item.minute;
      faceChildren.push(h('button', {
        key: item.key,
        type: 'button',
        className: 'nuaa-clock-number' + (active ? ' nuaa-clock-number-active' : ''),
        style: item.style,
        'aria-label': String(item.label) + ' 分',
        'aria-pressed': active ? 'true' : 'false',
        onClick: () => props.onMinute(item.minute),
      }, item.label));
    }
    faceChildren.push(h('span', { key: 'center', className: 'nuaa-clock-center', 'aria-hidden': 'true' }, '分'));
  }

  const controls = isHour
    ? [
      h('div', { key: 'ampm', className: 'nuaa-clock-ampm', role: 'group', 'aria-label': '上午或下午' }, [
        h('button', {
          key: 'am', type: 'button',
          className: 'nuaa-clock-ampm-btn' + (picker.ampm !== 'pm' ? ' nuaa-clock-ampm-active' : ''),
          'aria-pressed': picker.ampm !== 'pm' && picker.endOfDay !== true ? 'true' : 'false',
          onClick: () => props.onAmpm('am'),
        }, '上午'),
        h('button', {
          key: 'pm', type: 'button',
          className: 'nuaa-clock-ampm-btn' + (picker.ampm === 'pm' && picker.endOfDay !== true ? ' nuaa-clock-ampm-active' : ''),
          'aria-pressed': picker.ampm === 'pm' && picker.endOfDay !== true ? 'true' : 'false',
          onClick: () => props.onAmpm('pm'),
        }, '下午'),
      ]),
      h('label', { key: 'manual', className: 'nuaa-clock-manual' }, [
        h('span', { key: 'text' }, '小时（24 小时制）'),
        h('input', {
          key: 'input',
          type: 'number',
          min: 0,
          max: 23,
          step: 1,
          className: 'nuaa-clock-input',
          'aria-label': '小时（24 小时制）',
          value: picker.endOfDay === true ? '' : String(picker.hour24),
          placeholder: picker.endOfDay === true ? '24' : '0–23',
          onChange: (event) => props.onHour24(event.target.value),
        }),
      ]),
    ]
    : [
      h('label', { key: 'manual', className: 'nuaa-clock-manual' }, [
        h('span', { key: 'text' }, '分钟'),
        h('input', {
          key: 'input',
          type: 'number',
          min: 0,
          max: 59,
          step: 1,
          className: 'nuaa-clock-input',
          'aria-label': '分钟',
          value: String(picker.minute),
          onChange: (event) => props.onMinute(event.target.value),
        }),
      ]),
    ];

  const actions = [];
  if (props.allowEndOfDay === true) {
    actions.push(h('button', {
      key: 'end-of-day',
      type: 'button',
      className: 'nuaa-models-btn nuaa-models-btn-outline' + (picker.endOfDay === true ? ' nuaa-clock-end-active' : ''),
      'aria-pressed': picker.endOfDay === true ? 'true' : 'false',
      onClick: () => props.onEndOfDay(true),
    }, '24:00（当天结束）'));
  }
  if (!isHour) {
    actions.push(h('button', {
      key: 'back',
      type: 'button',
      className: 'nuaa-models-btn',
      onClick: () => props.onStage('hour'),
    }, '上一步'));
  }
  actions.push(h('button', {
    key: 'cancel',
    type: 'button',
    className: 'nuaa-models-btn',
    onClick: props.onCancel,
  }, '取消'));
  if (isHour) {
    actions.push(h('button', {
      key: 'next',
      type: 'button',
      className: 'nuaa-models-btn nuaa-models-btn-primary',
      onClick: () => props.onStage('minute'),
    }, '选择分钟'));
  } else {
    actions.push(h('button', {
      key: 'confirm',
      type: 'button',
      className: 'nuaa-models-btn nuaa-models-btn-primary',
      onClick: props.onConfirm,
    }, '确定'));
  }

  return h('div', { key: 'clock-layer', className: 'nuaa-clock-layer', role: 'presentation' }, [
    h('div', { key: 'mask', className: 'nuaa-clock-mask', 'aria-hidden': 'true', onClick: props.onCancel }),
    h('div', {
      key: 'popover',
      ref: props.clockRef,
      className: 'nuaa-clock-popover',
      role: 'dialog',
      'aria-label': fieldLabel + '钟表选择',
    }, [
      h('div', { key: 'head', className: 'nuaa-clock-head' }, [
        h('strong', { key: 'title', className: 'nuaa-clock-title' }, fieldLabel),
        h('span', { key: 'preview', className: 'nuaa-clock-preview' }, preview),
      ]),
      h('div', { key: 'face', className: 'nuaa-clock-face', 'aria-hidden': 'false' }, faceChildren),
      h('div', { key: 'controls', className: 'nuaa-clock-controls' }, controls),
      h('div', { key: 'actions', className: 'nuaa-clock-actions' }, actions),
    ]),
  ]);
}

module.exports = {
  clampInteger,
  hour24From,
  splitHour24,
  clockPickerFromValue,
  clockPreview,
  dialStyle,
  hourDialItems,
  minuteDialItems,
  renderClockPopover,
};
