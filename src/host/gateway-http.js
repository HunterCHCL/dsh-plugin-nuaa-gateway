/**
 * Shared low-level HTTP JSON transport for NUAA gateway side queries.
 *
 * One request = one bounded JSON response. The helper owns the parts that
 * must never drift between /v1/me, /v1/models and /v1/tools/*:
 *   - a wall-clock timeout (socket timeout only measures idle time);
 *   - AbortSignal cancellation before and during the request;
 *   - a response-body byte limit, settling BEFORE destroying the stream so
 *     the later error/aborted events cannot rewrite RESPONSE_TOO_LARGE;
 *   - redaction of bearer credentials from every message it returns.
 *
 * The API key is only placed in the Authorization header of the outgoing
 * request; it is never logged, returned, or included in the result object.
 */
import http from 'node:http';
import https from 'node:https';

/** Fallback defaults; callers normally pass their own bounded values. */
const DEFAULT_TIMEOUT_MS = 30000;
const DEFAULT_MAX_BYTES = 16 * 1024 * 1024;

/**
 * Remove gateway keys and bearer tokens from text before it leaves the Host.
 * @param {unknown} text
 * @param {string[]} [secrets] - exact credential strings to scrub as well.
 * @returns {string}
 */
export function redactSecrets(text, secrets = []) {
  let output = String(text ?? '')
    .replace(/\bsk-[A-Za-z0-9_-]{4,}/g, 'sk-***')
    .replace(/Bearer\s+[A-Za-z0-9._~+/=-]+/gi, 'Bearer ***');
  if (Array.isArray(secrets)) {
    for (const secret of secrets) {
      if (typeof secret === 'string' && secret.length >= 4) {
        output = output.split(secret).join('***');
      }
    }
  }
  return output;
}

function positiveNumber(value, fallback) {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : fallback;
}

/**
 * Perform one bounded HTTP(S) request and parse a JSON body.
 *
 * @param {object} options
 * @param {URL} options.url - already validated http(s) target
 * @param {string} [options.method]
 * @param {Record<string, string>} [options.headers]
 * @param {string | Buffer} [options.body]
 * @param {number} [options.timeoutMs] - wall-clock limit for the whole call
 * @param {number} [options.maxBytes] - response-body byte limit
 * @param {AbortSignal} [options.signal]
 * @param {string[]} [options.secrets] - additional exact strings to redact
 * @returns {Promise<object>} `{ ok: true, status, text, json }` or
 *   `{ ok: false, kind, error, ... }` where `kind` is one of
 *   `aborted | timeout | too_large | http | bad_json | response_error |
 *   response_aborted | network | request_error`.
 */
export function requestGatewayJson(options = {}) {
  const {
    url, method = 'GET', headers = {}, body, signal, secrets = [],
  } = options;
  const timeoutMs = positiveNumber(options.timeoutMs, DEFAULT_TIMEOUT_MS);
  const maxBytes = positiveNumber(options.maxBytes, DEFAULT_MAX_BYTES);
  const redact = (text) => redactSecrets(text, secrets);

  return new Promise((resolve) => {
    let settled = false;
    let request;
    let timer = null;
    const finish = (value) => {
      if (settled) return;
      settled = true;
      if (timer !== null) clearTimeout(timer);
      if (signal !== undefined && signal !== null && typeof signal.removeEventListener === 'function') {
        signal.removeEventListener('abort', onAbort);
      }
      resolve(value);
    };
    const onAbort = () => {
      finish({ ok: false, kind: 'aborted', error: 'ABORTED' });
      if (request !== undefined) request.destroy();
    };
    if (signal !== undefined && signal !== null && signal.aborted === true) {
      finish({ ok: false, kind: 'aborted', error: 'ABORTED' });
      return;
    }
    try {
      const transport = url.protocol === 'http:' ? http : https;
      request = transport.request({
        hostname: url.hostname,
        ...(url.port === '' ? {} : { port: Number(url.port) }),
        path: url.pathname + url.search,
        method,
        family: 4,
        timeout: timeoutMs,
        headers,
      }, (response) => {
        let text = '';
        let bytes = 0;
        response.setEncoding('utf8');
        response.on('data', (chunk) => {
          if (settled) return;
          bytes += Buffer.byteLength(chunk);
          if (bytes > maxBytes) {
            // Settle first: destroying the response emits error/aborted, which
            // must not overwrite the size-limit verdict with a network error.
            finish({
              ok: false,
              kind: 'too_large',
              error: 'RESPONSE_TOO_LARGE',
              limit: maxBytes,
              message: '网关响应超过 ' + String(maxBytes) + ' 字节上限',
            });
            response.destroy();
            return;
          }
          text += chunk;
        });
        response.on('error', () => finish({
          ok: false,
          kind: 'response_error',
          error: 'RESPONSE_ERROR',
          message: '读取网关响应失败',
        }));
        response.on('aborted', () => finish({
          ok: false,
          kind: 'response_aborted',
          error: 'RESPONSE_ABORTED',
          message: '网关响应被中断',
        }));
        response.on('end', () => {
          if (settled) return;
          const status = typeof response.statusCode === 'number' ? response.statusCode : 0;
          if (status !== 200) {
            finish({
              ok: false,
              status,
              kind: 'http',
              error: 'HTTP ' + String(status),
              text: redact(text),
            });
            return;
          }
          let json;
          try {
            json = JSON.parse(text);
          } catch (error) {
            finish({ ok: false, status, kind: 'bad_json', error: 'BAD_JSON' });
            return;
          }
          finish({ ok: true, status, text, json });
        });
      });
    } catch (error) {
      const message = redact(error instanceof Error ? (error.code ?? error.message) : String(error));
      finish({ ok: false, kind: 'request_error', error: message, message });
      return;
    }
    request.on('timeout', () => {
      finish({ ok: false, kind: 'timeout', error: 'TIMEOUT', timeoutMs });
      request.destroy();
    });
    request.on('error', (error) => {
      const code = error !== null && error !== undefined && typeof error.code === 'string' ? error.code : '';
      const message = redact(error instanceof Error ? error.message : String(error));
      finish({
        ok: false,
        kind: 'network',
        error: code === '' ? message : code,
        code,
        message,
      });
    });
    // Wall-clock bound: socket timeout only measures idle time, so a server
    // that trickles bytes could otherwise keep the call open indefinitely.
    timer = setTimeout(() => {
      finish({ ok: false, kind: 'timeout', error: 'TIMEOUT', timeoutMs });
      if (request !== undefined) request.destroy();
    }, timeoutMs);
    if (signal !== undefined && signal !== null && typeof signal.addEventListener === 'function') {
      signal.addEventListener('abort', onAbort, { once: true });
    }
    if (body === undefined) request.end();
    else request.end(body);
  });
}
