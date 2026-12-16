/** Module-level runtime state shared by the Host feature modules. */

export const state = {
  /** Most recent fallback decision in this process, or '' when none happened. */
  lastFallback: '',
  /** Monotonic id source for one pending decision. */
  askSeq: 0,
  /** Pending decisions keyed by ask id; never a single global slot. */
  pendingAsks: new Map(),
  /** Sessions whose user chose "use official, do not ask again", until they expire. */
  stickyFallback: new Map(),
  /** Cached probe result: { at, value }, or an empty value before the first probe. */
  campusCache: { at: 0, value: null },
  /** Cached quota result, kept separately from the campus verdict. */
  quotaCache: { at: 0, scope: '', value: null },
};

/** Remember one fallback decision for the health report. */
export function recordFallback(detail, outcome) {
  state.lastFallback = new Date().toISOString() + ' ' + detail + ' → deepseek-official/deepseek-flash (' + outcome + ')';
}

/** Human-readable state of the "do not ask again" memory. */
export function stickySnapshot() {
  const now = Date.now();
  let active = 0;
  let longest = 0;
  for (const [key, until] of state.stickyFallback) {
    if (until <= now) {
      state.stickyFallback.delete(key);
      continue;
    }
    active += 1;
    longest = Math.max(longest, until - now);
  }
  if (active === 0) return '无';
  return active + ' 个会话静默中（最长剩余 ' + Math.ceil(longest / 60000) + ' 分钟）';
}

/** Reset all runtime state; intended for tests and reload-safe fixtures. */
export function resetState() {
  state.lastFallback = '';
  state.askSeq = 0;
  state.pendingAsks = new Map();
  state.stickyFallback = new Map();
  state.campusCache = { at: 0, value: null };
  state.quotaCache = { at: 0, scope: '', value: null };
}
