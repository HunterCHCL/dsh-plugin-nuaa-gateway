// Pending ask map, HTTP ask protocol, and per-session sticky checks.
import * as plugin from '../../index.js';
import { createHostFixture } from '../fixtures/host.mjs';

const t = plugin.__testing;

export async function run({ check, equal, assert }) {
  t.resetState();

  await check('并发 pending ask 用 Map 保存、互不覆盖', async () => {
    const first = t.requestFallbackDecision('A failed', 'sess-a');
    const second = t.requestFallbackDecision('B failed', 'sess-b');
    equal(t.state.pendingAsks.size, 2, 'pending 数');
    const views = t.pendingAskViews();
    equal(views.length, 2);
    equal(views[0].detail, 'A failed');
    equal(views[0].sessionId, 'sess-a');
    equal(views[1].detail, 'B failed');
    let timers = t.pendingAskTimerState();
    equal(timers[0].hasTimer, true, '队首应启动 60s 计时');
    equal(timers[1].hasTimer, false, '排队 ask 不应提前启动 60s 计时');
    equal(t.settleAsk(views[0].id, 'cancel'), true);
    equal(await first, 'cancel');
    equal(t.state.pendingAsks.size, 1, 'settle 只删对应 ask');
    timers = t.pendingAskTimerState();
    equal(timers.length, 1);
    equal(timers[0].hasTimer, true, '队首结算后下一个 ask 才启动 60s 计时');
    equal(t.settleAsk(views[1].id, 'fallback-sticky'), true);
    equal(await second, 'fallback');
    assert(t.state.stickyFallback.has('sess-b'), 'sticky 应写给对应会话');
    equal(t.settleAsk('missing-ask', 'fallback'), false);
  });

  await check('AbortSignal 取消 pending ask 并清理计时器状态', async () => {
    const controller = new AbortController();
    const pending = t.requestFallbackDecision('C failed', 'sess-c', controller.signal);
    equal(t.state.pendingAsks.size, 1);
    controller.abort();
    equal(await pending, 'abort');
    equal(t.state.pendingAsks.size, 0);
    const already = await t.requestFallbackDecision('D failed', 'sess-d', controller.signal);
    equal(already, 'abort');
    equal(t.state.pendingAsks.size, 0);
  });

  await check('HTTP GET 返回全部 ask，POST 按 id 精确结算', async () => {
    const fixture = createHostFixture({});
    const askRoute = fixture.routes.get('/api/nuaa-gateway/ask');
    const first = t.requestFallbackDecision('alpha', 'sess-a');
    const second = t.requestFallbackDecision('beta', 'sess-b');
    const get1 = await askRoute.fetch(new Request('http://example.test/api/nuaa-gateway/ask'));
    equal(get1.status, 200);
    const body1 = await get1.json();
    equal(body1.asks.length, 2);
    equal(body1.ask.id, body1.asks[0].id);
    equal(body1.asks[0].sessionId, 'sess-a');

    const post1 = await askRoute.fetch(new Request('http://example.test/api/nuaa-gateway/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: body1.asks[0].id, action: 'fallback-sticky' }),
    }));
    equal(post1.status, 200);
    equal(await first, 'fallback');
    assert(t.state.stickyFallback.has('sess-a'), 'sticky 应写入 sess-a');
    equal(t.state.pendingAsks.size, 1, '第二个 ask 仍待处理');

    const get2 = await askRoute.fetch(new Request('http://example.test/api/nuaa-gateway/ask'));
    const body2 = await get2.json();
    equal(body2.asks.length, 1);
    equal(body2.asks[0].id, body1.asks[1].id);
    const post2 = await askRoute.fetch(new Request('http://example.test/api/nuaa-gateway/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: body2.asks[0].id, action: 'cancel' }),
    }));
    equal(post2.status, 200);
    equal(await second, 'cancel');
    equal(t.state.pendingAsks.size, 0);

    const stale = await askRoute.fetch(new Request('http://example.test/api/nuaa-gateway/ask', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ id: body1.asks[0].id, action: 'fallback' }),
    }));
    equal(stale.status, 409);
    const empty = await (await askRoute.fetch(new Request('http://example.test/api/nuaa-gateway/ask'))).json();
    equal(empty.asks.length, 0);
    equal(empty.ask, null);
  });

  await check('无 sessionId 的 sticky 不会写入会话 Map', async () => {
    t.state.stickyFallback.clear();
    const a = t.requestFallbackDecision('no-session', '');
    const views = t.pendingAskViews();
    equal(views.length, 1);
    t.settleAsk(views[0].id, 'fallback-sticky');
    equal(await a, 'fallback');
    equal(t.state.stickyFallback.size, 0);
  });
}
