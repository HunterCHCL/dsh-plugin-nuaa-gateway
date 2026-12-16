/** Pending fallback decisions: one entry per ask id, with per-ask timers. */
import { ASK_ANSWER_MS, ASK_UNCLAIMED_MS, STICKY_MS } from './constants.js';
import { state } from './state.js';

/**
 * Publish one fallback decision and wait for the page's answer.
 *
 * The answer is a race between the page (GET claims the ask, POST answers it),
 * the unclaimed timer (3s) and, once the ask is at the head of the queue, the
 * answer timer (60s). An AbortSignal resolves 'abort' when the caller cancels.
 * @param detail - the primary failure summary shown in the dialog.
 * @param sessionKey - the owning session id, or '' when unavailable.
 * @param signal - optional AbortSignal from the generation options.
 * @returns {Promise<'fallback' | 'cancel' | 'auto' | 'abort'>}
 */
export function requestFallbackDecision(detail, sessionKey, signal) {
  if (signal !== undefined && signal !== null && signal.aborted === true) return Promise.resolve('abort');
  return new Promise((resolve) => {
    const id = 'nuaa-ask-' + Date.now().toString(36) + '-' + (++state.askSeq);
    let timer;
    let claimed = false;
    let settled = false;
    const abortListener = () => settle('abort');
    const settle = (action) => {
      if (settled) return;
      settled = true;
      if (state.pendingAsks.get(id) === entry) state.pendingAsks.delete(id);
      clearTimeout(timer);
      timer = undefined;
      if (signal !== undefined && signal !== null) signal.removeEventListener('abort', abortListener);
      // The next queued ask only starts its 60s answer timer when it reaches
      // the head, not when the first page GET listed it.
      const next = state.pendingAsks.values().next().value;
      if (next !== undefined && typeof next.promote === 'function') next.promote();
      resolve(action);
    };
    const promote = () => {
      if (settled || !claimed || timer !== undefined) return;
      timer = setTimeout(() => settle('auto'), ASK_ANSWER_MS);
    };
    const claim = () => {
      if (claimed || settled) return;
      claimed = true;
      clearTimeout(timer);
      timer = undefined;
      const front = state.pendingAsks.values().next().value;
      if (front === entry) promote();
    };
    const entry = {
      id,
      detail,
      sessionKey,
      claim,
      promote,
      settle,
      isClaimed: () => claimed,
      hasTimer: () => timer !== undefined,
    };
    state.pendingAsks.set(id, entry);
    timer = setTimeout(() => settle('auto'), ASK_UNCLAIMED_MS);
    if (signal !== undefined && signal !== null) signal.addEventListener('abort', abortListener, { once: true });
  });
}

/**
 * Snapshots of all pending decisions. A GET claims every pending entry (so a
 * page that is open stops the 3s unclaimed fallback), but only the oldest
 * un-settled ask gets the 60s answer timer; later ones are promoted when the
 * ask ahead of them settles.
 */
export function pendingAskViews() {
  const views = [];
  for (const ask of state.pendingAsks.values()) {
    ask.claim();
    views.push({ id: ask.id, detail: ask.detail, sessionId: ask.sessionKey });
  }
  return views;
}

/**
 * Settle exactly the ask named by the page.
 * @returns true when the id matched a pending ask, false when stale.
 */
export function settleAsk(id, action) {
  const ask = state.pendingAsks.get(id);
  if (ask === undefined) return false;
  if (action === 'fallback-sticky' && ask.sessionKey !== '') {
    state.stickyFallback.set(ask.sessionKey, Date.now() + STICKY_MS);
  }
  ask.settle(action === 'cancel' ? 'cancel' : 'fallback');
  return true;
}

/** Test-only snapshot of queue timer state. */
export function pendingAskTimerState() {
  return [...state.pendingAsks.values()].map((ask) => ({
    id: ask.id,
    sessionId: ask.sessionKey,
    claimed: ask.isClaimed(),
    hasTimer: ask.hasTimer(),
  }));
}
