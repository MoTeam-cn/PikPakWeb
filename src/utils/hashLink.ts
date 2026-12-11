/**
 * 秒传链接的编码 / 解析。
 *
 * 导出的链接必须能独立传播：一条文本同时带上 gcid（40 位 SHA1）、字节大小和文件名，
 * 对方只要整段粘贴就能导入，不需要再分别填三个输入框。
 *
 * 规范格式：
 *   pikpak-edge://import?hash=<40HEX>&size=<bytes>&name=<urlencoded>
 *
 * 为了兼容从别处拷来的内容，解析器还接受：
 *   - 任意包含 hash/size/name 查询参数的 http(s) 链接
 *   - JSON 对象 {"hash": "...", "size": 123, "name": "..."}
 *   - hash|size|name（竖线或制表符分隔）
 *   - hash size name（40 位特征码 + 纯数字字节数 + 其余部分作为文件名）
 */

export interface HashImport {
  name: string;
  size: string;
  hash: string;
}

export type HashLinkParse = { ok: true; value: HashImport } | { ok: false; error: string };

const HASH_RE = /^[0-9a-f]{40}$/i;

export function encodeHashLink(input: HashImport): string {
  const params = new URLSearchParams();
  params.set('hash', input.hash.trim().toUpperCase());
  params.set('size', String(input.size).replace(/\s+/g, ''));
  params.set('name', input.name.trim());
  return 'pikpak-edge://import?' + params.toString();
}

/** 允许 1.5GB / 1024 MB 这类写法，最终换算成整数字节 */
function toBytes(raw: string): string | null {
  const text = raw.trim().replace(/,/g, '');
  if (!text) return null;
  if (/^\d+$/.test(text)) return text;
  const match = text.match(/^([\d.]+)\s*(B|KB|MB|GB|TB|K|M|G|T)?$/i);
  if (!match) return null;
  const value = Number(match[1]);
  if (!Number.isFinite(value) || value <= 0) return null;
  const unit = (match[2] || 'B').toUpperCase();
  const factor: Record<string, number> = {
    B: 1,
    K: 1024,
    KB: 1024,
    M: 1024 ** 2,
    MB: 1024 ** 2,
    G: 1024 ** 3,
    GB: 1024 ** 3,
    T: 1024 ** 4,
    TB: 1024 ** 4,
  };
  return String(Math.round(value * (factor[unit] || 1)));
}

function cleanName(raw: string): string {
  return raw
    .trim()
    .replace(/^["'“”‘’]+|["'“”‘’]+$/g, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function finish(hash: string, size: string, name: string): HashLinkParse {
  const gcid = String(hash || '').trim().toUpperCase();
  const bytes = toBytes(String(size || ''));
  const fileName = cleanName(String(name || ''));
  if (!HASH_RE.test(gcid)) return { ok: false, error: '特征码不对：应为 40 位十六进制 Gcid' };
  if (!bytes) return { ok: false, error: '文件大小不对：应为字节数或 1.5GB 这类写法' };
  if (!fileName) return { ok: false, error: '缺少文件名' };
  return { ok: true, value: { hash: gcid, size: bytes, name: fileName } };
}

function fromUrl(url: string): HashLinkParse | null {
  try {
    const parsed = new URL(url);
    const pick = (...keys: string[]): string => {
      for (const key of keys) {
        const value = parsed.searchParams.get(key);
        if (value) return value;
      }
      return '';
    };
    const hash = pick('hash', 'gcid', 'sha1');
    const size = pick('size', 'file_size', 'length', 'bytes');
    const name = pick('name', 'file_name', 'filename');
    if (!hash && !size && !name) return null;
    return finish(hash, size, name);
  } catch {
    return null;
  }
}

function fromJson(text: string): HashLinkParse | null {
  try {
    const data = JSON.parse(text) as Record<string, unknown>;
    if (!data || typeof data !== 'object') return null;
    const str = (key: string): string => (data[key] === null || data[key] === undefined ? '' : String(data[key]));
    return finish(str('hash') || str('gcid') || str('sha1'), str('size') || str('file_size') || str('length'), str('name') || str('file_name'));
  } catch {
    return null;
  }
}

export function parseHashLink(raw: string): HashLinkParse {
  const text = String(raw || '').trim();
  if (!text) return { ok: false, error: '先粘贴秒传链接' };

  const urlMatch = text.match(/(pikpak-edge:\/\/[^\s]+|https?:\/\/[^\s]+)/i);
  if (urlMatch) {
    const parsed = fromUrl(urlMatch[0]);
    if (parsed) return parsed;
  }

  if (text.startsWith('{')) {
    const parsed = fromJson(text);
    if (parsed) return parsed;
  }

  const parts = text.split(/\s*[|\t]\s*/).filter((part) => part !== '');
  if (parts.length >= 3) {
    const parsed = finish(parts[0], parts[1], parts.slice(2).join('|'));
    if (parsed.ok) return parsed;
  }

  const spaced = text.match(/^([0-9a-fA-F]{40})[\s,]+([\d.,]+\s*(?:B|KB|MB|GB|TB)?)[\s,]+([\s\S]+)$/i);
  if (spaced) {
    const parsed = finish(spaced[1], spaced[2], spaced[3]);
    if (parsed.ok) return parsed;
  }

  if (text.length >= 40) {
    return {
      ok: false,
      error: '识别不出完整信息：请粘贴本站导出的整段链接（含 hash、大小和文件名）',
    };
  }
  return { ok: false, error: '这不像秒传链接：应包含 40 位特征码、文件大小和文件名' };
}
