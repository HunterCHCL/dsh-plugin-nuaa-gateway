/** The llm/stream guard: bounded primary retries, ask the page, fallback. */
import {
  FALLBACK_ATTEMPTS,
  FALLBACK_PROVIDER,
  FALLBACK_MODEL,
  FALLBACK_RETRY_DELAY_MS,
  PRIMARY_ATTEMPTS,
  PRIMARY_RETRY_DELAYS_MS,
  RETRY,
  SPURIOUS_BLOCK_DELAYS_MS,
} from './constants.js';
import { state, recordFallback } from './state.js';
import { explainFailure, isCampusBlock, isRetryable, isSelfHealingFailure } from './failures.js';
import {
  declaredToolCallIds, fallbackOptionsFor, isHistoryRejection, keepsToolResult, textOnlyMessages,
} from './projection.js';
import { requestFallbackDecision } from './ask.js';
import { confirmOffCampus } from './probes.js';
import { abortedChunk, abortableDelay, isAborted } from './abort.js';

/**
 * Consume one attempt, passing its chunks through.
 * @param stream - one async iterable of StreamChunk
 * @param onFinish - optional observer called for every terminal finish chunk
 * @returns the failure when the attempt died before emitting anything, else undefined.
 */
export async function* attemptOnce(stream, onFinish) {
  let emitted = false;
  try {
    for await (const chunk of stream) {
      if (chunk !== null && typeof chunk === 'object' && chunk.type === 'finish') {
        const reason = chunk.reason;
        if (typeof onFinish === 'function') onFinish(chunk);
        if (reason !== undefined && reason !== null && reason.kind === 'error' && !emitted) {
          return reason.failure;
        }
        yield chunk;
        return undefined;
      }
      const type = chunk === null || typeof chunk !== 'object' ? undefined : chunk.type;
      if (type === 'text-delta' || type === 'reasoning-delta' ||
        type === 'tool-call-delta' || type === 'block-end') {
        emitted = true;
      }
      yield chunk;
    }
  } catch (error) {
    if (emitted) throw error;
    return { code: 'TRANSPORT', message: error instanceof Error ? error.message : String(error) };
  }
  if (emitted) {
    // A stream that emitted content and then ended without a terminal finish is
    // a protocol failure, not a successful completion. Surface it as such so
    // consumers see a terminal finish chunk rather than hanging state.
    const synthetic = {
      type: 'finish',
      reason: { kind: 'error', failure: { code: 'TRANSPORT', message: 'stream ended without finish' } },
    };
    if (typeof onFinish === 'function') onFinish(synthetic);
    yield synthetic;
    return undefined;
  }
  return { code: 'EMPTY_RESPONSE', message: 'primary route produced no chunks' };
}

/**
 * Wrap the primary route: retry one zero-output failure on a fresh connection,
 * and only then ask the page whether to leave the gateway for the official one.
 * deps is an optional test seam for confirmOffCampus/delay/requestFallbackDecision.
 */
