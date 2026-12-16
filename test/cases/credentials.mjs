// Credential resolution and quota URL/HTTP plumbing checks.
import http from 'node:http';
import * as plugin from '../../index.js';

const t = plugin.__testing;

export async function run({ check, equal, assert }) {
  t.resetState();

  await check('apiKey 优先于环境变量', () => {
    process.env.SMOKE_KEY_A = 'sk-from-env';
    equal(t.gatewayKey({ apiKey: 'sk-direct', apiKeyEnv: 'SMOKE_KEY_A' }), 'sk-direct');
    delete process.env.SMOKE_KEY_A;
  });
  await check('apiKeyEnv 生效', () => {
    process.env.SMOKE_KEY_B = 'sk-env-b';
    equal(t.gatewayKey({ apiKeyEnv: 'SMOKE_KEY_B' }), 'sk-env-b');
    delete process.env.SMOKE_KEY_B;
  });
  await check('都没有时返回空串', () => {
    equal(t.gatewayKey({ apiKeyEnv: 'SMOKE_DEFINITELY_UNSET' }), '');
    equal(t.gatewayKey(undefined), process.env.NUAA_GATEWAY_KEY?.trim() ?? '');
  });
  await check('凭证服务里的钥匙优先于环境变量', async () => {
    process.env.SMOKE_KEY_C = 'sk-from-env';
    const ctx = {
      get(name) {
        if (name !== 'credentials') return undefined;
        return { async resolve(ref) { return ref === 'SMOKE_KEY_C' ? { value: 'sk-from-store' } : undefined; } };
      },
    };
    equal(await t.resolveGatewayKey(ctx, { apiKeyEnv: 'SMOKE_KEY_C' }), 'sk-from-store');
    delete process.env.SMOKE_KEY_C;
  });
  await check('凭证服务缺席或抛错时退回环境变量', async () => {
    process.env.SMOKE_KEY_D = 'sk-env-d';
    equal(await t.resolveGatewayKey(undefined, { apiKeyEnv: 'SMOKE_KEY_D' }), 'sk-env-d');
    const throwing = { get: () => ({ async resolve() { throw new Error('store down'); } }) };
    equal(await t.resolveGatewayKey(throwing, { apiKeyEnv: 'SMOKE_KEY_D' }), 'sk-env-d');
    const empty = { get: () => ({ async resolve() { return { value: '' }; } }) };
    equal(await t.resolveGatewayKey(empty, { apiKeyEnv: 'SMOKE_KEY_D' }), 'sk-env-d');
    delete process.env.SMOKE_KEY_D;
  });
  await check('apiKey 仍然压过凭证服务', async () => {
    const ctx = { get: () => ({ async resolve() { return { value: 'sk-from-store' }; } }) };
    equal(await t.resolveGatewayKey(ctx, { apiKey: 'sk-direct', apiKeyEnv: 'SMOKE_KEY_E' }), 'sk-direct');
  });
  await check('baseURL 去掉尾部斜杠', () => {
    equal(t.gatewayBase({ baseURL: 'https://example.test/v1///' }), 'https://example.test/v1');
    equal(t.gatewayBase(undefined), 'https://token.nuaa.edu.cn/v1');
  });
  await check('额度 URL 保留 protocol 与 port，拒绝非 http(s)', () => {
    const plain = t.gatewayAccountUrl(undefined);
    equal(plain.protocol, 'https:');
    equal(plain.pathname, '/v1/me');
    const local = t.gatewayAccountUrl({ baseURL: 'http://127.0.0.1:8080/v1/' });
    equal(local.protocol, 'http:');
    equal(local.port, '8080');
    equal(local.pathname, '/v1/me');
    equal(t.gatewayAccountUrl({ baseURL: 'ftp://example.test/v1' }), null);
    equal(t.gatewayAccountUrl({ baseURL: 'not a url' }), null);
  });

  await check('fetchGatewayAccount 能访问自定义 http://127.0.0.1:port 的 /v1/me', async () => {
    let seenAuth = '';
    const server = http.createServer((req, res) => {
      seenAuth = String(req.headers.authorization ?? '');
      if (req.url === '/v1/me') {
        res.writeHead(200, { 'content-type': 'application/json' });
        res.end(JSON.stringify({ budget_max: 10, budget_spent: 2.4, wallet_balance: 1 }));
      } else {
        res.writeHead(404, { 'content-type': 'text/plain' });
        res.end('no');
      }
    });
    await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
    const port = server.address().port;
    try {
      const result = await t.fetchGatewayAccount(undefined, {
        baseURL: 'http://127.0.0.1:' + port + '/v1',
        apiKey: 'sk-local',
      });
      equal(result.ok, true);
      equal(result.account.budget_max, 10);
      equal(seenAuth, 'Bearer sk-local');
      const view = t.quotaView(result.account);
      equal(view.ok, true);
      const missing = await t.fetchGatewayAccount(undefined, {
        baseURL: 'http://127.0.0.1:' + port + '/missing',
        apiKey: 'sk-local',
      });
      equal(missing.ok, false);
      assert(String(missing.error).includes('HTTP 404'), '404 should surface as HTTP 404');
    } finally {
      await new Promise((resolve) => server.close(resolve));
    }
  });
}
