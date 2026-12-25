// Shared gateway HTTP transport: wall-clock timeout, cancellation, size limit,
// credential redaction, and the route-level catch redaction.
import http from 'node:http';
import { requestGatewayJson, redactSecrets } from '../../src/host/gateway-http.js';
import { registerRoutes } from '../../src/host/routes.js';

async function withServer(handler, fn) {
  const sockets = new Set();
  const server = http.createServer(handler);
  server.on('connection', (socket) => {
    sockets.add(socket);
    socket.on('close', () => sockets.delete(socket));
  });
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const base = 'http://127.0.0.1:' + String(server.address().port) + '/';
  try {
    return await fn(base);
  } finally {
    for (const socket of sockets) socket.destroy();
    await new Promise((resolve) => server.close(resolve));
  }
}

export async function run({ check, equal, assert }) {
  await check('redactSecrets：sk- 形态、Bearer 令牌与给定原始密钥都会脱敏', () => {
    equal(
      redactSecrets('rejected sk-SECRETSECRET123 Bearer abc.def'),
      'rejected sk-*** Bearer ***',
    );
    equal(redactSecrets('raw key plain-key-98765 in message', ['plain-key-98765']), 'raw key *** in message');
    equal(redactSecrets('short secret ab stays', ['ab']), 'short secret ab stays', '过短的原始串不参与替换');
    equal(redactSecrets(undefined), '');
  });

  await check('requestGatewayJson：慢速滴水响应也会被壁钟超时截断（非空闲超时）', async () => {
    let ticks = 0;
    const result = await withServer((req, res) => {
      res.on('error', () => {});
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{');
      const timer = setInterval(() => {
        ticks += 1;
        if (!res.destroyed) res.write(' ');
      }, 25);
      res.on('close', () => clearInterval(timer));
    }, async (base) => {
      const started = Date.now();
      const out = await requestGatewayJson({ url: new URL(base), timeoutMs: 140 });
      const elapsed = Date.now() - started;
      assert(elapsed < 1200, '壁钟超时应及时返回，实际 ' + String(elapsed) + ' ms');
      return out;
    });
    equal(result.ok, false);
    equal(result.kind, 'timeout');
    equal(result.error, 'TIMEOUT');
    assert(ticks >= 1, '服务端应已开始慢速发送');
  });

  await check('requestGatewayJson：已取消与请求中取消都返回 ABORTED，且取消后不再发请求', async () => {
    let hits = 0;
    await withServer((req, res) => {
      hits += 1;
      res.on('error', () => {});
      res.writeHead(200, { 'content-type': 'application/json' });
      res.write('{');
    }, async (base) => {
      const before = await requestGatewayJson({ url: new URL(base), signal: AbortSignal.abort(), timeoutMs: 2000 });
      equal(before.ok, false);
      equal(before.kind, 'aborted');
      equal(before.error, 'ABORTED');
      await new Promise((resolve) => setTimeout(resolve, 30));
      equal(hits, 0, '预取消的 signal 不应发起请求');

      const controller = new AbortController();
      const pending = requestGatewayJson({ url: new URL(base), signal: controller.signal, timeoutMs: 2000 });
      setTimeout(() => controller.abort(), 40);
      const during = await pending;
      equal(during.ok, false);
      equal(during.kind, 'aborted');
      equal(during.error, 'ABORTED');
      equal(hits, 1, '请求中取消只应产生一次请求');
    });
  });

  await check('requestGatewayJson：响应体超上限先结算 RESPONSE_TOO_LARGE 再销毁，不被后续事件改写', async () => {
    const result = await withServer((req, res) => {
      res.on('error', () => {});
      res.writeHead(200, { 'content-type': 'application/json' });
      res.end(Buffer.alloc(4096, 0x78));
    }, async (base) => requestGatewayJson({ url: new URL(base), maxBytes: 128, timeoutMs: 2000 }));
    equal(result.ok, false);
    equal(result.kind, 'too_large');
    equal(result.error, 'RESPONSE_TOO_LARGE');
    equal(result.limit, 128);
    assert(result.message.includes('128'), '超上限消息应带上限：' + result.message);
  });

  await check('requestGatewayJson：非 200 正文中的密钥被脱敏，结果不含原始密钥', async () => {
    const result = await withServer((req, res) => {
      res.writeHead(401, { 'content-type': 'text/plain' });
      res.end('rejected sk-SECRETSECRET123 Bearer token.abc plain-key-98765');
    }, async (base) => requestGatewayJson({
      url: new URL(base),
      timeoutMs: 2000,
      secrets: ['plain-key-98765'],
    }));
    equal(result.ok, false);
    equal(result.kind, 'http');
    equal(result.status, 401);
    equal(result.error, 'HTTP 401');
    assert(!result.text.includes('SECRETSECRET123'), 'sk 密钥泄露：' + result.text);
    assert(!result.text.includes('token.abc'), 'Bearer 令牌泄露：' + result.text);
    assert(!result.text.includes('plain-key-98765'), '原始密钥泄露：' + result.text);
    assert(result.text.includes('sk-***') && result.text.includes('Bearer ***'), '应保留脱敏标记：' + result.text);
    assert(!JSON.stringify(result).includes('plain-key-98765'), '结果对象不应带原始密钥');
  });

  await check('路由 catch：/models/fetch 异常 message 透出前经过公共 redactSecrets', async () => {
    const routes = new Map();
    const ctx = {
      inject(deps, cb) {
        cb({
          connection: { fetch: { register(route) { routes.set(route.path, route); } } },
          effect(fn) { return fn(); },
        });
      },
    };
    registerRoutes(ctx, {}, null, null, {
      refresh() {
        throw new Error('refresh failed: sk-ROUTESECRET123 Bearer plain-route-key-98765');
      },
    }, null, null);
    const registered = routes.get('/api/nuaa-gateway/models/fetch');
    assert(registered !== null && registered !== undefined);
    const response = await registered.fetch(new Request('http://127.0.0.1/api/nuaa-gateway/models/fetch', { method: 'POST' }));
    equal(response.status, 502);
    const body = await response.json();
    equal(body.error, 'FETCH_FAILED');
    assert(!String(body.message).includes('ROUTESECRET123'), 'sk 密钥泄露：' + body.message);
    assert(!String(body.message).includes('plain-route-key-98765'), 'Bearer 令牌泄露：' + body.message);
    assert(String(body.message).includes('sk-***') && String(body.message).includes('Bearer ***'),
      '应保留脱敏标记：' + body.message);
  });
}
