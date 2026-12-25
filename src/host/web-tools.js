/**
 * 智小航开放工具（`/v1/tools/*`）的调用封装与响应规范化。
 *
 * 四个端点共用网关地址与网关密钥，但各自独立计费，响应里的 `cost` 原样
 * 透出、不在本地换算单位。HTTP 细节集中在这里：超时、响应体上限、取消、
 * 状态码分类，以及把网关的 `{ error }` 转成可读的 `hint`。
 *
 * 网关文档（2026-12-23）：`/v1/tools/web-search`、`/v1/tools/web-fetch`、
 * `/v1/tools/web-deep-search`、`/v1/tools/ai-detection`。
 */
import { DEFAULT_KEY_ENV } from './constants.js';
import { redactSecrets, requestGatewayJson } from './gateway-http.js';
import { gatewayBase, resolveGatewayKey } from './quota.js';

/** 四个端点在 /v1/tools/ 下的路径段。 */
export const WEB_TOOL_PATHS = Object.freeze({
  search: 'web-search',
  fetch: 'web-fetch',
  deepSearch: 'web-deep-search',
  aiDetect: 'ai-detection',
});

/** 联网搜索默认返回条数与允许范围（网关文档：1–10，默认 8）。 */
export const WEB_SEARCH_COUNT_DEFAULT = 8;
export const WEB_SEARCH_COUNT_MIN = 1;
export const WEB_SEARCH_COUNT_MAX = 10;
/** 深度搜索先搜索再抓取的默认条数（网关文档：1–10，默认 5）。 */
export const WEB_DEEP_SEARCH_COUNT_DEFAULT = 5;
/** 搜索摘要与深度搜索正文渲染时的截断长度，避免单条结果占满上下文。 */
export const WEB_SEARCH_SNIPPET_RENDER_CHARS = 500;
export const WEB_DEEP_SEARCH_CONTENT_RENDER_CHARS = 4000;
/** 网页抓取默认与最大返回字符数（网关单页正文上限约 20 万字符）。 */
export const WEB_FETCH_DEFAULT_MAX_CHARS = 30000;
export const WEB_FETCH_MAX_CHARS = 200000;
export const WEB_FETCH_MIN_CHARS = 1000;
/** 各端点的客户端超时。深度搜索逐页抓取，网关文档建议客户端设 90 秒以上。 */
export const WEB_SEARCH_TIMEOUT_MS = 30000;
export const WEB_FETCH_TIMEOUT_MS = 40000;
export const WEB_DEEP_SEARCH_TIMEOUT_MS = 120000;
export const AI_DETECT_TIMEOUT_MS = 30000;
/** 单个工具响应体的上限，超过即中止读取。 */
export const WEB_TOOL_MAX_RESPONSE_BYTES = 16 * 1024 * 1024;
/** 网关允许的搜索类别与时间范围。 */
export const WEB_SEARCH_CATEGORIES = Object.freeze(['general', 'it', 'science', 'q&a', 'repos', 'packages']);
export const WEB_SEARCH_TIME_RANGES = Object.freeze(['day', 'week', 'month', 'year']);

/** 取本次请求使用的密钥环境变量名（仅用于报错提示）。 */
function keyEnvName(config) {
  return config !== null && config !== undefined && typeof config === 'object' &&
    typeof config.apiKeyEnv === 'string' && config.apiKeyEnv.trim() !== ''
    ? config.apiKeyEnv.trim()
    : DEFAULT_KEY_ENV;
}

/**
 * 拼出 `/v1/tools/<path>` 的目标 URL。
 * @param config - 插件行配置（可覆盖 baseURL）。
 * @param toolPath - `web-search` / `web-fetch` / `web-deep-search` / `ai-detection`。
 * @returns 解析成功的 URL；协议不是 http(s) 或无法解析时为 null。
 */
export function gatewayToolsUrl(config, toolPath) {
  let target;
  try {
    target = new URL(gatewayBase(config) + '/tools/' + toolPath);
  } catch (error) {
    return null;
  }
  if (target.protocol !== 'http:' && target.protocol !== 'https:') return null;
  return target;
}

