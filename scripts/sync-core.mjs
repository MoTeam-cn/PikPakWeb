// 把 edge-core/ 的源码同步到两个平台适配层目录下，
// 保证云端函数只引用自己目录内的文件（EdgeOne/Cloudflare 的构建器都不保证追踪跨目录 import）。
import { readdir, mkdir, copyFile, stat } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');
const src = path.join(root, 'edge-core');
const targets = [path.join(root, 'functions', '_lib'), path.join(root, 'cloud-functions', '_lib')];

const extras = path.join(root, 'edge-node');
const entries = (await readdir(src)).filter((f) => f.endsWith('.js'));
try {
  for (const f of (await readdir(extras)).filter((f) => f.endsWith('.js'))) entries.push(path.relative(src, path.join(extras, f)));
} catch {
  /* 没有 edge-node 目录时跳过 */
}
for (const t of targets) {
  await mkdir(t, { recursive: true });
  for (const f of entries) {
    await mkdir(path.dirname(path.join(t, f)), { recursive: true });
    await copyFile(path.join(src, f), path.join(t, f));
  }
  console.log('synced ' + entries.length + ' file(s) -> ' + path.relative(root, t));
}
await stat(path.join(root, 'functions', '_lib'));
