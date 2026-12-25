/**
 * 四个智小航开放工具的 DSH 注册：联网搜索、网页抓取、深度搜索、AI率检测。
 * HTTP 与响应规范化在 `../web-tools.js`，本文件只负责参数 schema 与渲染。
 */
import {
  WEB_DEEP_SEARCH_CONTENT_RENDER_CHARS, WEB_DEEP_SEARCH_COUNT_DEFAULT,
  WEB_FETCH_DEFAULT_MAX_CHARS, WEB_FETCH_MAX_CHARS, WEB_FETCH_MIN_CHARS,
  WEB_SEARCH_CATEGORIES, WEB_SEARCH_SNIPPET_RENDER_CHARS, WEB_SEARCH_TIME_RANGES,
  deepSearchWeb, detectAiText, fetchWebPage, searchWeb,
} from '../web-tools.js';

const RESULT_ITEM_SCHEMA = {
  type: 'object',
  properties: {
    title: { type: 'string' },
    url: { type: 'string' },
    snippet: { type: 'string' },
    siteName: { type: 'string' },
    datePublished: { type: 'string' },
  },
  required: ['title', 'url', 'snippet'],
};

const SEARCH_PARAMS = {
  type: 'object',
  properties: {
    query: { type: 'string', description: '搜索关键词，去掉首尾空白后至少 2 个字符。' },
    count: {
      type: 'integer',
      description: '返回条数，范围 1–10；联网搜索默认 8，深度搜索默认 5。超出范围自动收敛。',
    },
    allowed_domains: {
      type: 'array',
      items: { type: 'string' },
      description: '只保留这些域名，例如 ["nuaa.edu.cn"]；不能和 blocked_domains 同时传。',
    },
    blocked_domains: {
      type: 'array',
      items: { type: 'string' },
      description: '排除这些域名；不能和 allowed_domains 同时传。',
    },
    categories: {
      type: 'array',
      items: { type: 'string', enum: [...WEB_SEARCH_CATEGORIES] },
      description: '可选类别：general（通用，不能与其它混用）、it、science、q&a、repos、packages。',
    },
    language: { type: 'string', description: '语言代码，例如 zh-CN 或 en。' },
    time_range: {
      type: 'string',
      enum: [...WEB_SEARCH_TIME_RANGES],
      description: '时间范围：day / week / month / year；部分查询加上后会返回空结果。',
    },
  },
  required: ['query'],
  additionalProperties: false,
};

/** 摘要折成一行并截断，供渲染使用。 */
function oneLineSnippet(text, limit) {
  const plain = String(text ?? '').replace(/\s+/g, ' ').trim();
  return plain.length > limit ? plain.slice(0, limit) + '…' : plain;
}

function costSuffix(value) {
  return typeof value?.cost === 'number' && Number.isFinite(value.cost) ? '（cost=' + String(value.cost) + '）' : '';
}

function failedText(prefix, value) {
  return prefix + '失败：' + String(value?.error ?? 'unknown') + '；' + String(value?.hint ?? '');
}

/** 把 failed 对象原样透出给工具结果。 */
function failure(value) {
  return {
    ok: false,
    error: String(value?.error ?? 'UNKNOWN'),
    ...(typeof value?.hint === 'string' && value.hint !== '' ? { hint: value.hint } : {}),
    ...(typeof value?.status === 'number' ? { status: value.status } : {}),
  };
}

