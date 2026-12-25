// 智小航开放工具（/v1/tools/*）：请求构造、错误分类、响应规范化与渲染。
// 默认离线：用本机 127.0.0.1 桩网关，绝不访问真实网络。
import http from 'node:http';
import * as plugin from '../../index.js';
import { createHostFixture } from '../fixtures/host.mjs';

const t = plugin.__testing;

/**
 * 启动一个本地桩网关并执行回调。
 * handler(req, res, index) 负责写响应；requests 记录每次请求的 method/url/headers/JSON body。
 */
async function withStubGateway(handler, fn) {
  const requests = [];
  const server = http.createServer((req, res) => {
    let raw = '';
    req.on('data', (chunk) => { raw += chunk; });
    req.on('end', () => {
      let body = null;
      try { body = raw === '' ? null : JSON.parse(raw); } catch (error) { body = { __unparsed: raw }; }
      requests.push({ method: req.method, url: req.url, headers: req.headers, body });
      handler(req, res, requests.length - 1);
    });
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const port = server.address().port;
  const config = { baseURL: 'http://127.0.0.1:' + String(port) + '/v1', apiKey: 'sk-local-test' };
  try {
    await fn({ config, requests, port });
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

function jsonResponse(res, status, payload) {
  res.writeHead(status, { 'content-type': 'application/json' });
  res.end(JSON.stringify(payload));
}

export async function run({ check, equal, assert, deepEqual }) {
  t.resetState();

  await check('四个开放工具已注册且参数 schema 只用 DSH 支持的子集', () => {
    const { tools } = createHostFixture({});
    const expected = ['nuaa_ai_detect', 'nuaa_web_deep_search', 'nuaa_web_fetch', 'nuaa_web_search'];
    for (const name of expected) assert(tools.has(name), '缺少工具 ' + name);
    const bad = [];
    const walk = (node, path) => {
      if (node === null || typeof node !== 'object') return;
      if (Array.isArray(node)) { node.forEach((item, i) => walk(item, path + '[' + i + ']')); return; }
      if (Array.isArray(node.type)) bad.push(path + '.type');
      for (const [key, value] of Object.entries(node)) walk(value, path + '.' + key);
    };
    for (const name of expected) {
      const def = tools.get(name);
      walk(def.parameters, name + '.parameters');
      walk(def.output?.schema, name + '.output.schema');
      assert(Array.isArray(def.parameters.required) && def.parameters.required.length > 0, name + ' 缺少 required');
    }
    equal(bad.join(', '), '');
    return expected.join(', ');
  });

  await check('sanitizeSearchCount：收敛到 1–10 的整数，非法值取默认', () => {
    equal(t.sanitizeSearchCount(undefined, 8), 8);
    equal(t.sanitizeSearchCount('5', 8), 8, '字符串不算数字');
    equal(t.sanitizeSearchCount(NaN, 8), 8);
    equal(t.sanitizeSearchCount(0, 8), 1, '下界');
    equal(t.sanitizeSearchCount(-3, 8), 1);
    equal(t.sanitizeSearchCount(20, 8), 10, '上界');
    equal(t.sanitizeSearchCount(5, 8), 5);
    equal(t.sanitizeSearchCount(5.9, 8), 5, '小数截断');
  });

  await check('sanitizeFetchMaxChars：收敛到 1000–200000，默认 30000', () => {
    equal(t.sanitizeFetchMaxChars(undefined), t.WEB_FETCH_DEFAULT_MAX_CHARS);
    equal(t.sanitizeFetchMaxChars(undefined), 30000);
    equal(t.sanitizeFetchMaxChars(10), t.WEB_FETCH_MIN_CHARS);
    equal(t.sanitizeFetchMaxChars(999999), t.WEB_FETCH_MAX_CHARS);
    equal(t.sanitizeFetchMaxChars(12000), 12000);
    equal(t.sanitizeFetchMaxChars('12000'), t.WEB_FETCH_DEFAULT_MAX_CHARS);
  });

  await check('buildSearchRequest：query 至少 2 个字符，首尾空白先去掉', () => {
    equal(t.buildSearchRequest({ query: '南' }, 'search').error, 'QUERY_TOO_SHORT');
    equal(t.buildSearchRequest({ query: '  南  ' }, 'search').error, 'QUERY_TOO_SHORT');
    equal(t.buildSearchRequest({ query: '   ' }, 'search').error, 'QUERY_TOO_SHORT');
    equal(t.buildSearchRequest({}, 'search').error, 'QUERY_TOO_SHORT');
    equal(t.buildSearchRequest({ query: 123 }, 'search').error, 'QUERY_TOO_SHORT');
    const ok = t.buildSearchRequest({ query: '  南航  ' }, 'search');
    equal(ok.ok, true);
    equal(ok.payload.query, '南航');
  });

  await check('buildSearchRequest：默认条数联网 8、深度 5，且 count 超界被收敛', () => {
    equal(t.buildSearchRequest({ query: '南京航空航天大学' }, 'search').payload.count, 8);
    equal(t.buildSearchRequest({ query: '南京航空航天大学' }, 'deep').payload.count, 5);
    equal(t.buildSearchRequest({ query: '南京航空航天大学', count: 50 }, 'search').payload.count, 10);
    equal(t.buildSearchRequest({ query: '南京航空航天大学', count: 0 }, 'deep').payload.count, 1);
  });

  await check('buildSearchRequest：域名、类别、时间范围校验', () => {
    equal(t.buildSearchRequest({ query: '南航', allowed_domains: ['a.com'], blocked_domains: ['b.com'] }, 'search').error, 'DOMAIN_CONFLICT');
    equal(t.buildSearchRequest({ query: '南航', categories: ['bogus'] }, 'search').error, 'CATEGORY_INVALID');
    equal(t.buildSearchRequest({ query: '南航', categories: ['general', 'science'] }, 'search').error, 'CATEGORY_CONFLICT');
    equal(t.buildSearchRequest({ query: '南航', time_range: 'century' }, 'search').error, 'TIME_RANGE_INVALID');
    const absent = t.buildSearchRequest({ query: '南航', allowed_domains: [], blocked_domains: [] }, 'search');
    equal(absent.ok, true, '空数组不算传了域名过滤');
    equal('allowed_domains' in absent.payload, false);
  });

  await check('buildSearchRequest：过滤参数清洗后进入请求体', () => {
    const r = t.buildSearchRequest({
      query: '南京航空航天大学 研究生院',
      count: 5,
      allowed_domains: [' nuaa.edu.cn ', 'nuaa.edu.cn', ''],
      categories: ['science'],
      language: 'zh-CN',
      time_range: 'week',
    }, 'search');
    equal(r.ok, true);
    deepEqual(r.payload, {
      query: '南京航空航天大学 研究生院',
      count: 5,
      allowed_domains: ['nuaa.edu.cn'],
      categories: ['science'],
      time_range: 'week',
      language: 'zh-CN',
    });
  });

  await check('searchWeb：POST /tools/web-search、带 Bearer 与完整请求体', async () => {
    await withStubGateway((req, res) => jsonResponse(res, 200, {
      data: {
        provider: 'searxng',
        results: [
          { title: '南航官网', url: 'https://www.nuaa.edu.cn/', snippet: '学校简介', summary: '学校简介', siteName: 'nuaa', datePublished: '2026/12/23 10:00:00' },
          { title: '只有 summary', url: 'https://a.example/x', summary: '摘要回落' },
          { title: '', url: '' },
        ],
        cost: 0.001,
      },
    }), async ({ config, requests }) => {
      const out = await t.searchWeb(undefined, config, {
        query: '  南京航空航天大学  ', count: 3, allowed_domains: ['nuaa.edu.cn'], language: 'zh-CN',
      });
      equal(requests.length, 1);
      equal(requests[0].method, 'POST');
      equal(requests[0].url, '/v1/tools/web-search');
      equal(requests[0].headers.authorization, 'Bearer sk-local-test');
      equal(requests[0].headers['content-type'], 'application/json');
      deepEqual(requests[0].body, { query: '南京航空航天大学', count: 3, allowed_domains: ['nuaa.edu.cn'], language: 'zh-CN' });
      equal(out.ok, true);
      equal(out.count, 2, '空标题空链接的条目被丢弃');
      equal(out.results[0].snippet, '学校简介');
      equal(out.results[0].siteName, 'nuaa');
      equal(out.results[0].datePublished, '2026/12/23 10:00:00');
      equal(out.results[1].snippet, '摘要回落', 'snippet 缺失回落 summary');
      equal(out.provider, 'searxng');
      equal(out.cost, 0.001);
      equal(typeof out.ms, 'number');
    });
  });

  await check('searchWeb：本地参数校验失败时不发起网络请求', async () => {
    let hits = 0;
    await withStubGateway((req, res) => { hits += 1; jsonResponse(res, 200, { data: { results: [] } }); },
      async ({ config }) => {
        const out = await t.searchWeb(undefined, config, { query: '南' });
        equal(out.ok, false);
        equal(out.error, 'QUERY_TOO_SHORT');
        equal(hits, 0, '短 query 不该打网关');
      });
  });

  await check('web-search 失败渲染含错误码与提示', () => {
    const { tools } = createHostFixture({});
    const def = tools.get('nuaa_web_search');
    const text = def.output.render({ query: 'x' }, { ok: false, error: 'RATE_LIMITED', hint: '稍后再试' })
      .map((b) => b.text).join('');
    assert(text.includes('RATE_LIMITED') && text.includes('稍后再试'), '渲染失败文本：' + text);
    const okText = def.output.render({ query: 'x' }, { ok: true, query: 'x', results: [], cost: 0.001 })
      .map((b) => b.text).join('');
    assert(okText.includes('没有返回结果'), '空结果应明确说明：' + okText);
  });

  await check('web-search 渲染列出标题/链接/来源，并截断超长摘要', () => {
    const { tools } = createHostFixture({});
    const def = tools.get('nuaa_web_search');
    const long = '甲'.repeat(2000);
    const text = def.output.render({ query: '南航' }, {
      ok: true, query: '南航', cost: 0.001,
      results: [
        { title: '智小航 2.0', url: 'https://news.example/a', snippet: long, siteName: '腾讯新闻', datePublished: '2025/07/08 09:04:35' },
        { title: '南航官网', url: 'https://www.nuaa.edu.cn', snippet: '学校简介', siteName: '' },
      ],
    }).map((b) => b.text).join('');
    assert(text.includes('智小航 2.0') && text.includes('https://news.example/a'), '缺标题或链接：' + text);
    assert(text.includes('腾讯新闻') && text.includes('2025/07/08'), '缺来源或时间');
    assert(!text.includes(long), '2000 字摘要不应原样输出');
    assert(text.includes('…'), '超长摘要应有省略号');
    assert(text.includes('2 条'), '应写出条数');
    assert(text.includes('cost=0.001'), '应显示网关 cost 字段');
  });

  await check('classifyToolStatus：401/403(校内)/403(策略)/429/415/5xx 分类', () => {
    equal(t.classifyToolStatus(401, '{"error":"bad key"}').error, 'AUTH_INVALID');
    equal(t.classifyToolStatus(429, '{}').error, 'RATE_LIMITED');
    equal(t.classifyToolStatus(404, '{}').error, 'NOT_FOUND');
    equal(t.classifyToolStatus(415, '{}').error, 'UNSUPPORTED_TYPE');
    equal(t.classifyToolStatus(502, '{"error":"fetch failed: fetch failed"}').error, 'GATEWAY_DOWN');
    equal(t.classifyToolStatus(400, '{"error":"illegal Cnt"}').error, 'HTTP_ERROR');
    const campus = t.classifyToolStatus(403, '<html><title>访问被禁止</title>当前系统仅限校内访问，校外请通过登录校综合服务门户或VPN系统进行访问。</html>');
    equal(campus.error, 'CAMPUS_ONLY');
    assert(campus.hint.includes('仅限校内访问'), '校内限制应写入提示：' + campus.hint);
    const policy = t.classifyToolStatus(403, '{"error":"tool not allowed for this key"}');
    equal(policy.error, 'FORBIDDEN');
    assert(policy.hint.includes('tool not allowed for this key'), '策略拒绝应带网关 error：' + policy.hint);
  });

  await check('错误详情截断且脱敏，不把密钥带进工具结果', () => {
    const r = t.classifyToolStatus(400, JSON.stringify({ error: 'rejected sk-SECRETSECRET123 Bearer abc.def' }));
    equal(r.error, 'HTTP_ERROR');
    assert(!r.detail.includes('SECRETSECRET123'), 'sk 密钥未脱敏：' + r.detail);
    assert(!r.detail.includes('abc.def'), 'Bearer 令牌未脱敏：' + r.detail);
    assert(r.detail.includes('sk-***'), '应保留脱敏标记');
    const long = t.classifyToolStatus(400, JSON.stringify({ error: 'x'.repeat(1000) }));
    assert(long.detail.length <= 300, 'detail 应截断到 300 字符内');
  });

  await check('searchWeb：HTTP 400 的网关 error 变成可读提示', async () => {
    await withStubGateway((req, res) => jsonResponse(res, 400, { error: 'illegal query' }),
      async ({ config }) => {
        const out = await t.searchWeb(undefined, config, { query: '南京航空航天大学' });
        equal(out.ok, false);
        equal(out.error, 'HTTP_ERROR');
        equal(out.status, 400);
        assert(out.hint.includes('illegal query'), 'hint 应含网关错误：' + out.hint);
      });
  });

  await check('searchWeb：403 校内限制页归类为 CAMPUS_ONLY', async () => {
    await withStubGateway((req, res) => {
      res.writeHead(403, { 'content-type': 'text/html' });
      res.end('<html><head><title>访问被禁止</title></head><body>当前系统仅限校内访问，校外请通过登录校综合服务门户或VPN系统进行访问。</body></html>');
    }, async ({ config }) => {
      const out = await t.searchWeb(undefined, config, { query: '南京航空航天大学' });
      equal(out.ok, false);
      equal(out.error, 'CAMPUS_ONLY');
      equal(out.status, 403);
    });
  });

  await check('searchWeb：没有密钥时返回 NO_KEY 并提示环境变量名', async () => {
    const config = { apiKey: '', apiKeyEnv: 'NUAA_TEST_KEY_MUST_NOT_EXIST', baseURL: 'http://127.0.0.1:1/v1' };
    const out = await t.searchWeb(undefined, config, { query: '南京航空航天大学' });
    equal(out.ok, false);
    equal(out.error, 'NO_KEY');
    assert(out.hint.includes('NUAA_TEST_KEY_MUST_NOT_EXIST'), '提示应指明环境变量：' + out.hint);
  });

  await check('searchWeb：已取消的 signal 立即返回 ABORTED 且不发请求', async () => {
    let hits = 0;
    await withStubGateway((req, res) => { hits += 1; jsonResponse(res, 200, { data: { results: [] } }); },
      async ({ config }) => {
        const out = await t.searchWeb(undefined, config, { query: '南京航空航天大学' }, { signal: AbortSignal.abort() });
        equal(out.ok, false);
        equal(out.error, 'ABORTED');
        equal(hits, 0);
      });
  });

  await check('classifyToolStatus：401 提示使用配置的 apiKeyEnv，而不是硬编码默认变量', async () => {
    assert(t.classifyToolStatus(401, '{}').hint.includes('NUAA_GATEWAY_KEY'), '未传第三参时应回落到默认变量');
    const custom = t.classifyToolStatus(401, '{}', 'MY_NUAA_KEY');
    assert(custom.hint.includes('MY_NUAA_KEY'), '应使用提供的变量名：' + custom.hint);
    assert(!custom.hint.includes('NUAA_GATEWAY_KEY'), '不应硬编码默认变量：' + custom.hint);
    await withStubGateway((req, res) => jsonResponse(res, 401, { error: 'bad key' }), async ({ config }) => {
      const out = await t.callGatewayTool(undefined, { ...config, apiKeyEnv: 'CUSTOM_NUAA_ENV' }, 'web-search', { query: '南京航空航天大学' });
      equal(out.ok, false);
      equal(out.error, 'AUTH_INVALID');
      equal(out.status, 401);
      assert(out.hint.includes('CUSTOM_NUAA_ENV'), '真实调用应带配置的环境变量名：' + out.hint);
      assert(!out.hint.includes('NUAA_GATEWAY_KEY'), '真实调用不应出现默认变量名：' + out.hint);
    });
  });

  await check('callGatewayTool：响应体超过上限返回 RESPONSE_TOO_LARGE', async () => {
    await withStubGateway((req, res) => jsonResponse(res, 200, { data: { results: [], pad: 'x'.repeat(1000) } }),
      async ({ config }) => {
        const out = await t.callGatewayTool(undefined, config, 'web-search', { query: '南京航空航天大学' }, { maxBytes: 50 });
        equal(out.ok, false);
        equal(out.error, 'RESPONSE_TOO_LARGE');
      });
  });

  await check('callGatewayTool：网关不响应时返回 TIMEOUT', async () => {
    const delayed = [];
    await withStubGateway((req, res) => { delayed.push(res); },
      async ({ config }) => {
        const out = await t.callGatewayTool(undefined, config, 'web-search', { query: '南京航空航天大学' }, { timeoutMs: 120 });
        equal(out.ok, false);
        equal(out.error, 'TIMEOUT');
        for (const res of delayed) res.destroy();
      });
  });

  await check('fetchWebPage：缺 url / 非 http(s) 在本地拒绝，不发请求', async () => {
    let hits = 0;
    await withStubGateway((req, res) => { hits += 1; jsonResponse(res, 200, { data: {} }); },
      async ({ config }) => {
        equal((await t.fetchWebPage(undefined, config, {})).error, 'URL_REQUIRED');
        equal((await t.fetchWebPage(undefined, config, { url: '   ' })).error, 'URL_REQUIRED');
        equal((await t.fetchWebPage(undefined, config, { url: 'ftp://example.com/x' })).error, 'INVALID_URL');
        equal((await t.fetchWebPage(undefined, config, { url: 'not a url' })).error, 'INVALID_URL');
        equal(hits, 0, '以上都不该打网关');
      });
  });

  await check('fetchWebPage：返回最终地址、标题、正文并按 maxChars 截断', async () => {
    await withStubGateway((req, res) => jsonResponse(res, 200, {
      data: { url: 'https://example.com/final', title: 'Example Domain', content: '甲'.repeat(1500), cost: 0.002 },
    }), async ({ config, requests }) => {
      const full = await t.fetchWebPage(undefined, config, { url: 'https://example.com/' });
      deepEqual(requests[0].body, { url: 'https://example.com/' });
      equal(requests[0].url, '/v1/tools/web-fetch');
      equal(full.ok, true);
      equal(full.url, 'https://example.com/final');
      equal(full.title, 'Example Domain');
      equal(full.totalChars, 1500);
      equal(full.content.length, 1500, '默认上限 30000，不截断');
      equal(full.truncated, false);
      equal(full.cost, 0.002);
      const clipped = await t.fetchWebPage(undefined, config, { url: 'https://example.com/', maxChars: 1000 });
      equal(clipped.truncated, true);
      equal(clipped.content.length, 1000);
      equal(clipped.totalChars, 1500);
    });
  });

  await check('web-fetch 渲染含最终地址、正文与截断说明', () => {
    const { tools } = createHostFixture({});
    const def = tools.get('nuaa_web_fetch');
    const text = def.output.render({ url: 'x' }, {
      ok: true, url: 'https://example.com/final', title: 'Example Domain', content: '正文内容',
      totalChars: 100000, truncated: true, cost: 0.002,
    }).map((b) => b.text).join('');
    assert(text.includes('Example Domain') && text.includes('https://example.com/final'), '缺标题或地址：' + text);
    assert(text.includes('正文内容'), '缺正文');
    assert(text.includes('已截断') && text.includes('100000'), '缺截断说明：' + text);
    const emptyTitle = def.output.render({ url: 'x' }, { ok: true, url: 'https://a.b', title: '', content: 'x', truncated: false })
      .map((b) => b.text).join('');
    assert(emptyTitle.includes('（无标题）'), '空标题应显示占位');
    const failText = def.output.render({ url: 'x' }, { ok: false, error: 'GATEWAY_DOWN', hint: '稍后重试' })
      .map((b) => b.text).join('');
    assert(failText.includes('GATEWAY_DOWN'), '失败渲染缺错误码');
  });

  await check('fetchWebPage：网关 415 归为 UNSUPPORTED_TYPE 并带 detail', async () => {
    await withStubGateway((req, res) => jsonResponse(res, 415, { error: 'unsupported content type' }),
      async ({ config }) => {
        const out = await t.fetchWebPage(undefined, config, { url: 'https://example.com/doc.pdf' });
        equal(out.ok, false);
        equal(out.error, 'UNSUPPORTED_TYPE');
        equal(out.status, 415);
        assert(out.hint.includes('unsupported content type'), 'hint 应含网关 error：' + out.hint);
      });
  });

  await check('deepSearchWeb：默认 count=5、路径正确、无 content 条目标记 hasContent=false', async () => {
    await withStubGateway((req, res) => jsonResponse(res, 200, {
      data: {
        results: [
          {
            title: '有正文', url: 'https://a.example/1', snippet: '摘要1', content: '# 标题\n\n正文ABC', siteName: '站点A',
          },
          { title: '只有摘要', url: 'https://b.example/2', snippet: '摘要2', summary: '摘要2', siteName: '站点B' },
          { title: '', url: '' },
        ],
        cost: 0.01,
      },
    }), async ({ config, requests }) => {
      const out = await t.deepSearchWeb(undefined, config, { query: '南京航空航天大学 智小航' });
      equal(requests[0].url, '/v1/tools/web-deep-search');
      deepEqual(requests[0].body, { query: '南京航空航天大学 智小航', count: 5 });
      equal(out.ok, true);
      equal(out.count, 2);
      equal(out.results[0].hasContent, true);
      equal(out.results[0].content, '# 标题\n\n正文ABC');
      equal(out.results[0].siteName, '站点A');
      equal(out.results[1].hasContent, false);
      equal(out.results[1].content, '');
      equal(out.results[1].snippet, '摘要2');
      equal(out.cost, 0.01);
    });
  });

  await check('deepSearchWeb：count 超 10 被收敛到 10；过滤参数透传', async () => {
    await withStubGateway((req, res) => jsonResponse(res, 200, { data: { results: [] } }),
      async ({ config, requests }) => {
        const out = await t.deepSearchWeb(undefined, config, {
          query: '南京航空航天大学', count: 99, blocked_domains: ['spam.example'], time_range: 'year', categories: ['it'],
        });
        equal(out.ok, true);
        equal(out.count, 0);
        equal(requests[0].body.count, 10);
        deepEqual(requests[0].body.blocked_domains, ['spam.example']);
        equal(requests[0].body.time_range, 'year');
        deepEqual(requests[0].body.categories, ['it']);
      });
  });

  await check('deep-search 渲染：正文截断、缺正文条目给出说明', () => {
    const { tools } = createHostFixture({});
    const def = tools.get('nuaa_web_deep_search');
    const longContent = '文'.repeat(6000);
    const text = def.output.render({ query: 'q' }, {
      ok: true, query: 'q', cost: 0.01,
      results: [
        { title: '有正文', url: 'https://a.example', snippet: '摘要', content: longContent, hasContent: true },
        { title: '抓取失败', url: 'https://b.example', snippet: '只有摘要', content: '', hasContent: false },
      ],
    }).map((b) => b.text).join('');
    assert(text.includes('有正文') && text.includes('https://a.example'), '缺正文条目信息');
    assert(!text.includes(longContent), '6000 字正文不应原样输出');
    assert(text.includes('正文已截断'), '应提示正文截断：' + text.slice(0, 200));
    assert(text.includes('抓取失败') && text.includes('正文抓取失败'), '缺正文时应说明');
    assert(text.includes('2 条'), '应写出条数');
  });

  await check('ai 检测：空 text / 非字符串在本地拒绝，不发请求', async () => {
    let hits = 0;
    await withStubGateway((req, res) => { hits += 1; jsonResponse(res, 200, { data: { overall_score: 0 } }); },
      async ({ config }) => {
        equal((await t.detectAiText(undefined, config, {})).error, 'TEXT_REQUIRED');
        equal((await t.detectAiText(undefined, config, { text: '   ' })).error, 'TEXT_REQUIRED');
        equal((await t.detectAiText(undefined, config, { text: 123 })).error, 'TEXT_REQUIRED');
        equal(hits, 0);
      });
  });

  await check('detectAiText：POST /tools/ai-detection，规范化 overallScore 与分段', async () => {
    await withStubGateway((req, res) => jsonResponse(res, 200, {
      data: {
        overall_score: 99,
        total_chars: 3480,
        segments: [
          { index: 0, chars: 2000, score: 99, excerpt: '首先……' },
          { index: 1, chars: 1480, score: 98, excerpt: '其次……' },
        ],
        billing_units: 2,
        cost: 10,
      },
    }), async ({ config, requests }) => {
      const out = await t.detectAiText(undefined, config, { text: '一段明显的AI八股文本。' });
      equal(requests[0].url, '/v1/tools/ai-detection');
      deepEqual(requests[0].body, { text: '一段明显的AI八股文本。' });
      equal(out.ok, true);
      equal(out.overallScore, 99);
      equal(out.totalChars, 3480);
      equal(out.segments.length, 2);
      equal(out.segments[0].score, 99);
      equal(out.segments[1].chars, 1480);
      equal(out.billingUnits, 2);
      equal(out.cost, 10, 'cost 原样透出，不在本地换算单位');
    });
  });

  await check('normalizeAiDetectPayload：缺 overall_score 视为 BAD_RESPONSE', () => {
    equal(t.normalizeAiDetectPayload({ data: { total_chars: 10 } }).error, 'BAD_RESPONSE');
    equal(t.normalizeAiDetectPayload({}).error, 'BAD_RESPONSE');
    const ok = t.normalizeAiDetectPayload({ data: { overall_score: 0, total_chars: 33, segments: [{ index: 0, chars: 33, score: 0, excerpt: 'x' }], billing_units: 1, cost: 5 } });
    equal(ok.ok, true);
    equal(ok.overallScore, 0, '0 分是合法值');
  });

  await check('ai 检测渲染：整篇分、分段分、参考声明都在', () => {
    const { tools } = createHostFixture({});
    const def = tools.get('nuaa_ai_detect');
    const text = def.output.render({ text: 'x' }, {
      ok: true, overallScore: 99, totalChars: 3480, billingUnits: 2, cost: 10,
      segments: [{ index: 0, chars: 2000, score: 99, excerpt: '首先，人工智能具有重要意义。'.repeat(10) }],
    }).map((b) => b.text).join('');
    assert(text.includes('整篇 99 分'), '缺整篇分：' + text);
    assert(text.includes('99 分') && text.includes('2000 字'), '缺分段分');
    assert(text.includes('仅供参考'), '缺参考声明');
    assert(text.includes('billing_units=2'), '缺计费单位');
    const failText = def.output.render({ text: 'x' }, { ok: false, error: 'CAMPUS_ONLY', hint: '仅限校内访问' })
      .map((b) => b.text).join('');
    assert(failText.includes('CAMPUS_ONLY') && failText.includes('仅限校内访问'), '失败渲染缺错误码/hint：' + failText);
  });

  await check('response 非 JSON 返回 BAD_JSON', async () => {
    await withStubGateway((req, res) => {
      res.writeHead(200, { 'content-type': 'text/html' });
      res.end('<html>oops</html>');
    }, async ({ config }) => {
      const out = await t.searchWeb(undefined, config, { query: '南京航空航天大学' });
      equal(out.ok, false);
      equal(out.error, 'BAD_JSON');
    });
  });
}
