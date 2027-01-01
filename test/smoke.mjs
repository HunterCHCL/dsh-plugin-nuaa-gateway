// NUAA gateway smoke test entry. Each case module awaits every check itself.
//
//   node test/smoke.mjs
//   SMOKE_LIVE=1 node test/smoke.mjs   # additionally requests the real /v1/me
//
// All tests are offline by default (a local 127.0.0.1 HTTP fixture is used for
// the quota transport). Node 20+ is required for global Request/Response.

import { createChecks, root } from './support.mjs';

const { record, check, equal, assert, deepEqual } = createChecks();
const cases = [
  ['1. 模块契约与纯函数', await import('./cases/core.mjs')],
  ['2. 凭证与额度传输', await import('./cases/credentials.mjs')],
  ['3. 补丁与模型配置', await import('./cases/config.mjs')],
  ['4. 模型目录、暴露范围与思考档位', await import('./cases/models.mjs')],
  ['5. Host 注册面与工具', await import('./cases/host-surface.mjs')],
  ['6. 回退状态机与投影', await import('./cases/fallback.mjs')],
  ['7. pending ask 与 HTTP 协议', await import('./cases/ask.mjs')],
  ['8. Client bundle 与交互辅助', await import('./cases/client.mjs')],
  ['9. 本地用量监测与真实单价推断', await import('./cases/usage.mjs')],
  ['10. 本地记录价格表', await import('./cases/price-book.mjs')],
  ['11. 网关目录拉取、动态模型与设置锁', await import('./cases/catalog.mjs')],
  ['12. 模型计价高峰时段规则', await import('./cases/price-schedules.mjs')],
  ['13. 智小航开放工具（联网搜索/网页抓取/深度搜索/AI率检测）', await import('./cases/web-tools.mjs')],
  ['14. 网关 HTTP 公共传输（超时/取消/上限/脱敏）', await import('./cases/gateway-http.mjs')],
  ['15. Client 生命周期守卫（状态灯定时器与回退弹窗 busy/alive）', await import('./cases/client-guards.mjs')],
  ['16. 清单、文档与构建', await import('./cases/build.mjs')],
  ['17. 真实网关（SMOKE_LIVE=1 才跑）', await import('./cases/live.mjs')],
];

for (const [title, module] of cases) {
  console.log('\n== ' + title + ' ==');
  try {
    await module.run({ check, equal, assert, deepEqual, root });
  } catch (error) {
    record.failed += 1;
    const message = error instanceof Error ? error.stack ?? error.message : String(error);
    record.failures.push(title + ': ' + message);
    console.log('  \u2717 ' + title + ' 套件异常  \u2014 ' + message);
  }
}

console.log('\n' + '-'.repeat(60));
console.log('通过 ' + record.passed + ' 项，失败 ' + record.failed + ' 项');
if (record.failed > 0) {
  console.log('\n失败明细：');
  for (const line of record.failures) console.log('  - ' + line);
  process.exitCode = 1;
}