/**
 * 把非 200 的网关响应归类成错误码与处置建议。
 *
 * 403 有两种来源：一类是校园网的「仅限校内访问」拦截页（无 JSON error，
 * 正文含 访问被禁止 / 仅限校内访问），另一类是平台算力策略拒绝了这个 Key。
 * 两者处置方式不同，按正文区分。
 * @param status - HTTP 状态码。
 * @param bodyText - 已读取的响应正文（JSON 或 HTML 错误页）。
 * @param keyEnv - 本次请求使用的密钥环境变量名（仅用于 401 提示）。
 * @returns `{ error, hint, detail? }`。
 */
export function classifyToolStatus(status, bodyText, keyEnv = DEFAULT_KEY_ENV) {
  const text = typeof bodyText === 'string' ? bodyText : '';
  let detail = '';
  try {
    const parsed = JSON.parse(text);
    if (parsed !== null && typeof parsed === 'object' && typeof parsed.error === 'string') {
      detail = redactSecrets(parsed.error.trim().slice(0, 300));
    }
  } catch (error) {
    detail = '';
  }
  const suffix = detail === '' ? '' : '（网关：' + detail + '）';
  let error = 'HTTP_ERROR';
  let hint = '网关返回 HTTP ' + String(status);
  if (status === 401) {
    error = 'AUTH_INVALID';
    hint = '密钥无效或已过期，请更新 ' + keyEnv;
  } else if (status === 403) {
    if (/仅限校内访问|访问被禁止|校外请通过/.test(text)) {
      error = 'CAMPUS_ONLY';
      hint = '网关返回 403：该工具仅限校内访问（当前出口可能被识别为校外，VPN 出口也可能被拒）。确认校园网状态后重试';
    } else {
      error = 'FORBIDDEN';
      hint = '网关返回 403：该 Key 无权调用此工具（可能被平台算力策略关闭或设了白名单）';
    }
  } else if (status === 429) {
    error = 'RATE_LIMITED';
    hint = '请求过于频繁，被网关限流，稍后再试';
  } else if (status === 404) {
    error = 'NOT_FOUND';
    hint = '网关没有这个工具端点（/v1/tools/*），接口可能已变更';
  } else if (status === 415) {
    error = 'UNSUPPORTED_TYPE';
    hint = '目标内容类型不受支持：网页抓取只接受 text/plain 或 HTML/XML';
  } else if (status >= 500) {
    error = 'GATEWAY_DOWN';
    hint = '网关或上游异常（HTTP ' + String(status) + '），可稍后重试';
  }
  return {
    error,
    hint: hint + suffix,
    ...(detail === '' ? {} : { detail }),
  };
}

/**
 * 一次带密钥的 `POST /v1/tools/<path>`。密钥由 `resolveGatewayKey` 解析
 * （config.apiKey → 凭证服务 → 环境变量），永远不写进返回值。
 * @param ctx - DSH 上下文（用于取凭证服务）。
 * @param config - 插件行配置。
 * @param toolPath - 工具路径段。
 * @param payload - 请求 JSON 体。
 * @param deps - `{ signal?, timeoutMs?, maxBytes? }`。
 * @returns `{ ok: true, status, payload, ms }` 或 `{ ok: false, error, hint, status?, detail?, ms }`
 */
