// Fallback state machine, history projection, and pass-through regressions.
import * as plugin from '../../index.js';
import { failStream, okStream, forbiddenFallbackLlm } from '../fixtures/host.mjs';

const t = plugin.__testing;

async function collect(iterable) {
  const out = [];
  for await (const chunk of iterable) out.push(chunk);
  return out;
}

function bad(code, extra = {}) {
  return { code, message: code + ' failure', ...extra };
}

export async function run({ check, equal, assert }) {
  t.resetState();

  await check('IMAGE_OFFLOAD_REQUIRED 原样上抛，不触发回退弹窗', async () => {
    const failure = {
      code: 'IMAGE_OFFLOAD_REQUIRED',
      message: 'pi-ai request images exceed the route image budget; 10 more oldest occurrence(s) must be offloaded.',
      offloadImages: 10,
    };
    const { llm, calls } = forbiddenFallbackLlm();
    const out = await collect(t.withFallback(
      { llm },
      { provider: 'nuaa', model: 'm', sessionId: 's-img' },
      () => failStream(failure),
      { delay: async () => {}, requestFallbackDecision: async () => { throw new Error('must not ask'); } },
    ));
    equal(out.length, 1, 'chunk 数');
    equal(out[0].type, 'finish');
    equal(out[0].reason.kind, 'error');
    equal(out[0].reason.failure.code, 'IMAGE_OFFLOAD_REQUIRED');
    equal(out[0].reason.failure.offloadImages, 10);
    equal(out[0].reason.failure, failure, '必须是同一个 failure 对象');
    equal(calls.stream, 0);
  });

  await check('CONTEXT_WINDOW_EXCEEDED 原样上抛，DSH 溢出压缩能收到', async () => {
    const failure = { code: 'CONTEXT_WINDOW_EXCEEDED', message: 'Requested token count exceeds maximum context length' };
    const { llm, calls } = forbiddenFallbackLlm();
    const out = await collect(t.withFallback(
      { llm },
      { provider: 'nuaa', model: 'm', sessionId: 's-ctx' },
      () => failStream(failure),
      { delay: async () => {}, requestFallbackDecision: async () => { throw new Error('must not ask'); } },
    ));
    equal(out.length, 1);
    equal(out[0].reason.kind, 'error');
    equal(out[0].reason.failure.code, 'CONTEXT_WINDOW_EXCEEDED');
    equal(out[0].reason.failure, failure);
    equal(calls.stream, 0);
  });

  await check('483 + 校内可达（注入探测）会快速重试，不弹窗', async () => {
    const script = ['483', '483', 'ok'];
    let call = 0;
    let confirms = 0;
    let asked = 0;
    async function* upstream() {
      const step = script[call] ?? 'ok';
      call += 1;
      if (step === '483') {
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 483, message: '仅限校内访问' } } };
        return;
      }
      yield { type: 'text-delta', index: 0, text: 'recovered' };
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
    const ctx = { llm: { stream() { return upstream(); } } };
    const chunks = await collect(t.withFallback(
      ctx,
      { provider: 'nuaa', model: 'm', sessionId: 's-483' },
      () => upstream(),
      {
        delay: async () => {},
        confirmOffCampus: async () => { confirms += 1; return false; },
        requestFallbackDecision: async () => { asked += 1; return 'cancel'; },
      },
    ));
    equal(call, 3, '应当两次 483 + 一次成功');
    equal(confirms, 2, '每次 483 后都应确认校内可达');
    equal(asked, 0, '重试成功不应弹窗');
    equal(chunks.at(-1).type, 'finish');
    equal(chunks.at(-1).reason.kind, 'stop');
  });

  await check('不可重试 AUTH 只尝试 1 次，文案为“尝试 1 次”', async () => {
    let detail = '';
    let fallbackCalls = 0;
    const ctx = {
      llm: {
        stream() {
          fallbackCalls += 1;
          return okStream('official');
        },
      },
    };
    const out = await collect(t.withFallback(
      ctx,
      { provider: 'nuaa', model: 'm', sessionId: 's-auth' },
      () => failStream({ code: 'AUTH', status: 401, message: 'bad key' }),
      {
        delay: async () => {},
        requestFallbackDecision: async (d) => { detail = d; return 'fallback'; },
      },
    ));
    equal(detail, 'AUTH 401: bad key · 尝试 1 次');
    equal(fallbackCalls, 1);
    equal(out.at(-1).reason.kind, 'stop');
    assert(t.state.lastFallback.includes(' → deepseek-official/deepseek-flash'), '最近回退应被记录');
    assert(t.state.lastFallback.includes('(ok)'), '成功的官方回退应记录 ok');
  });

  await check('三次可重试失败后文案为“尝试 3 次”', async () => {
    let retries = 0;
    let fallbackCalls = 0;
    let detail = '';
    const ctx = {
      llm: {
        stream(options) {
          if (options[t.RETRY] === true) {
            retries += 1;
            return failStream(bad('TRANSPORT'));
          }
          fallbackCalls += 1;
          return okStream('official');
        },
      },
    };
    const out = await collect(t.withFallback(
      ctx,
      { provider: 'nuaa', model: 'm', sessionId: 's-three' },
      () => failStream(bad('TRANSPORT')),
      {
        delay: async () => {},
        requestFallbackDecision: async (d) => { detail = d; return 'fallback'; },
      },
    ));
    equal(retries, 2, '重试次数');
    equal(fallbackCalls, 1, '官方回退次数');
    assert(detail.endsWith('尝试 3 次'), '实际文案: ' + detail);
    equal(out.at(-1).reason.kind, 'stop');
  });

  await check('取消/abort 不消费官方额度，返回 aborted finish', async () => {
    let fallbackCalled = 0;
    const ctx = { llm: { stream() { fallbackCalled += 1; return okStream(); } } };
    const out = await collect(t.withFallback(
      ctx,
      { provider: 'nuaa', model: 'm', sessionId: 's-abort' },
      () => failStream({ code: 'AUTH', message: 'bad' }),
      { delay: async () => {}, requestFallbackDecision: async () => 'abort' },
    ));
    equal(fallbackCalled, 0);
    equal(out.at(-1).reason.kind, 'aborted');
    equal(out.at(-1).reason.failure.code, 'ABORTED');
  });

  await check('已输出内容后流自然结束但没有 finish：合成 TRANSPORT 终态', async () => {
    async function* partial() {
      yield { type: 'text-delta', index: 0, text: 'half' };
    }
    const out = await collect(t.attemptOnce(partial()));
    equal(out.length, 2);
    equal(out[0].type, 'text-delta');
    equal(out[1].type, 'finish');
    equal(out[1].reason.kind, 'error');
    equal(out[1].reason.failure.code, 'TRANSPORT');
  });

  await check('483 且确认校外：不重试、立即询问，取消后返回 declined', async () => {
    let calls = 0;
    let confirms = 0;
    let asked = 0;
    let detail = '';
    async function* upstream() {
      calls += 1;
      yield { type: 'finish', reason: { kind: 'error', failure: { status: 483, message: '仅限校内访问' } } };
    }
    const ctx = { llm: { stream() { return upstream(); } } };
    const out = await collect(t.withFallback(
      ctx,
      { provider: 'nuaa', model: 'm', sessionId: 's-483-off' },
      () => upstream(),
      {
        delay: async () => {},
        confirmOffCampus: async () => { confirms += 1; return true; },
        requestFallbackDecision: async (d) => { asked += 1; detail = d; return 'cancel'; },
      },
    ));
    equal(calls, 1, '确认校外不应重试');
    equal(confirms, 1);
    equal(asked, 1);
    assert(detail.includes('尝试 1 次'), detail);
    assert(detail.includes('483'), detail);
    equal(out.at(-1).reason.failure.code, 'NUAA_FALLBACK_DECLINED');
  });

  await check('483 重试用尽（4 次尝试）后进入询问并报告实际次数', async () => {
    const script = ['483', '483', '483', '483'];
    let calls = 0;
    let confirms = 0;
    let asked = 0;
    let detail = '';
    async function* upstream() {
      const step = script[calls] ?? '483';
      calls += 1;
      if (step === '483') {
        yield { type: 'finish', reason: { kind: 'error', failure: { status: 483, message: '仅限校内访问' } } };
        return;
      }
      yield { type: 'finish', reason: { kind: 'stop' } };
    }
    const ctx = { llm: { stream() { return upstream(); } } };
    const out = await collect(t.withFallback(
      ctx,
      { provider: 'nuaa', model: 'm', sessionId: 's-483-exhaust' },
      () => upstream(),
      {
        delay: async () => {},
        confirmOffCampus: async () => { confirms += 1; return false; },
        requestFallbackDecision: async (d) => { asked += 1; detail = d; return 'cancel'; },
      },
    ));
    equal(calls, 4, '1 次原始 + 3 次 483 重试');
    equal(confirms, 4, '初始确认 + 每次 483 重试后的确认');
    equal(asked, 1);
    assert(detail.includes('尝试 4 次'), detail);
    equal(out.at(-1).reason.failure.code, 'NUAA_FALLBACK_DECLINED');
  });

  await check('官方回退已输出后 error finish 记 failed 而不是 ok', async () => {
    let detail = '';
    const ctx = {
      llm: {
        stream() {
          return (async function* () {
            yield { type: 'text-delta', index: 0, text: 'half' };
            yield { type: 'finish', reason: { kind: 'error', failure: { code: 'AUTH', message: 'late failure' } } };
          })();
        },
      },
    };
    const out = await collect(t.withFallback(
      ctx,
      { provider: 'nuaa', model: 'm', sessionId: 's-partial' },
      () => failStream({ code: 'AUTH', message: 'primary' }),
      { delay: async () => {}, requestFallbackDecision: async (d) => { detail = d; return 'fallback'; } },
    ));
    equal(out.at(-1).reason.kind, 'error');
    equal(out.at(-1).reason.failure.code, 'AUTH');
    assert(t.state.lastFallback.includes('(failed)'), t.state.lastFallback);
    assert(!t.state.lastFallback.includes('(ok)'), t.state.lastFallback);
    assert(detail.includes('尝试 1 次'));
  });
  await check('fallbackOptionsFor 保留 provider/model、去掉 replayState 与 reasoning', () => {
    const history = [
      { role: 'system', source: { kind: 'system-prompt' }, content: [{ type: 'text', text: 'SYS' }] },
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '读 README' }] },
      {
        role: 'assistant',
        source: { kind: 'model', provider: 'nuaa', model: 'm', replayState: { any: 1 } },
        content: [{ type: 'reasoning', text: 'hidden' }, { type: 'tool-call', id: 'call_1', name: 'read', arguments: '{}' }],
      },
      { role: 'tool', source: { kind: 'tool', callId: 'call_1' }, toolCallId: 'call_1', content: [{ type: 'text', text: 'README 内容' }] },
      {
        role: 'assistant',
        source: { kind: 'model', provider: 'nuaa', model: 'm' },
        content: [{ type: 'text', text: '完成' }],
      },
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: '继续' }] },
    ];
    const projected = t.fallbackOptionsFor({ provider: 'nuaa', model: 'm', messages: history, system: 'TOP', tools: [] }, 'AUTH 401');
    assert(projected.system.startsWith('TOP'), '原 system 应保留');
    assert(projected.system.includes('自动切换'), '应追加切换通知');
    const calls = projected.messages.find((m) => m.role === 'assistant' && m.content.some((b) => b.type === 'tool-call'));
    equal(calls.source.kind, 'model');
    equal(calls.source.provider, 'nuaa');
    equal(calls.source.model, 'm');
    assert(!('replayState' in calls.source), 'replayState 应被移除');
    assert(!projected.messages.some((m) => (m.content ?? []).some((b) => b.type === 'reasoning')), 'reasoning 应被移除');
    const declared = t.declaredToolCallIds(projected.messages);
    assert(declared.has('call_1'), 'tool call 应保留');
    equal(projected.messages.filter((m) => m.role === 'tool').length, 1);
  });

  await check('孤儿 tool 结果被剔除，textOnlyMessages 把 tool 折成 user', () => {
    const orphaned = [
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] },
      { role: 'tool', source: { kind: 'tool', callId: 'call_x' }, toolCallId: 'call_x', content: [{ type: 'text', text: '孤儿结果' }] },
    ];
    const projected = t.fallbackOptionsFor({ messages: orphaned, provider: 'nuaa', model: 'x' }, 't').messages;
    equal(projected.filter((m) => m.role === 'tool').length, 0);
    equal(projected.length, 1);

    const history = [
      { role: 'user', source: { kind: 'user' }, content: [{ type: 'text', text: 'hi' }] },
      { role: 'assistant', source: { kind: 'model', provider: 'nuaa', model: 'm' }, content: [{ type: 'text', text: 'calling' }] },
      { role: 'tool', source: { kind: 'tool', callId: 'c1' }, toolCallId: 'c1', content: [{ type: 'text', text: 'tool output' }] },
    ];
    const out = t.textOnlyMessages(history);
    const roles = out.map((m) => m.role);
    assert(!roles.includes('tool'), '不能留下 tool 角色');
    assert(!roles.includes('assistant'), '不能留下 assistant 角色');
    assert(out.some((m) => (m.content[0]?.text ?? '').startsWith('[tool result]')), '工具文本应折叠');
  });
}
