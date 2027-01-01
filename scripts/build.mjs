// 重建 dist/ 分发包。
//
//   node scripts/build.mjs              # 重建 dist/ 和 zip
//   node scripts/build.mjs --no-zip     # 只重建目录
//   node scripts/build.mjs --dry-run    # 只报告要做什么，不写盘
//
// 产物名来自 package.json 的 dsh.artifact.dir，**不是**包名的最后一段：
// 包名是 @local/dsh-nuaa-gateway，而历史产物目录一直叫 dsh-plugin-nuaa-gateway，
// 直接用包名会另起一个目录、并且把 vendor/ 里的安装器孤立在旧目录里（曾经就这么翻车过）。
//
// 设计前提：仓库里只有一份补丁模板（根目录 cordis.patch.yml），已经改成两处都读
// 环境变量，所以 dist 版与源码版内容相同，这里不再生成第二份。
// 唯一只存在于 dist 或需要保留的第三方安装器在 vendor/：先抢救、再放回，重建不会弄丢。

import {
  copyFileSync, existsSync, mkdirSync, readFileSync, readdirSync,
  rmSync, statSync, writeFileSync,
} from 'node:fs';
import { execFileSync } from 'node:child_process';
import { dirname, join, relative } from 'node:path';
import { fileURLToPath } from 'node:url';
import { buildClientBundle } from './build-client.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const root = dirname(here);
const manifest = JSON.parse(readFileSync(join(root, 'package.json'), 'utf8'));

const artifactDir = manifest.dsh?.artifact?.dir;
if (typeof artifactDir !== 'string' || artifactDir === '') {
  console.error('[build] package.json 缺少 dsh.artifact.dir，拒绝猜产物名（猜错会建出第二个目录）');
  process.exit(1);
}

const distRoot = join(root, '..', 'dist');
const distDir = join(distRoot, artifactDir);
const zipPath = join(distRoot, `${artifactDir}-${manifest.version}.zip`);

const wantZip = !process.argv.includes('--no-zip');
const dryRun = process.argv.includes('--dry-run');