export async function callGatewayTool(ctx, config, toolPath, payload, deps = {}) {
  const started = Date.now();
  const signal = deps.signal;
  if (signal !== undefined && signal !== null && signal.aborted === true) {
    return { ok: false, error: 'ABORTED', hint: '已取消。', ms: 0 };
  }
  let key = '';
  try {
    key = await resolveGatewayKey(ctx, config);
  } catch (error) {
    key = '';
  }
  if (signal !== undefined && signal !== null && signal.aborted === true) {
    return { ok: false, error: 'ABORTED', hint: '已取消。', ms: Date.now() - started };
  }
  if (key === '') {
    return {
      ok: false,
      error: 'NO_KEY',
      hint: '未配置网关密钥：设置环境变量 ' + keyEnvName(config),
      ms: Date.now() - started,
    };
  }
  const target = gatewayToolsUrl(config, toolPath);
  if (target === null) {
    return {
      ok: false,
      error: 'BAD_BASE_URL',
      hint: 'baseURL 无法解析：' + gatewayBase(config),
      ms: Date.now() - started,
    };
  }
  const timeoutMs = typeof deps.timeoutMs === 'number' && Number.isFinite(deps.timeoutMs) && deps.timeoutMs > 0
    ? deps.timeoutMs : 30000;
  const maxBytes = typeof deps.maxBytes === 'number' && Number.isFinite(deps.maxBytes) && deps.maxBytes > 0
    ? deps.maxBytes : WEB_TOOL_MAX_RESPONSE_BYTES;
  const body = JSON.stringify(payload);
  const result = await requestGatewayJson({
    url: target,
    method: 'POST',
    headers: {
      authorization: 'Bearer ' + key,
      'content-type': 'application/json',
      'content-length': Buffer.byteLength(body),
      accept: 'application/json',
      'user-agent': 'dsh-nuaa-gateway-tools',
    },
    body,
    timeoutMs,
    maxBytes,
    signal,
    secrets: [key],
  });
  const ms = Date.now() - started;
  if (result.ok === true) return { ok: true, status: result.status, payload: result.json, ms };
  if (result.kind === 'aborted') return { ok: false, error: 'ABORTED', hint: '已取消。', ms };
  if (result.kind === 'timeout') {
    return { ok: false, error: 'TIMEOUT', hint: '网关 ' + String(timeoutMs) + ' ms 内没有响应', ms };
  }
  if (result.kind === 'too_large') {
    return {
      ok: false,
      error: 'RESPONSE_TOO_LARGE',
      hint: '网关响应超过 ' + String(result.limit ?? maxBytes) + ' 字节上限',
      ms,
    };
  }
  if (result.kind === 'http') {
    return { ok: false, status: result.status, ...classifyToolStatus(result.status, result.text, keyEnvName(config)), ms };
  }
  if (result.kind === 'bad_json') {
    return { ok: false, status: result.status, error: 'BAD_JSON', hint: '网关返回的不是 JSON', ms };
  }
  if (result.kind === 'request_error') {
    return { ok: false, error: 'NETWORK', hint: '请求构造失败：' + redactSecrets(result.message, [key]), ms };
  }
  if (result.kind === 'response_error') {
    return { ok: false, error: 'NETWORK', hint: '读取网关响应失败', ms };
  }
  if (result.kind === 'response_aborted') {
    return { ok: false, error: 'NETWORK', hint: '网关响应被中断', ms };
  }
  const code = typeof result.code === 'string' ? result.code : '';
  const hint = code === 'ECONNREFUSED' || code === 'ETIMEDOUT' || code === 'ENOTFOUND'
    ? '网关不可达：若在校外请连接校园网或启动 EasyConnect'
    : '请求失败：' + redactSecrets(result.message ?? '', [key]);
  return { ok: false, error: code === '' ? 'NETWORK' : code, hint, ms };
}

/** 把 count 收敛到 1–10 的整数；非有限数值按未提供处理，取 fallback。 */
export function sanitizeSearchCount(value, fallback) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return fallback;
  const truncated = Math.trunc(value);
  return Math.min(WEB_SEARCH_COUNT_MAX, Math.max(WEB_SEARCH_COUNT_MIN, truncated));
}

/** 把 web_fetch 的 maxChars 收敛到允许范围；非法值取默认。 */
export function sanitizeFetchMaxChars(value) {
  if (typeof value !== 'number' || !Number.isFinite(value)) return WEB_FETCH_DEFAULT_MAX_CHARS;
  return Math.min(WEB_FETCH_MAX_CHARS, Math.max(WEB_FETCH_MIN_CHARS, Math.trunc(value)));
}

/** 清洗域名/类别列表：只留非空字符串，去首尾空白且去重。 */
function cleanStringList(raw) {
  if (!Array.isArray(raw)) return undefined;
  const seen = new Set();
  const out = [];
  for (const item of raw) {
    if (typeof item !== 'string') continue;
    const trimmed = item.trim();
    if (trimmed === '' || seen.has(trimmed)) continue;
    seen.add(trimmed);
    out.push(trimmed);
  }
  return out;
}

/**
 * 校验并组装搜索类工具（web-search / web-deep-search）的请求体。
 * @param args - 模型传入的参数。
 * @param kind - 'search'（默认 8 条）或 'deep'（默认 5 条）。
 * @returns `{ ok: true, payload }` 或 `{ ok: false, error, hint }`。
 */
