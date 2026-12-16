/** Abort-aware helpers shared by retry waits and tools. */

/** Build a failure that DSH's aborted finish reason can carry. */
export function abortedFailure(failure) {
  return {
    code: 'ABORTED',
    message: failure !== null && typeof failure === 'object' && typeof failure.message === 'string' && failure.message !== ''
      ? failure.message
      : 'request aborted',
  };
}

/** Build the terminal aborted chunk for a request the caller cancelled. */
export function abortedChunk(failure) {
  return { type: 'finish', reason: { kind: 'aborted', failure: abortedFailure(failure) } };
}

/** Whether a signal is present and aborted. */
export function isAborted(signal) {
  return signal !== null && signal !== undefined && signal.aborted === true;
}

/**
 * Sleep for ms, but resolve immediately when the caller aborts.
 * @param ms - milliseconds to wait
 * @param signal - optional AbortSignal
 */
export function abortableDelay(ms, signal) {
  return new Promise((resolve) => {
    if (isAborted(signal)) {
      resolve();
      return;
    }
    let timer;
    const onAbort = () => {
      clearTimeout(timer);
      resolve();
    };
    timer = setTimeout(() => {
      if (signal !== undefined && signal !== null) signal.removeEventListener('abort', onAbort);
      resolve();
    }, ms);
    if (signal !== undefined && signal !== null) signal.addEventListener('abort', onAbort, { once: true });
  });
}


/**
 * Race a promise against an AbortSignal. The underlying promise is left to
 * settle harmlessly; its rejection is handled by this wrapper.
 * @param promise - work that cannot itself be cancelled
 * @param signal - optional AbortSignal
 */
export function abortable(promise, signal) {
  if (signal === undefined || signal === null) return Promise.resolve(promise);
  if (signal.aborted === true) {
    const error = new Error('aborted');
    error.code = 'ABORTED';
    error.name = 'AbortError';
    return Promise.reject(error);
  }
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      const error = new Error('aborted');
      error.code = 'ABORTED';
      error.name = 'AbortError';
      reject(error);
    };
    signal.addEventListener('abort', onAbort, { once: true });
    Promise.resolve(promise).then((value) => {
      signal.removeEventListener('abort', onAbort);
      resolve(value);
    }, (error) => {
      signal.removeEventListener('abort', onAbort);
      reject(error);
    });
  });
}

/**
 * Race a promise against a timeout. Used to bound DNS queries and probes that
 * carry no timeout of their own; the underlying promise is left to settle
 * harmlessly (same contract as abortable). The timer is cleared as soon as the
 * promise settles, so a successful query never keeps the process alive.
 * @param promise - work that cannot itself be cancelled
 * @param ms - timeout in milliseconds; a non-positive or non-finite value disables it
 * @param code - error code carried by the timeout rejection
 */
export function raceTimeout(promise, ms, code = 'TIMEOUT') {
  if (!Number.isFinite(ms) || ms <= 0) return Promise.resolve(promise);
  return new Promise((resolve, reject) => {
    let settled = false;
    const timer = setTimeout(() => {
      if (settled) return;
      settled = true;
      const error = new Error('timeout after ' + String(ms) + 'ms');
      error.code = code;
      error.name = 'TimeoutError';
      reject(error);
    }, ms);
    Promise.resolve(promise).then((value) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      resolve(value);
    }, (error) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      reject(error);
    });
  });
}
