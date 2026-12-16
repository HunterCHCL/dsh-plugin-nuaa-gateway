// Optional real-gateway check: only runs when SMOKE_LIVE=1.
import * as plugin from '../../index.js';

const t = plugin.__testing;

export async function run({ check, equal, assert }) {
  if (process.env.SMOKE_LIVE !== '1') {
    console.log('  - 已跳过（要跑真实请求请设 SMOKE_LIVE=1）');
    return;
  }
  const key = process.env.NUAA_GATEWAY_KEY?.trim() ?? '';
  if (key === '') {
    console.log('  - 跳过：没有 NUAA_GATEWAY_KEY');
    return;
  }
  const response = await fetch('https://token.nuaa.edu.cn/v1/me', {
    headers: { authorization: 'Bearer ' + key },
  });
  await check('/v1/me 返回 200', () => equal(response.status, 200));
  let account = null;
  await check('能解析 /v1/me', async () => {
    account = await response.json();
    assert(account !== null && typeof account === 'object', '响应不是对象');
    return 'ok';
  });
  await check('/v1/me 字段齐全且能格式化', () => {
    for (const field of ['budget_max', 'budget_spent', 'wallet_balance', 'budget_reset_at']) {
      assert(field in account, '缺字段 ' + field);
    }
    const view = t.quotaView(account);
    equal(view.ok, true);
    return view.text;
  });

  const modelsResponse = await fetch('https://token.nuaa.edu.cn/v1/models', {
    headers: { authorization: 'Bearer ' + key },
  });
  await check('/v1/models 列出全部内置 NUAA 模型', async () => {
    equal(modelsResponse.status, 200);
    const body = await modelsResponse.json();
    const entries = Array.isArray(body) ? body : (Array.isArray(body?.data) ? body.data : []);
    const listed = new Set(entries.map(entry => entry?.id));
    const missing = t.NUAA_MODEL_IDS.filter(id => !listed.has(id));
    assert(missing.length === 0, '网关目录缺少内置模型：' + missing.join(', '));
    return '列出 ' + String(listed.size) + ' 个模型，内置 19 个全部在列';
  });
}