export function buildSearchRequest(args, kind = 'search') {
  const a = args !== null && args !== undefined && typeof args === 'object' ? args : {};
  const query = typeof a.query === 'string' ? a.query.trim() : '';
  if ([...query].length < 2) {
    return { ok: false, error: 'QUERY_TOO_SHORT', hint: '搜索词至少 2 个字符。' };
  }
  const allowed = cleanStringList(a.allowed_domains);
  const blocked = cleanStringList(a.blocked_domains);
  if ((allowed?.length ?? 0) > 0 && (blocked?.length ?? 0) > 0) {
    return { ok: false, error: 'DOMAIN_CONFLICT', hint: 'allowed_domains 与 blocked_domains 不能同时使用。' };
  }
  const categories = cleanStringList(a.categories);
  if (categories !== undefined && categories.length > 0) {
    const unknown = categories.filter((item) => !WEB_SEARCH_CATEGORIES.includes(item));
    if (unknown.length > 0) {
      return {
        ok: false,
        error: 'CATEGORY_INVALID',
        hint: '不支持的 categories 取值：' + unknown.join(', ') + '；可选 ' + WEB_SEARCH_CATEGORIES.join('/') + '。',
      };
    }
    if (categories.includes('general') && categories.length > 1) {
      return { ok: false, error: 'CATEGORY_CONFLICT', hint: 'categories 里的 general 不能和其他类别混用。' };
    }
  }
  let timeRange;
  if (typeof a.time_range === 'string' && a.time_range.trim() !== '') {
    timeRange = a.time_range.trim();
    if (!WEB_SEARCH_TIME_RANGES.includes(timeRange)) {
      return {
        ok: false,
        error: 'TIME_RANGE_INVALID',
        hint: '不支持的 time_range 取值：' + timeRange + '；可选 ' + WEB_SEARCH_TIME_RANGES.join('/') + '。',
      };
    }
  }
  const fallbackCount = kind === 'deep' ? WEB_DEEP_SEARCH_COUNT_DEFAULT : WEB_SEARCH_COUNT_DEFAULT;
  const payload = { query, count: sanitizeSearchCount(a.count, fallbackCount) };
  if ((allowed?.length ?? 0) > 0) payload.allowed_domains = allowed;
  if ((blocked?.length ?? 0) > 0) payload.blocked_domains = blocked;
  if (categories !== undefined && categories.length > 0) payload.categories = categories;
  if (timeRange !== undefined) payload.time_range = timeRange;
  if (typeof a.language === 'string' && a.language.trim() !== '') payload.language = a.language.trim();
  return { ok: true, payload };
}

/** 把一条搜索结果的摘要归一化：snippet 缺失时回落到 summary。 */
function pickSnippet(item) {
  if (typeof item.snippet === 'string' && item.snippet !== '') return item.snippet;
  return typeof item.summary === 'string' ? item.summary : '';
}

/**
 * 规范化 `/v1/tools/web-search` 的响应：保留标题、链接、摘要、站点与发布时间。
 * 空的 data 或非数组 results 视为 BAD_RESPONSE，避免把异常响应当成「无结果」。
 */
export function normalizeWebSearchPayload(parsed, query) {
  const raw = parsed !== null && typeof parsed === 'object' ? parsed.data : undefined;
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    return { ok: false, error: 'BAD_RESPONSE', hint: '网关响应缺少 data 字段' };
  }
  const list = Array.isArray(raw.results) ? raw.results : [];
  const results = [];
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const title = typeof item.title === 'string' ? item.title : '';
    const url = typeof item.url === 'string' ? item.url : '';
    if (title === '' && url === '') continue;
    results.push({
      title,
      url,
      snippet: pickSnippet(item),
      siteName: typeof item.siteName === 'string' ? item.siteName : '',
      ...(typeof item.datePublished === 'string' && item.datePublished !== ''
        ? { datePublished: item.datePublished } : {}),
    });
  }
  return {
    ok: true,
    query: typeof query === 'string' ? query : '',
    count: results.length,
    results,
    ...(typeof raw.provider === 'string' && raw.provider !== '' ? { provider: raw.provider } : {}),
    ...(typeof raw.cost === 'number' && Number.isFinite(raw.cost) ? { cost: raw.cost } : {}),
  };
}

