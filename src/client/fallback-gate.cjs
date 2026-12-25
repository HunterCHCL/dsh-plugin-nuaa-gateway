'use strict';
/** The fallback confirmation dialog (shell.overlay). */
const {
  ASK_PATH, POLL_MS, MUTE_MS,
} = require('./constants.cjs');
const { mutedUntil, muteFor } = require('./utils.cjs');

const CSS = [
  '.nuaa-ask-root{position:absolute;inset:0;z-index:60;box-sizing:border-box;display:grid;',
  'place-items:center;padding:24px;background:rgba(0,0,0,.42);}',
  '.nuaa-ask-card{box-sizing:border-box;width:min(460px,calc(100vw - 48px));padding:22px 24px 18px;',
  'border-radius:16px;border:1px solid var(--dsw-alias-border-l1);',
  'background:var(--dsw-alias-bg-overlay);color:var(--dsw-alias-label-primary);',
  'box-shadow:0 24px 60px rgba(0,0,0,.45);',
  'font-family:"Segoe UI",system-ui,-apple-system,"PingFang SC","Microsoft YaHei",sans-serif;}',
  '.nuaa-ask-title{margin:0 0 8px;font-size:16px;font-weight:600;line-height:24px;}',
  '.nuaa-ask-detail{margin:0 0 10px;padding:8px 10px;border-radius:8px;',
  'background:var(--dsw-alias-bg-layer-1);color:var(--dsw-alias-label-secondary);',
  'font-family:ui-monospace,SFMono-Regular,Menlo,Consolas,monospace;font-size:12px;line-height:18px;',
  'word-break:break-word;}',
  '.nuaa-ask-hint{margin:0 0 16px;font-size:13px;line-height:20px;color:var(--dsw-alias-label-secondary);}',
  '.nuaa-ask-actions{display:flex;flex-wrap:wrap;justify-content:flex-end;gap:8px;}',
  '.nuaa-ask-btn{appearance:none;border:1px solid rgba(255,255,255,.28);border-radius:8px;',
  'padding:6px 14px;font-size:13px;line-height:20px;cursor:pointer;',
  'background:#000;color:#fff;transition:background 140ms ease,border-color 140ms ease;}',
  '.nuaa-ask-btn:hover{background:#1c1c1c;border-color:rgba(255,255,255,.5);}',
  '.nuaa-ask-btn:active{background:#2a2a2a;}',
  '.nuaa-ask-btn:disabled{opacity:.55;cursor:default;}',
  '.nuaa-ask-btn:focus-visible{outline:2px solid #7dd3fc;outline-offset:2px;}',
  '.nuaa-ask-primary{border-color:#7dd3fc;font-weight:600;}',
  '.nuaa-ask-fail{margin:10px 0 0;font-size:12px;line-height:16px;color:var(--dsw-alias-state-error-primary);}',
  '.nuaa-ask-foot{margin:12px 0 0;font-size:11px;line-height:16px;color:var(--dsw-alias-label-secondary);}',
].join('');

/** One POST of a decision; resolves true when the Host accepted it. */
async function submit(id, action) {
  try {
    const response = await fetch(ASK_PATH, {
      method: 'POST',
      credentials: 'include',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id, action }),
    });
    return response.ok;
  } catch (error) {
    return false;
  }
}

/**
 * Build the FallbackGate component with an injected React/h.
 * The Host may have several pending asks (one per session); this component
 * renders them one at a time and only removes the answer it actually submitted.
 */