export async function* withFallback(ctx, options, next, deps = {}) {
  const delay = typeof deps.delay === 'function' ? deps.delay : abortableDelay;
  const confirm = typeof deps.confirmOffCampus === 'function' ? deps.confirmOffCampus : confirmOffCampus;
  const ask = typeof deps.requestFallbackDecision === 'function' ? deps.requestFallbackDecision : requestFallbackDecision;
  const signal = options?.signal;
  let failure;
  let attempts = 0;

  for (let attempt = 0; attempt < PRIMARY_ATTEMPTS; attempt += 1) {
    attempts = attempt + 1;
    const stream = attempt === 0 ? next() : ctx.llm.stream({ ...options, [RETRY]: true });
    failure = yield* attemptOnce(stream);
    if (failure === undefined) return;
    if (isAborted(signal)) {
      yield abortedChunk(failure);
      return;
    }
    if (!isRetryable(failure) || attempt === PRIMARY_ATTEMPTS - 1) break;
    await delay(PRIMARY_RETRY_DELAYS_MS[Math.min(attempt, PRIMARY_RETRY_DELAYS_MS.length - 1)], signal);
    if (isAborted(signal)) {
      yield abortedChunk(failure);
      return;
    }
  }

  if (failure !== undefined && isSelfHealingFailure(failure)) {
    // DSH's compaction/image-offload listeners own these request-shape verdicts;
    // do not turn a self-healing request into a fallback question.
    yield { type: 'finish', reason: { kind: 'error', failure } };
    return;
  }

  // The failure summary (may be re-derived after the campus re-check below).
  const sessionKey = options.sessionId === undefined || options.sessionId === null
    ? ''
    : String(options.sessionId);

  // A 483 from the model call and an unreachable campus are not the same thing.
  if (isCampusBlock(failure)) {
    const confirmed = await confirm();
    if (isAborted(signal)) {
      yield abortedChunk(failure);
      return;
    }
    if (!confirmed) {
      for (let attempt = 0; attempt < SPURIOUS_BLOCK_DELAYS_MS.length; attempt += 1) {
        recordFallback(explainFailure(failure), 'campus-reachable-retry');
        await delay(SPURIOUS_BLOCK_DELAYS_MS[attempt], signal);
        if (isAborted(signal)) {
          yield abortedChunk(failure);
          return;
        }
        failure = yield* attemptOnce(ctx.llm.stream({ ...options, [RETRY]: true }));
        if (failure === undefined) return;
        attempts += 1;
        if (!isCampusBlock(failure)) break;
        if (await confirm()) break;
        if (isAborted(signal)) {
          yield abortedChunk(failure);
          return;
        }
      }
    }
  }

  if (isAborted(signal)) {
    yield abortedChunk(failure);
    return;
  }
  if (isSelfHealingFailure(failure)) {
    yield { type: 'finish', reason: { kind: 'error', failure } };
    return;
  }

  const detail = explainFailure(failure) + ' · 尝试 ' + attempts + ' 次';
  const stickyUntil = sessionKey === '' ? 0 : (state.stickyFallback.get(sessionKey) ?? 0);
  if (stickyUntil !== 0 && stickyUntil <= Date.now()) state.stickyFallback.delete(sessionKey);
  const sticky = stickyUntil > Date.now();
  // Ask the page before leaving the gateway. A cancelled decision ends the turn
  // with an explicit error instead of silently spending official quota.
  const decision = sticky ? 'fallback' : await ask(detail, sessionKey, signal);
  if (decision === 'abort' || isAborted(signal)) {
    yield abortedChunk(failure);
    return;
  }
  if (decision === 'cancel') {
    recordFallback(detail, 'declined');
    yield {
      type: 'finish',
      reason: {
        kind: 'error',
        failure: {
          code: 'NUAA_FALLBACK_DECLINED',
          message: 'NUAA 网关失败（' + detail + '），已按你的选择取消本次回答。',
        },
      },
    };
    return;
  }
  const fallbackOptions = fallbackOptionsFor(options, detail);
  recordFallback(detail, sticky ? 'auto(sticky)' : decision === 'fallback' ? 'running' : 'auto');

  // The official route gets its own small retry budget. A history rejection is
  // rebuilt text-only first; other retryable failures use the short backoff.
  let fallbackFailure;
  let fallbackOptionsNow = fallbackOptions;
  try {
    for (let attempt = 0; attempt < FALLBACK_ATTEMPTS; attempt += 1) {
      let lastFinish;
      fallbackFailure = yield* attemptOnce(
        ctx.llm.stream(fallbackOptionsNow),
        (chunk) => { lastFinish = chunk; },
      );
      if (fallbackFailure === undefined) {
        const finishKind = lastFinish?.reason?.kind;
        recordFallback(detail, finishKind === 'error' || finishKind === 'aborted' ? 'failed' : 'ok');
        return;
      }
      if (isAborted(signal)) {
        recordFallback(detail, 'aborted');
        yield abortedChunk(fallbackFailure);
        return;
      }
      if (isHistoryRejection(fallbackFailure) && attempt === 0) {
        fallbackOptionsNow = {
          ...fallbackOptionsNow,
          messages: textOnlyMessages(fallbackOptionsNow.messages),
        };
        await delay(FALLBACK_RETRY_DELAY_MS, signal);
        if (isAborted(signal)) {
          recordFallback(detail, 'aborted');
          yield abortedChunk(fallbackFailure);
          return;
        }
        continue;
      }
      if (!isRetryable(fallbackFailure) || attempt === FALLBACK_ATTEMPTS - 1) break;
      await delay(FALLBACK_RETRY_DELAY_MS, signal);
      if (isAborted(signal)) {
        recordFallback(detail, 'aborted');
        yield abortedChunk(fallbackFailure);
        return;
      }
    }
  } catch (error) {
    // Content already reached the caller; retrying would duplicate it.
    recordFallback(detail, 'failed');
    throw error;
  }
  recordFallback(detail, 'failed');
  yield {
    type: 'finish',
    reason: {
      kind: 'error',
      failure: {
        code: 'FALLBACK_FAILED',
        message: 'NUAA 失败（' + detail + '），回退 ' + FALLBACK_PROVIDER + '/' +
          FALLBACK_MODEL + ' 也失败：' + explainFailure(fallbackFailure),
      },
    },
  };
}

export { declaredToolCallIds, keepsToolResult };