/**
 * 规范化 `/v1/tools/web-fetch` 的响应，并按 maxChars 截断正文。
 * `totalChars` 记网关返回的原始长度，`truncated` 表示是否被本地截断。
 */
export function normalizeWebFetchPayload(parsed, maxChars) {
  const raw = parsed !== null && typeof parsed === 'object' ? parsed.data : undefined;
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    return { ok: false, error: 'BAD_RESPONSE', hint: '网关响应缺少 data 字段' };
  }
  const limit = sanitizeFetchMaxChars(maxChars);
  const full = typeof raw.content === 'string' ? raw.content : '';
  const totalChars = full.length;
  const truncated = totalChars > limit;
  return {
    ok: true,
    url: typeof raw.url === 'string' ? raw.url : '',
    title: typeof raw.title === 'string' ? raw.title : '',
    content: truncated ? full.slice(0, limit) : full,
    totalChars,
    truncated,
    ...(typeof raw.cost === 'number' && Number.isFinite(raw.cost) ? { cost: raw.cost } : {}),
  };
}

/**
 * 规范化 `/v1/tools/web-deep-search` 的响应。
 * 抓取失败的条目没有 content 字段，按空字符串处理并标记 `hasContent: false`。
 */
export function normalizeDeepSearchPayload(parsed, query) {
  const raw = parsed !== null && typeof parsed === 'object' ? parsed.data : undefined;
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    return { ok: false, error: 'BAD_RESPONSE', hint: '网关响应缺少 data 字段' };
  }
  const list = Array.isArray(raw.results) ? raw.results : [];
  const results = [];
  for (const item of list) {
    if (item === null || typeof item !== 'object') continue;
    const title = typeof item.title === 'string' ? item.title : '';
    const url = typeof item.url === 'string' ? item.url : '';
    if (title === '' && url === '') continue;
    const content = typeof item.content === 'string' ? item.content : '';
    results.push({
      title,
      url,
      snippet: pickSnippet(item),
      content,
      hasContent: content !== '',
      ...(typeof item.siteName === 'string' && item.siteName !== '' ? { siteName: item.siteName } : {}),
      ...(typeof item.datePublished === 'string' && item.datePublished !== ''
        ? { datePublished: item.datePublished } : {}),
    });
  }
  return {
    ok: true,
    query: typeof query === 'string' ? query : '',
    count: results.length,
    results,
    ...(typeof raw.provider === 'string' && raw.provider !== '' ? { provider: raw.provider } : {}),
    ...(typeof raw.cost === 'number' && Number.isFinite(raw.cost) ? { cost: raw.cost } : {}),
  };
}

/**
 * 规范化 `/v1/tools/ai-detection` 的响应。
 * `overall_score` / 分段 `score` 均为 0–100，越高越像 AI 生成；
 * `billing_units` 与 `cost` 原样透出（cost 的单位由网关定义，不在本地换算）。
 */
export function normalizeAiDetectPayload(parsed) {
  const raw = parsed !== null && typeof parsed === 'object' ? parsed.data : undefined;
  if (raw === null || raw === undefined || typeof raw !== 'object') {
    return { ok: false, error: 'BAD_RESPONSE', hint: '网关响应缺少 data 字段' };
  }
  if (typeof raw.overall_score !== 'number' || !Number.isFinite(raw.overall_score)) {
    return { ok: false, error: 'BAD_RESPONSE', hint: '网关响应缺少 overall_score' };
  }
  const segments = [];
  if (Array.isArray(raw.segments)) {
    for (const seg of raw.segments) {
      if (seg === null || typeof seg !== 'object') continue;
      segments.push({
        index: typeof seg.index === 'number' ? seg.index : segments.length,
        chars: typeof seg.chars === 'number' ? seg.chars : 0,
        score: typeof seg.score === 'number' && Number.isFinite(seg.score) ? seg.score : 0,
        excerpt: typeof seg.excerpt === 'string' ? seg.excerpt : '',
      });
    }
  }
  return {
    ok: true,
    overallScore: raw.overall_score,
    totalChars: typeof raw.total_chars === 'number' ? raw.total_chars : 0,
    segments,
    ...(typeof raw.billing_units === 'number' ? { billingUnits: raw.billing_units } : {}),
    ...(typeof raw.cost === 'number' && Number.isFinite(raw.cost) ? { cost: raw.cost } : {}),
  };
}

