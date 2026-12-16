'use strict';
/** Pure Client-side helpers: per-session mute storage, quota colours, labels. */
const { MUTE_KEY_PREFIX } = require('./constants.cjs');

function defaultWindow() {
  return typeof window !== 'undefined' ? window : undefined;
}

/** Storage key for one session's "do not ask again" choice. */
function muteKey(sessionId) {
  const id = sessionId === undefined || sessionId === null || sessionId === '' ? '(no-session)' : String(sessionId);
  return MUTE_KEY_PREFIX + id;
}

/** Epoch ms until which this page answers for this session silently, or 0. */
function mutedUntil(sessionId, win) {
  const target = win === undefined ? defaultWindow() : win;
  try {
    const raw = Number(target.sessionStorage.getItem(muteKey(sessionId)) ?? 0) || 0;
    return raw > Date.now() ? raw : 0;
  } catch (error) {
    return 0;
  }
}

/** Remember the page-side "do not ask again" choice for this one session. */
function muteFor(sessionId, ms, win) {
  const target = win === undefined ? defaultWindow() : win;
  try {
    target.sessionStorage.setItem(muteKey(sessionId), String(Date.now() + ms));
  } catch (error) {
    // Private modes may refuse storage; the Host still remembers per session.
  }
}

/** One verdict mapped to its dot colour, short label and whether a click can help. */
function campusLook(verdict) {
  if (verdict === 'campus') return { dot: '#22c55e', text: '校内', action: false };
  if (verdict === 'off-campus') return { dot: '#f59e0b', text: '校外', action: true };
  if (verdict === 'unreachable') return { dot: '#ef4444', text: '不可达', action: true };
  return { dot: '#9ca3af', text: '…', action: false };
}

/** Fill colour for the remaining-quota bar (same semantics as the account page). */
function quotaTint(percent) {
  if (percent <= 10) return '#ef4444';
  if (percent <= 30) return '#f59e0b';
  return 'linear-gradient(90deg,#5b5bd6,#7a7ae8)';
}

/** One quota failure code turned into something readable in the tooltip. */
function quotaErrorLabel(code) {
  if (code === 'NO_KEY') return '未配置 Key';
  if (code === 'TIMEOUT') return '超时';
  if (code === 'BAD_JSON') return '返回格式异常';
  if (typeof code === 'string' && code.indexOf('HTTP ') === 0) return '网关返回 ' + code.slice(5);
  return '读取失败';
}

module.exports = {
  muteKey,
  mutedUntil,
  muteFor,
  campusLook,
  quotaTint,
  quotaErrorLabel,
};
