'use strict';
/** Composer campus / quota status chip (conversation.input.left). */
const { CAMPUS_PATH, CAMPUS_POLL_MS } = require('./constants.cjs');
const { campusLook, quotaTint, quotaErrorLabel } = require('./utils.cjs');
const { openModelPicker } = require('./model-settings.cjs');

/** Build the CampusChip component with an injected React/h. */
function createCampusChip(React, h) {
  function CampusChip() {
    const buttonRef = React.useRef(null);
    const [state, setState] = React.useState(null);
    const [note, setNote] = React.useState('');
    const [busy, setBusy] = React.useState(false);
    const aliveRef = React.useRef(true);
    const connectTimersRef = React.useRef({ refresh: null, note: null });

    const clearConnectTimer = (key) => {
      const id = connectTimersRef.current[key];
      if (id !== null && id !== undefined) {
        window.clearTimeout(id);
        connectTimersRef.current[key] = null;
      }
    };

    const refresh = React.useCallback(async () => {
      try {
        // A probe can take a few seconds when the campus is unreachable; cap it
        // so a slow poll never piles up behind the 30 s interval.
        const signal = typeof AbortSignal !== 'undefined' && typeof AbortSignal.timeout === 'function'
          ? AbortSignal.timeout(12000)
          : undefined;
        const response = await fetch(CAMPUS_PATH, { credentials: 'include', cache: 'no-store', signal });
        if (!aliveRef.current) return;
        if (response.ok) {
          const body = await response.json();
          if (aliveRef.current) setState(body);
        }
      } catch (error) {
        // Host restarting or page detached: keep the last known verdict.
      }
    }, []);

    React.useEffect(() => {
      aliveRef.current = true;
      const tick = () => { if (aliveRef.current) void refresh(); };
      tick();
      const timer = window.setInterval(tick, CAMPUS_POLL_MS);
      return () => {
        aliveRef.current = false;
        window.clearInterval(timer);
        for (const key of ['refresh', 'note']) {
          const id = connectTimersRef.current[key];
          if (id !== null && id !== undefined) window.clearTimeout(id);
          connectTimersRef.current[key] = null;
        }
      };
    }, [refresh]);

    const connect = React.useCallback(async () => {
      if (busy) return;
      clearConnectTimer('refresh');
      clearConnectTimer('note');
      setBusy(true);
      try {
        const response = await fetch(CAMPUS_PATH, {
          method: 'POST',
          credentials: 'include',
          headers: { 'content-type': 'application/json' },
          body: JSON.stringify({ action: 'connect' }),
        });
        const body = await response.json().catch(() => null);
        if (!aliveRef.current) return;
        if (body?.already === true) setNote('已在校园网');
        else if (body?.error === 'client-not-found') setNote('未装 EasyConnect');
        else if (body?.started === true) setNote('已启动，请登录');
        else if (body?.alreadyRunning === true) setNote('客户端已在运行');
        else setNote('启动失败');
        connectTimersRef.current.refresh = window.setTimeout(() => {
          connectTimersRef.current.refresh = null;
          if (aliveRef.current) void refresh();
        }, 1500);
      } catch (error) {
        if (aliveRef.current) setNote('请求失败');
      } finally {
        if (aliveRef.current) {
          setBusy(false);
          connectTimersRef.current.note = window.setTimeout(() => {
            connectTimersRef.current.note = null;
            if (aliveRef.current) setNote('');
          }, 4000);
        }
      }
    }, [busy, refresh]);

    const verdict = state === null ? 'unknown' : state.verdict;
    const look = campusLook(verdict);
    const title = [
      state === null ? '正在检测校园网…' : String(state.hint ?? ''),
      state?.easyConnect?.installed === false ? '未检测到 EasyConnect' : '',
      state?.easyConnect?.running === true ? 'EasyConnect 正在运行' : '',
      state?.quota?.ok === true ? String(state.quota.text ?? '') : '',
      state?.quota?.ok === false ? '额度：' + quotaErrorLabel(state.quota.error) : '',
      note,
      '右键管理 NUAA 模型',
    ].filter((line) => line !== '').join('\n');

    // Right-click is the only model-picker entry: it must not trigger the
    // campus connect action (or the browser menu) at the same time.
    const openModels = (event) => {
      if (event && typeof event.preventDefault === 'function') event.preventDefault();
      if (event && typeof event.stopPropagation === 'function') event.stopPropagation();
      openModelPicker(buttonRef.current);
    };

    const quota = state?.quota;
    const percent = quota?.ok === true && Number.isFinite(quota.percent)
      ? Math.max(0, Math.min(100, quota.percent))
      : null;
    const children = [h('span', {
      key: 'dot',
      style: {
        width: '8px',
        height: '8px',
        borderRadius: '50%',
        background: look.dot,
        flex: 'none',
      },
    })];

    if (note !== '') {
      children.push(h('span', { key: 'note' }, note));
      children.push(h('span', { key: 'campus', style: { opacity: 0.55 } }, look.text));
    } else if (percent === null) {
      children.push(h('span', { key: 'label' }, look.text));
    } else {
      children.push(h('span', {
        key: 'bar',
        style: {
          width: '44px',
          height: '6px',
          borderRadius: '3px',
          background: 'rgba(127,127,140,.25)',
          overflow: 'hidden',
          flex: 'none',
        },
      }, h('span', {
        key: 'fill',
        style: {
          display: 'block',
          height: '100%',
          width: percent.toFixed(1) + '%',
          borderRadius: '3px',
          background: quotaTint(percent),
        },
      })));
      children.push(h('span', {
        key: 'percent',
        style: { fontVariantNumeric: 'tabular-nums' },
      }, Math.round(percent) + '%'));
      children.push(h('span', { key: 'campus', style: { opacity: 0.55 } }, look.text));
    }

    return h('button', {
      ref: buttonRef,
      type: 'button',
      title,
      disabled: busy,
      onClick: () => { void (look.action ? connect() : refresh()); },
      onContextMenu: openModels,
      style: {
        display: 'inline-flex',
        alignItems: 'center',
        gap: '6px',
        height: '24px',
        maxWidth: '200px',
        padding: '0 8px',
        borderRadius: '12px',
        border: '1px solid var(--dsw-alias-border-l1)',
        background: 'transparent',
        color: 'var(--dsw-alias-label-secondary)',
        font: 'inherit',
        fontSize: '12px',
        lineHeight: '1',
        whiteSpace: 'nowrap',
        cursor: look.action ? 'pointer' : 'default',
        opacity: busy ? 0.6 : 1,
      },
    }, children);
  }
  return CampusChip;
}

module.exports = { createCampusChip };
