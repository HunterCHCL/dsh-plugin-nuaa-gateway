'use strict';
/** Pure local pricing helpers for the NUAA model-pricing tab. */

const DEFAULT_PRICE_MODEL = 'deepseek-v4.1-flash';

function priceDigit(value) {
  return typeof value === 'number' && Number.isFinite(value) ? String(value) : '—';
}

function dayRange(days) {
  const sorted = (Array.isArray(days) ? days : []).filter((day) => Number.isInteger(day) && day >= 1 && day <= 7).sort((a, b) => a - b);
  if (sorted.length === 0) return '';
  if (sorted.join(',') === '1,2,3,4,5') return '工作日';
  if (sorted.join(',') === '6,7') return '周末';
  if (sorted.length === 7) return '每天';
  return sorted.map((day) => '周' + ['', '一', '二', '三', '四', '五', '六', '日'][day]).join('、');
}

function scheduleLabel(schedule) {
  if (!Array.isArray(schedule) || schedule.length === 0) return '';
  return schedule.map((window) => {
    if (window === null || typeof window !== 'object') return '';
    if (!Number.isFinite(window.factor) || window.factor === 1) return '';
    return dayRange(window.days) + ' ' + String(window.start) + '–' + String(window.end) + ' ×' + String(window.factor);
  }).filter((line) => line !== '').join('；');
}

module.exports = {
  DEFAULT_PRICE_MODEL,
  priceDigit,
  scheduleLabel,
};
