// Manifest, locale, docs, and build-script checks.
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { join } from 'node:path';

export async function run({ check, equal, assert, root }) {
  const pkg = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

  await check('package files 全部存在，DSH 清单字段有效', () => {
    for (const entry of pkg.files) {
      if (entry.includes('*')) continue;
      assert(existsSync(join(root, entry)), 'files 里有不存在的 ' + entry);
    }
    equal(pkg.dsh.bundle.patch, './cordis.patch.yml');
    equal(pkg.dsh.client.immediately, true);
    equal(pkg.scripts.test, 'node test/smoke.mjs');
    equal(pkg.scripts.build, 'node scripts/build.mjs');
    // 范围需同时覆盖 0.3.x 与 0.4.0-alpha.1+（含 0.4.0-rc.1）。
    equal(pkg.engines.dsh, '^0.3.0-rc.2 || ^0.4.0-alpha.1');
    assert(Array.isArray(pkg.dsh.client.inject), 'dsh.client.inject 应为数组');
    assert(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-layout'),
      'dsh.client.inject 缺少 @deepseek-ai/dsh-client-ui-layout');
    assert(pkg.dsh.client.inject.includes('@deepseek-ai/dsh-client-ui-conversation'),
      'dsh.client.inject 缺少 @deepseek-ai/dsh-client-ui-conversation');
    assert(pkg.files.includes('src'), '分发的源码模块应在 files 里');
    assert(pkg.files.includes('test'), '测试应在 files 里');
    equal(typeof pkg.version, 'string');
  });

  await check('locale 是合法 JSON、带 meta，且提到五个工具', () => {
    for (const name of readdirSync(join(root, 'locale'))) {
      const meta = JSON.parse(readFileSync(join(root, 'locale', name), 'utf8')).meta;
      assert(meta?.title && meta?.description, name + ' 缺 meta');
      assert(/五|5|five/i.test(meta.description), name + ' 的工具数应为 5');
    }
  });

  await check('docs 里有指南、多模态通知、架构、评审与交接文档', () => {
    for (const name of ['API-KEY-GUIDE.md', 'MULTIMODAL-NOTICE.md', 'ARCHITECTURE.md', 'CODE-REVIEW.md', 'HANDOFF.md', 'WORKLOG.md']) {
      assert(existsSync(join(root, 'docs', name)), '缺少 docs/' + name);
    }
    assert(existsSync(join(root, 'AGENTS.md')), '缺少 AGENTS.md');
  });

  await check('产物名由 dsh.artifact.dir 显式声明', () => {
    const dir = pkg.dsh?.artifact?.dir;
    assert(typeof dir === 'string' && dir.length > 0, '缺少 dsh.artifact.dir');
    equal(dir, 'dsh-plugin-nuaa-gateway');
    assert(dir !== pkg.name.split('/').pop(), 'artifact.dir 不该等于包名末段');
  });

  const distRootForCheck = join(root, '..', 'dist');
  if (!existsSync(distRootForCheck)) {
    console.log('  - 跳过 dist 野生产物检查（还没有构建，不计为通过）');
  } else await check('dist/ 里没有名字相近的野生产物', () => {
    const distRoot = join(root, '..', 'dist');
    const expectedDir = pkg.dsh.artifact.dir;
    const expectedZip = expectedDir + '-' + pkg.version + '.zip';
    const entries = readdirSync(distRoot);
    const strayDirs = entries.filter((name) => {
      if (name === expectedDir) return false;
      if (!name.includes('-nuaa-gateway')) return false;
      return statSync(join(distRoot, name)).isDirectory();
    });
    const strayZips = entries.filter((name) => {
      if (!name.endsWith('-' + pkg.version + '.zip')) return false;
      return name !== expectedZip;
    });
    assert(strayDirs.length === 0, '有名字相近的目录：' + strayDirs.join(', '));
    assert(strayZips.length === 0, '有同版本错名的 zip：' + strayZips.join(', '));
    return undefined;
  });

  await check('构建脚本保留 vendor、带上 package.json，并在构建前生成 client.js', () => {
    const text = readFileSync(join(root, 'scripts', 'build.mjs'), 'utf8');
    assert(text.includes('artifact.dir'), '构建脚本没读 artifact.dir');
    assert(text.includes('缺少 dsh.artifact.dir'), '构建脚本没有拒绝猜名字的保护');
    assert(/copy\(['"]package\.json['"]\)/.test(text), '构建脚本没有显式复制 package.json');
    assert(text.includes('buildClientBundle(root)'), '构建脚本没有重新生成 client.js');
    assert(text.includes('preserved'), '没有变量保存抢救的 vendor 内容');
    assert(/rmSync\(distDir/.test(text), '没有清空产物目录');
    assert(/writeFileSync/.test(text), '没有把 vendor 写回去');
    assert(text.includes('重新生成 client.js') && text.includes('dry-run 不写盘'), 'dry-run 输出应说明 client 重建');
  });

  await check('构建脚本在 Compress-Archive 不可用时回退 pwsh / tar.exe', () => {
    const text = readFileSync(join(root, 'scripts', 'build.mjs'), 'utf8');
    assert(text.includes('function createZip'), '缺少 createZip 回退');
    assert(text.includes("powerShell('pwsh')"), '缺少 pwsh 回退');
    assert(text.includes("'tar.exe'"), '缺少 tar.exe 回退');
    assert(text.includes('无法生成 zip'), '回退全部失败时应给出明确错误');
  });
  await check('Client 生成脚本存在并负责单文件打包', () => {
    const script = readFileSync(join(root, 'scripts', 'build-client.mjs'), 'utf8');
    assert(script.includes('renderClientBundle'), '缺少 renderClientBundle');
    assert(script.includes('writeFileSync'), '缺少写盘');
    assert(script.includes('__ModuleLoader__'), '生成物应注册 DSH 模块加载器');
    const client = readFileSync(join(root, 'client.js'), 'utf8');
    for (const slot of ['shell.overlay', 'conversation.input.left']) {
      assert(client.includes(slot), '生成 client.js 缺少槽位 ' + slot);
    }
    assert(client.startsWith('/* Generated by scripts/build-client.mjs'), 'client.js 应有生成物标记');
  });
}