/** Escape a value for a single-quoted PowerShell literal. */
function quotePowerShell(value) {
  return String(value).replace(/'/g, "''");
}

/**
 * Create the distribution zip with whichever backend exists on this machine.
 * Windows PowerShell 5's Compress-Archive module can be unavailable; pwsh
 * (PowerShell 7+) and the built-in bsdtar -a are the fallbacks.
 */
function createZip(distDir, zipPath, distRoot, artifactDir) {
  rmSync(zipPath, { force: true });
  const powerShell = (exe) => ({
    name: exe + ' Compress-Archive',
    cmd: exe,
    args: ['-NoLogo', '-NoProfile', '-NonInteractive', '-Command',
      "Compress-Archive -LiteralPath '" + quotePowerShell(distDir) +
      "' -DestinationPath '" + quotePowerShell(zipPath) + "' -Force"],
  });
  const attempts = [
    powerShell('powershell.exe'),
    powerShell('pwsh'),
    { name: 'tar.exe -a', cmd: 'tar.exe', args: ['-a', '-c', '-f', zipPath, '-C', distRoot, artifactDir] },
  ];
  const failures = [];
  for (const attempt of attempts) {
    try {
      execFileSync(attempt.cmd, attempt.args, { stdio: 'ignore' });
    } catch (error) {
      failures.push(attempt.name + ': ' + (error instanceof Error ? error.message.split('\n')[0] : String(error)));
      rmSync(zipPath, { force: true });
      continue;
    }
    if (existsSync(zipPath) && statSync(zipPath).size > 0) return attempt.name;
    failures.push(attempt.name + ': no zip produced');
    rmSync(zipPath, { force: true });
  }
  throw new Error('[build] 无法生成 zip：' + failures.join(' | '));
}

/** 递归列出目录下的相对路径。 */
function walk(dir, base = dir) {
  const out = [];
  for (const entry of readdirSync(dir, { withFileTypes: true })) {
    const full = join(dir, entry.name);
    if (entry.isDirectory()) out.push(...walk(full, base));
    else out.push(relative(base, full));
  }
  return out;
}

/** 复制一个相对路径到 dist。 */
function copy(rel) {
  const to = join(distDir, rel);
  mkdirSync(dirname(to), { recursive: true });
  copyFileSync(join(root, rel), to);
}

// 1) 抢救 dist/vendor/ 里的第三方文件（若仅存在于 dist，重建时保留；源码树里已存在的会在第 4 步复制）
const preserved = [];
const distVendor = join(distDir, 'vendor');
if (existsSync(distVendor)) {
  for (const name of readdirSync(distVendor)) {
    if (name === 'README.md') continue;
    preserved.push({ name, bytes: readFileSync(join(distVendor, name)) });
  }
}

if (dryRun) {
  console.log('[build] dry-run');
  console.log('        产物目录：' + distDir);
  console.log('        zip     ：' + zipPath);
  console.log('        client  ：将由 src/client/*.cjs 重新生成 client.js（dry-run 不写盘）');
  console.log('        vendor  ：' + (preserved.length === 0
    ? '（无，构建后不会带安装器）'
    : preserved.map((p) => p.name).join(', ')));
  process.exit(0);
}

// 2.5) 先由 src/client/*.cjs 重新生成 client.js（构建产物，不手改）
buildClientBundle(root);

// 3) 清空重铺
rmSync(distDir, { recursive: true, force: true });
mkdirSync(distDir, { recursive: true });

// 4) 按 files 复制（支持 "目录" 与 "*.json"）
//
// package.json 必须无条件带上：npm 打包会自动包含它，所以它从来不需要写进 files；
// 但这里是手搓的复制逻辑，没有那个默认行为。漏了它，产物装进去是个没有清单的目录。
let copied = 0;
copy('package.json');
copied += 1;

for (const entry of manifest.files) {
  if (entry.includes('*')) {
    const [dir, pattern] = entry.split('/');
    const suffix = pattern.replace(/^\*/, '');
    for (const name of readdirSync(join(root, dir))) {
      if (!name.endsWith(suffix)) continue;
      copy(join(dir, name));
      copied += 1;
    }
    continue;
  }
  const full = join(root, entry);
  if (!existsSync(full)) continue; // 跳过清单里可选但当前未落地的路径
  if (statSync(full).isDirectory()) {
    for (const rel of walk(full)) {
      copy(relative(root, join(full, rel)));
      copied += 1;
    }
  } else {
    copy(entry);
    copied += 1;
  }
}

// 5) 放回安装器
for (const { name, bytes } of preserved) {
  const to = join(distDir, 'vendor', name);
  mkdirSync(dirname(to), { recursive: true });
  writeFileSync(to, bytes);
}

// 6) 自检：清单每一项都要落地，且 package.json 必须在
const missing = manifest.files
  .filter((entry) => !entry.includes('*'))
  .filter((entry) => !existsSync(join(distDir, entry)));
if (missing.length > 0) {
  console.error('[build] 清单里的路径没有落地：' + missing.join(', '));
  process.exit(1);
}
if (!existsSync(join(distDir, 'package.json'))) {
  console.error('[build] 产物里没有 package.json —— 装进 DSH 会读不到清单');
  process.exit(1);
}

// 7) 打 zip（顶层就是插件目录，解压即用；依次尝试 PowerShell 5 / pwsh / tar.exe）
let zipBackend = '';
if (wantZip) {
  zipBackend = createZip(distDir, zipPath, distRoot, artifactDir);
}

// 8) 报告 + 清理提示
const files = walk(distDir);
const total = files.reduce((sum, rel) => sum + statSync(join(distDir, rel)).size, 0);
console.log('');
console.log(`[build] ${manifest.name}@${manifest.version} → ${artifactDir}`);
console.log(`        复制 ${copied} 项，产物 ${files.length} 个文件，共 ${(total / 1024 / 1024).toFixed(2)} MB`);
if (preserved.length > 0) {
  console.log('        已放回 vendor：' + preserved
    .map((p) => `${p.name} (${(p.bytes.length / 1024 / 1024).toFixed(1)} MB)`).join(', '));
}
if (wantZip) console.log(`        zip：${zipPath} (${(statSync(zipPath).size / 1024 / 1024).toFixed(2)} MB，后端 ${zipBackend})`);

// 9) 同版本但名字不同的产物 = 上一次用错名字留下的，必须提醒
const strays = readdirSync(distRoot).filter((name) => name !== artifactDir &&
  name.includes('-nuaa-gateway') && name !== `${artifactDir}-${manifest.version}.zip`);
if (strays.length > 0) {
  console.log('');
  console.log('        ⚠ dist/ 里还有别的同类产物，可能是旧名字留下的：');
  for (const name of strays) console.log('          - ' + name);
  console.log('          确认后可删除：Remove-Item dist\\<名字> -Recurse -Force');
}
console.log('');
console.log('        下一步：node test/smoke.mjs');