/** Register the four NUAA open-tool tools. */
export function registerWebTools(ctx, config) {
  ctx.tools.register({
    name: 'nuaa_web_search',
    description:
      '通过南航网关联网搜索公开网页（POST /v1/tools/web-search），返回标题、链接、摘要、站点与发布时间。' +
      '适合查找时效性信息、核实事实、找资料；可用 allowed_domains / blocked_domains 限定域名、' +
      'categories 指定类别、language 指定语言、time_range 限定时间范围。' +
      'query 至少 2 个字符；count 范围 1–10，默认 8。每次调用按网关计费，返回里的 cost 为网关计费字段。' +
      '搜索「南航」容易命中中国南方航空，查校内信息请用「南京航空航天大学」或加 allowed_domains。',
    parameters: SEARCH_PARAMS,
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          query: { type: 'string' },
          count: { type: 'integer' },
          results: { type: 'array', items: RESULT_ITEM_SCHEMA },
          provider: { type: 'string' },
          cost: { type: 'number' },
          ms: { type: 'number' },
          error: { type: 'string' },
          hint: { type: 'string' },
          status: { type: 'integer' },
        },
        required: ['ok'],
      },
      render(args, value) {
        if (value?.ok !== true) return [{ type: 'text', text: failedText('联网搜索', value) }];
        const rows = Array.isArray(value.results) ? value.results : [];
        const head = '联网搜索「' + String(value.query ?? '') + '」：' + String(rows.length) + ' 条' + costSuffix(value);
        if (rows.length === 0) {
          return [{ type: 'text', text: head + '。\n网关没有返回结果，可以换个关键词或放宽过滤条件。' }];
        }
        const body = rows.map((item, index) => {
          const meta = [item.siteName, item.datePublished].filter((part) => typeof part === 'string' && part !== '').join(' · ');
          const snippet = oneLineSnippet(item.snippet, WEB_SEARCH_SNIPPET_RENDER_CHARS);
          return [
            String(index + 1) + '. ' + String(item.title ?? ''),
            ...(meta === '' ? [] : ['   来源：' + meta]),
            '   ' + String(item.url ?? ''),
            ...(snippet === '' ? [] : ['   ' + snippet]),
          ].join('\n');
        });
        return [{ type: 'text', text: head + '\n\n' + body.join('\n\n') }];
      },
    },
    async execute(args, exec) {
      const result = await searchWeb(ctx, config, args, { signal: exec?.signal });
      return result.ok === true ? result : failure(result);
    },
    isConcurrencySafe() {
      return true;
    },
  });

  ctx.tools.register({
    name: 'nuaa_web_fetch',
    description:
      '抓取指定网页的正文并转换为 Markdown / 纯文本（POST /v1/tools/web-fetch）。' +
      '只支持 http 与 https 的公网地址，网关拒绝内网、回环与保留地址（SSRF 防护）；' +
      '只解析静态 HTML/XML/纯文本，不执行 JavaScript，依赖 JS 渲染的页面请用浏览器。' +
      '返回最终地址、标题与正文。正文最多约 20 万字符；默认只返回前 ' + String(WEB_FETCH_DEFAULT_MAX_CHARS) +
      ' 字符，可用 maxChars 调大（' + String(WEB_FETCH_MIN_CHARS) + '–' + String(WEB_FETCH_MAX_CHARS) + '）。' +
      '网关抓取失败（如 502）或内容类型不支持（415）会如实报告。',
    parameters: {
      type: 'object',
      properties: {
        url: { type: 'string', description: '要抓取的网页地址，只支持 http 与 https。' },
        maxChars: {
          type: 'integer',
          description: '返回正文的最大字符数，默认 ' + String(WEB_FETCH_DEFAULT_MAX_CHARS) +
            '，范围 ' + String(WEB_FETCH_MIN_CHARS) + '–' + String(WEB_FETCH_MAX_CHARS) + '。',
        },
      },
      required: ['url'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          url: { type: 'string' },
          title: { type: 'string' },
          content: { type: 'string' },
          totalChars: { type: 'integer' },
          truncated: { type: 'boolean' },
          cost: { type: 'number' },
          ms: { type: 'number' },
          error: { type: 'string' },
          hint: { type: 'string' },
          status: { type: 'integer' },
        },
        required: ['ok'],
      },
      render(args, value) {
        if (value?.ok !== true) return [{ type: 'text', text: failedText('网页抓取', value) }];
        const title = String(value.title ?? '') === '' ? '（无标题）' : String(value.title);
        const content = String(value.content ?? '');
        const note = value.truncated === true
          ? '\n\n[正文已截断：返回前 ' + String(content.length) + ' 字符，原文共 ' + String(value.totalChars ?? content.length) +
            ' 字符；可用更大的 maxChars（最多 ' + String(WEB_FETCH_MAX_CHARS) + '）重新抓取]'
          : '';
        return [{
          type: 'text',
          text: '网页抓取：' + title + '\n最终地址：' + String(value.url ?? '') + costSuffix(value) +
            '\n\n' + content + note,
        }];
      },
    },
    async execute(args, exec) {
      const result = await fetchWebPage(ctx, config, args, { signal: exec?.signal });
      return result.ok === true ? result : failure(result);
    },
    isConcurrencySafe() {
      return true;
    },
  });

  ctx.tools.register({
    name: 'nuaa_web_deep_search',
    description:
      '深度搜索（POST /v1/tools/web-deep-search）：先按关键词搜索，再抓取前 count 条结果网页的正文，' +
      '返回标题、链接、摘要和正文。适合需要阅读全文才能回答的调研。count 范围 1–10，默认 ' +
      String(WEB_DEEP_SEARCH_COUNT_DEFAULT) + '；单条抓取失败的条目只有摘要、没有正文。' +
      '支持与联网搜索相同的 allowed_domains / blocked_domains / categories / language / time_range 过滤。' +
      '耗时较长（实测 20 秒以上，网关单页抓取超时 20 秒，建议耐心等待），请只对真正需要全文的问题使用。',
    parameters: SEARCH_PARAMS,
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          query: { type: 'string' },
          count: { type: 'integer' },
          results: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                title: { type: 'string' },
                url: { type: 'string' },
                snippet: { type: 'string' },
                content: { type: 'string' },
                hasContent: { type: 'boolean' },
                siteName: { type: 'string' },
                datePublished: { type: 'string' },
              },
              required: ['title', 'url', 'snippet', 'content', 'hasContent'],
            },
          },
          provider: { type: 'string' },
          cost: { type: 'number' },
          ms: { type: 'number' },
          error: { type: 'string' },
          hint: { type: 'string' },
          status: { type: 'integer' },
        },
        required: ['ok'],
      },
      render(args, value) {
        if (value?.ok !== true) return [{ type: 'text', text: failedText('深度搜索', value) }];
        const rows = Array.isArray(value.results) ? value.results : [];
        const head = '深度搜索「' + String(value.query ?? '') + '」：' + String(rows.length) + ' 条' + costSuffix(value);
        if (rows.length === 0) {
          return [{ type: 'text', text: head + '。\n网关没有返回结果，可以换个关键词或放宽过滤条件。' }];
        }
        const body = rows.map((item, index) => {
          const meta = [item.siteName, item.datePublished].filter((part) => typeof part === 'string' && part !== '').join(' · ');
          const snippet = oneLineSnippet(item.snippet, WEB_SEARCH_SNIPPET_RENDER_CHARS);
          const content = String(item.content ?? '');
          const clipped = content.length > WEB_DEEP_SEARCH_CONTENT_RENDER_CHARS;
          const shown = clipped ? content.slice(0, WEB_DEEP_SEARCH_CONTENT_RENDER_CHARS) + '…' : content;
          const lines = [
            String(index + 1) + '. ' + String(item.title ?? ''),
            ...(meta === '' ? [] : ['   来源：' + meta]),
            '   ' + String(item.url ?? ''),
          ];
          if (snippet !== '') lines.push('   摘要：' + snippet);
          if (content === '') {
            lines.push('   （该条正文抓取失败，只有搜索摘要）');
          } else {
            lines.push('   正文：' + shown + (clipped ? ' [正文已截断，原文共 ' + String(content.length) + ' 字符]' : ''));
          }
          return lines.join('\n');
        });
        return [{ type: 'text', text: head + '\n\n' + body.join('\n\n') }];
      },
    },
    async execute(args, exec) {
      const result = await deepSearchWeb(ctx, config, args, { signal: exec?.signal });
      return result.ok === true ? result : failure(result);
    },
    isConcurrencySafe() {
      return true;
    },
  });

  ctx.tools.register({
    name: 'nuaa_ai_detect',
    description:
      'AI率检测（POST /v1/tools/ai-detection）：判断一段文本像不像 AI 写的，返回整篇 0–100 的倾向评分与每 2000 字一段的分段评分。' +
      '分数越高越像 AI 生成；网关未做概率校准，结果仅供参考，不等同于正式论文查重。' +
      'text 必填；按每 2000 字一段计费（不足 2000 字按一段算）。' +
      '该端点可能受校园网访问限制：返回 error=CAMPUS_ONLY（HTTP 403）时说明网关只允许校内访问，请如实告知用户。',
    parameters: {
      type: 'object',
      properties: {
        text: { type: 'string', description: '待检测的文本，不能为空。' },
      },
      required: ['text'],
      additionalProperties: false,
    },
    output: {
      schema: {
        type: 'object',
        properties: {
          ok: { type: 'boolean' },
          overallScore: { type: 'number' },
          totalChars: { type: 'integer' },
          segments: {
            type: 'array',
            items: {
              type: 'object',
              properties: {
                index: { type: 'integer' },
                chars: { type: 'integer' },
                score: { type: 'number' },
                excerpt: { type: 'string' },
              },
              required: ['index', 'chars', 'score', 'excerpt'],
            },
          },
          billingUnits: { type: 'integer' },
          cost: { type: 'number' },
          ms: { type: 'number' },
          error: { type: 'string' },
          hint: { type: 'string' },
          status: { type: 'integer' },
        },
        required: ['ok'],
      },
      render(args, value) {
        if (value?.ok !== true) return [{ type: 'text', text: failedText('AI率检测', value) }];
        const segments = Array.isArray(value.segments) ? value.segments : [];
        const head = 'AI率检测：整篇 ' + String(value.overallScore ?? 0) + ' 分（0–100，越高越像 AI 生成）；' +
          String(value.totalChars ?? 0) + ' 字，' + String(segments.length) + ' 段' + costSuffix(value) +
          (typeof value.billingUnits === 'number' ? '（billing_units=' + String(value.billingUnits) + '）' : '');
        const lines = segments.map((seg) =>
          '第 ' + String(Number(seg.index ?? 0) + 1) + ' 段（' + String(seg.chars ?? 0) + ' 字）：' +
          String(seg.score ?? 0) + ' 分 — ' + oneLineSnippet(seg.excerpt, 120));
        const note = '分数为网关给出的 0–100 倾向评分，未做概率校准，仅供参考，不等于正式查重。';
        return [{
          type: 'text',
          text: head + '\n' + lines.join('\n') + '\n' + note,
        }];
      },
    },
    async execute(args, exec) {
      const result = await detectAiText(ctx, config, args, { signal: exec?.signal });
      return result.ok === true ? result : failure(result);
    },
    isConcurrencySafe() {
      return true;
    },
  });
}
