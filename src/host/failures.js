/** Failure classification and human-readable descriptions (pure helpers). */
import { RETRYABLE_CODES, SELF_HEALING_CODES } from './constants.js';

/** Human-readable failure detail. */
export function failureDetail(failure) {
  if (failure === undefined || failure === null) return 'UNKNOWN';
  const code = typeof failure.code === 'string' ? failure.code : 'ERROR';
  return failure.status === undefined || failure.status === null
    ? code
    : code + ' ' + String(failure.status);
}

/**
 * Whether this failure is NUAA's off-campus block page (HTTP 483 / 访问被禁止).
 * The gateway answers 483 with an HTML page instead of a JSON error, so the
 * status alone is the reliable signal; the text check covers wrapped bodies.
 */
export function isCampusBlock(failure) {
  if (failure === null || typeof failure !== 'object') return false;
  if (failure.status === 483) return true;
  const message = typeof failure.message === 'string' ? failure.message : '';
  return message.includes('访问被禁止') || message.includes('仅限校内访问');
}

/** Whether a failure is worth retrying on the same route. */
export function isRetryable(failure) {
  // The off-campus block is a policy answer, not a blip: retrying cannot help.
  if (isCampusBlock(failure)) return false;
  const code = failure !== null && typeof failure === 'object' && typeof failure.code === 'string'
    ? failure.code.toUpperCase()
    : '';
  if (code === '') {
    // Numeric statuses without a code: 408/429/5xx are transient; other 4xx are terminal.
    const status = failure !== null && typeof failure === 'object' && typeof failure.status === 'number'
      ? failure.status
      : undefined;
    return status === undefined || status === 408 || status === 429 || status >= 500;
  }
  return RETRYABLE_CODES.has(code);
}

/** Whether DSH itself owns recovery for this failure code. */
export function isSelfHealingFailure(failure) {
  if (failure === null || typeof failure !== 'object') return false;
  return typeof failure.code === 'string' && SELF_HEALING_CODES.has(failure.code.toUpperCase());
}

/** Collapse a provider message to one short line (block pages can be huge HTML). */
export function shortMessage(text) {
  const plain = String(text ?? '')
    .replace(/<[^>]*>/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
  return plain.length > 160 ? plain.slice(0, 160) + '…' : plain;
}

/** One readable line explaining a failure, with the campus block called out. */
export function explainFailure(failure) {
  if (isCampusBlock(failure)) {
    return '仅限校内访问（HTTP 483）：网关拒绝了这次请求的来源地址。' +
      '常见原因是刚连上 EasyConnect、隧道还在生效，而系统解析器仍把网关域名指向公网地址；' +
      '这种情况通常几十秒内自愈。可调用 nuaa_campus_diag 查看三条解析路径是否一致';
  }
  const detail = failureDetail(failure);
  const message = shortMessage(failure?.message ?? 'request failed');
  return message === '' ? detail : detail + ': ' + message;
}