function createFallbackGate(React, h) {
  function FallbackGate() {
    const [queue, setQueue] = React.useState([]);
    const [busy, setBusy] = React.useState(false);
    const [failed, setFailed] = React.useState(false);
    const queueRef = React.useRef([]);
    const aliveRef = React.useRef(true);
    const busyRef = React.useRef(false);
    const current = queue.length > 0 ? queue[0] : null;
    const currentRef = React.useRef(null);
    currentRef.current = current;

    React.useEffect(() => {
      let alive = true;
      let timer;
      aliveRef.current = true;
      const poll = async () => {
        try {
          const response = await fetch(ASK_PATH, { credentials: 'include', cache: 'no-store' });
          if (response.ok) {
            const body = await response.json();
            if (!alive || !aliveRef.current) return;
            const raw = Array.isArray(body && body.asks)
              ? body.asks
              : (body && body.ask !== null && body.ask !== undefined ? [body.ask] : []);
            const visible = [];
            const silent = [];
            for (const ask of raw) {
              if (ask === null || typeof ask !== 'object' || typeof ask.id !== 'string') continue;
              if (mutedUntil(ask.sessionId) > 0) silent.push(ask);
              else visible.push(ask);
            }
            // Muted sessions are answered silently, but the sticky choice is
            // also sent to the Host so its per-session memory stays in sync.
            for (const ask of silent) {
              if (!alive || !aliveRef.current) return;
              await submit(ask.id, 'fallback-sticky');
            }
            if (alive && aliveRef.current) {
              const previousId = queueRef.current.length > 0 ? queueRef.current[0].id : null;
              const nextId = visible.length > 0 ? visible[0].id : null;
              if (nextId !== previousId) setFailed(false);
              queueRef.current = visible;
              setQueue(visible);
            }
          }
        } catch (error) {
          // Page may be disconnected; the Host falls back on its own.
        }
        if (alive) timer = window.setTimeout(poll, POLL_MS);
      };
      poll();
      return () => {
        alive = false;
        aliveRef.current = false;
        window.clearTimeout(timer);
      };
    }, []);

    const answer = React.useCallback(async (action) => {
      if (busy || busyRef.current) return;
      const cur = currentRef.current;
      if (cur === null || cur === undefined) return;
      busyRef.current = true;
      setBusy(true);
      setFailed(false);
      if (action === 'fallback-sticky') muteFor(cur.sessionId || '', MUTE_MS);
      let accepted = false;
      try {
        accepted = await submit(cur.id, action);
      } finally {
        busyRef.current = false;
      }
      if (!aliveRef.current) return;
      setBusy(false);
      if (accepted) {
        const next = queueRef.current.filter((item) => item.id !== cur.id);
        queueRef.current = next;
        setQueue(next);
      } else {
        // Keep the dialog: the Host may still be waiting (or the ask already
        // expired, in which case the next poll clears it).
        setFailed(true);
      }
    }, [busy]);

    const currentId = current === null ? null : current.id;
    React.useEffect(() => {
      if (currentId === null) return undefined;
      const onKeyDown = (event) => {
        if (busy) return;
        if (event.key !== 'Escape') return;
        event.preventDefault();
        answer('cancel');
      };
      window.addEventListener('keydown', onKeyDown);
      return () => window.removeEventListener('keydown', onKeyDown);
    }, [currentId, answer, busy]);

    if (current === null) return null;

    const more = queue.length > 1 ? '（另有 ' + (queue.length - 1) + ' 个待处理）' : '';
    return h('div', {
      className: 'nuaa-ask-root',
      role: 'dialog',
      'aria-modal': 'true',
      'aria-label': 'NUAA 网关不可用',
    }, [
      h('style', { key: 'style' }, CSS),
      h('section', { key: 'card', className: 'nuaa-ask-card' }, [
        h('h2', { key: 'title', className: 'nuaa-ask-title' }, 'NUAA 网关不可用'),
        h('p', { key: 'detail', className: 'nuaa-ask-detail' }, String(current.detail ?? '请求失败')),
        h('p', {
          key: 'hint',
          className: 'nuaa-ask-hint',
        }, '是否改用 DeepSeek 官方继续本次回答？官方通道会消耗你本机配置的 DeepSeek 额度。'),
        h('div', { key: 'actions', className: 'nuaa-ask-actions' }, [
          h('button', {
            key: 'cancel',
            type: 'button',
            className: 'nuaa-ask-btn',
            disabled: busy,
            onClick: () => answer('cancel'),
          }, '取消本次回答'),
          h('button', {
            key: 'sticky',
            type: 'button',
            className: 'nuaa-ask-btn',
            disabled: busy,
            onClick: () => answer('fallback-sticky'),
          }, '改用官方（30 分钟内不再问）'),
          h('button', {
            key: 'fallback',
            type: 'button',
            className: 'nuaa-ask-btn nuaa-ask-primary',
            disabled: busy,
            onClick: () => answer('fallback'),
          }, '改用官方继续'),
        ]),
        failed
          ? h('p', { key: 'fail', className: 'nuaa-ask-fail' }, '提交失败，请再点一次。')
          : null,
        h('p', {
          key: 'foot',
          className: 'nuaa-ask-foot',
        }, '网关遇到可恢复失败会先在原路由重试；若是 483 且校内探测正常，会按 1.5s / 3s / 6s 再试几轮' +
          '（刚连上 EasyConnect 时解析要过一会儿才一致）。仍未成功才弹窗；60 秒未选择将自动改用官方，' +
          '页面未连接时 3 秒后自动改用官方。' + more),
      ]),
    ]);
  }
  return FallbackGate;
}

module.exports = { createFallbackGate };
