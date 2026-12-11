// 把 edge-core/ 与 edge-node/ 的源码同步到两个平台适配层目录下，
// 保证云端函数只引用自己目录内的文件（EdgeOne/Cloudflare 的构建器都不保证追踪跨目录 import）。
import { readdir, mkdir, copyFile, readFile, writeFile } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import path from 'node:path';

const root = path.resolve(path.dirname(fileURLToPath(import.meta.url)), '..');

/** @returns {Promise<Array<{ from: string, name: string }>>} */
async function collect() {
  const sources = [path.join(root, 'edge-core'), path.join(root, 'edge-node')];
  const files = [];
  for (const dir of sources) {
    let names = [];
    try {
      names = (await readdir(dir)).filter((name) => name.endsWith('.js'));
    } catch {
      continue; // edge-node 不存在时跳过
    }
    for (const name of names) files.push({ from: path.join(dir, name), name });
  }
  return files;
}

const rawHash = String(process.env.PIKPAK_BUILD_HASH || '').trim();
const shortHash = rawHash
  ? (/^[0-9a-f]{7,40}$/i.test(rawHash) ? rawHash.slice(0, 7) : rawHash.replace(/[^0-9A-Za-z._-]/g, '').slice(0, 16) || 'dev')
  : '';

const files = await collect();
const targets = [path.join(root, 'functions', '_lib'), path.join(root, 'cloud-functions', '_lib')];

for (const target of targets) {
  await mkdir(target, { recursive: true });
  for (const file of files) {
    const dest = path.join(target, file.name);
    if (file.name === 'build-info.js' && shortHash) {
      const content = await readFile(file.from, 'utf8');
      const stamped = content.replace(/export const BUILD_HASH = '[^']*';/, "export const BUILD_HASH = '" + shortHash + "';");
      if (stamped === content) throw new Error('build-info.js 缺少 BUILD_HASH 占位');
      await writeFile(dest, stamped);
    } else {
      await copyFile(file.from, dest);
    }
  }
  console.log(
    'synced ' + files.length + ' file(s) -> ' + path.relative(root, target) +
      (shortHash ? ' (build ' + shortHash + ')' : '') +
      ' (' + files.map((f) => f.name).join(', ') + ')',
  );
}
