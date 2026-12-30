/**
 * 批量发送文件名清洗：有些 PikPak 文件的后缀带额外 LTX 噪声，
 * 例如 `影片.mp4 ltx`、`影片.mp4.ltx`、`影片.MP4LTX`。
 * 这里只去掉后缀末尾的空格 / 分隔符 / ltx，不改文件名主体与目录。
 */

/** 去掉后缀末尾附带的 LTX 噪声（无视大小写，空格/点/下划线/连字符均可分隔） */
export function stripLtxSuffix(name: string): string {
  if (!name) return name;
  const trimmed = name.replace(/\s+$/u, '');
  const stripped = trimmed.replace(/[\s._-]*(?:ltx[\s._-]*)+$/iu, '');
  return stripped || trimmed;
}

/** 只清洗路径最后一段的文件名，目录名保持原样 */
export function stripLtxSuffixFromPath(path: string): string {
  if (!path) return path;
  const slash = path.lastIndexOf('/');
  const prefix = slash >= 0 ? path.slice(0, slash + 1) : '';
  const base = slash >= 0 ? path.slice(slash + 1) : path;
  return prefix + stripLtxSuffix(base);
}