/**
 * 联网搜索（`POST /v1/tools/web-search`）。
 * 参数校验失败时在本地返回，不发起网络请求。
 */
export async function searchWeb(ctx, config, args, deps = {}) {
  const prepared = buildSearchRequest(args, 'search');
  if (prepared.ok !== true) return prepared;
  const call = await callGatewayTool(ctx, config, WEB_TOOL_PATHS.search, prepared.payload, {
    timeoutMs: WEB_SEARCH_TIMEOUT_MS,
    ...deps,
  });
  if (call.ok !== true) return call;
  const normalized = normalizeWebSearchPayload(call.payload, prepared.payload.query);
  if (normalized.ok !== true) return { ...normalized, ms: call.ms };
  return { ...normalized, ms: call.ms };
}

/** 网页抓取（`POST /v1/tools/web-fetch`）：从指定 URL 取正文转 Markdown/纯文本。 */
export async function fetchWebPage(ctx, config, args, deps = {}) {
  const a = args !== null && args !== undefined && typeof args === 'object' ? args : {};
  const rawUrl = typeof a.url === 'string' ? a.url.trim() : '';
  if (rawUrl === '') return { ok: false, error: 'URL_REQUIRED', hint: 'url 为必填项（只支持 http 与 https）。' };
  let parsedUrl;
  try {
    parsedUrl = new URL(rawUrl);
  } catch (error) {
    return { ok: false, error: 'INVALID_URL', hint: 'url 不是合法的地址。' };
  }
  if (parsedUrl.protocol !== 'http:' && parsedUrl.protocol !== 'https:') {
    return { ok: false, error: 'INVALID_URL', hint: 'url 只支持 http 与 https 协议。' };
  }
  const maxChars = sanitizeFetchMaxChars(a.maxChars);
  const call = await callGatewayTool(ctx, config, WEB_TOOL_PATHS.fetch, { url: rawUrl }, {
    timeoutMs: WEB_FETCH_TIMEOUT_MS,
    ...deps,
  });
  if (call.ok !== true) return call;
  const normalized = normalizeWebFetchPayload(call.payload, maxChars);
  if (normalized.ok !== true) return { ...normalized, ms: call.ms };
  return { ...normalized, ms: call.ms };
}

/** 深度搜索（`POST /v1/tools/web-deep-search`）：先搜索再抓取前 count 条正文。 */
export async function deepSearchWeb(ctx, config, args, deps = {}) {
  const prepared = buildSearchRequest(args, 'deep');
  if (prepared.ok !== true) return prepared;
  const call = await callGatewayTool(ctx, config, WEB_TOOL_PATHS.deepSearch, prepared.payload, {
    timeoutMs: WEB_DEEP_SEARCH_TIMEOUT_MS,
    ...deps,
  });
  if (call.ok !== true) return call;
  const normalized = normalizeDeepSearchPayload(call.payload, prepared.payload.query);
  if (normalized.ok !== true) return { ...normalized, ms: call.ms };
  return { ...normalized, ms: call.ms };
}

/** AI率检测（`POST /v1/tools/ai-detection`）：按 2000 字分段返回 AI 生成评分。 */
export async function detectAiText(ctx, config, args, deps = {}) {
  const a = args !== null && args !== undefined && typeof args === 'object' ? args : {};
  const text = typeof a.text === 'string' ? a.text : '';
  if (text.trim() === '') {
    return { ok: false, error: 'TEXT_REQUIRED', hint: 'text 为必填项，且必须是非空字符串。' };
  }
  const call = await callGatewayTool(ctx, config, WEB_TOOL_PATHS.aiDetect, { text }, {
    timeoutMs: AI_DETECT_TIMEOUT_MS,
    ...deps,
  });
  if (call.ok !== true) return call;
  const normalized = normalizeAiDetectPayload(call.payload);
  if (normalized.ok !== true) return { ...normalized, ms: call.ms };
  return { ...normalized, ms: call.ms };
}
