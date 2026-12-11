// 把 edge-core/ 与 edge-node/ 的源码同步到两个平台适配层目录下，
// 保证云端函数只引用自己目录内的文件（EdgeOne/Cloudflare 的构建器都不保证追踪跨目录 import）。
import { readdir, mkdir, copyFile } from 'node:fs/promises';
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

const files = await collect();
const targets = [path.join(root, 'functions', '_lib'), path.join(root, 'cloud-functions', '_lib')];

for (const target of targets) {
  await mkdir(target, { recursive: true });
  for (const file of files) {
    await copyFile(file.from, path.join(target, file.name));
  }
  console.log('synced ' + files.length + ' file(s) -> ' + path.relative(root, target) + ' (' + files.map((f) => f.name).join(', ') + ')');
}
