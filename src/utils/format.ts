import type { PikPakFile } from '@/api/types';

const UNITS = ['B', 'KB', 'MB', 'GB', 'TB', 'PB'];

export function formatBytes(input?: string | number | null): string {
  const value = typeof input === 'string' ? Number(input) : input;
  if (value === undefined || value === null || Number.isNaN(value) || value <= 0) return '—';
  let index = 0;
  let size = value;
  while (size >= 1024 && index < UNITS.length - 1) {
    size /= 1024;
    index += 1;
  }
  return (index === 0 ? String(Math.round(size)) : size.toFixed(2)) + ' ' + UNITS[index];
}

export function formatDate(input?: string | null): string {
  if (!input) return '—';
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  const pad = (n: number) => String(n).padStart(2, '0');
  return (
    date.getFullYear() +
    '-' + pad(date.getMonth() + 1) +
    '-' + pad(date.getDate()) +
    ' ' + pad(date.getHours()) +
    ':' + pad(date.getMinutes())
  );
}

export function formatPercent(input?: number | null): string {
  if (input === undefined || input === null || Number.isNaN(input)) return '—';
  return Math.round(input * 100) + '%';
}

export type FileKind = 'folder' | 'video' | 'audio' | 'image' | 'document' | 'archive' | 'other';

const EXT_MAP: Record<string, FileKind> = {
  mp4: 'video', mkv: 'video', avi: 'video', mov: 'video', wmv: 'video', flv: 'video', ts: 'video', m4v: 'video', webm: 'video', rmvb: 'video',
  mp3: 'audio', flac: 'audio', wav: 'audio', aac: 'audio', m4a: 'audio', ogg: 'audio',
  jpg: 'image', jpeg: 'image', png: 'image', gif: 'image', webp: 'image', bmp: 'image', svg: 'image', heic: 'image',
  pdf: 'document', doc: 'document', docx: 'document', xls: 'document', xlsx: 'document', ppt: 'document', pptx: 'document', txt: 'document', md: 'document', epub: 'document',
  zip: 'archive', rar: 'archive', '7z': 'archive', tar: 'archive', gz: 'archive', iso: 'archive',
};

export function extensionOf(file: PikPakFile): string {
  if (file.file_extension) return file.file_extension.replace(/^\./, '').toLowerCase();
  const dot = file.name.lastIndexOf('.');
  return dot > 0 ? file.name.slice(dot + 1).toLowerCase() : '';
}

export function fileKindOf(file: PikPakFile): FileKind {
  if (file.kind === 'drive#folder') return 'folder';
  return EXT_MAP[extensionOf(file)] || 'other';
}

export function isFolder(file: PikPakFile): boolean {
  return file.kind === 'drive#folder';
}

export const KIND_LABELS: Record<FileKind, string> = {
  folder: '文件夹',
  video: '视频',
  audio: '音频',
  image: '图片',
  document: '文档',
  archive: '压缩包',
  other: '文件',
};


/** 相对时间：3 分钟前 / 2 小时前 / 昨天 / 3 天前，超过 7 天回退到绝对时间 */
export function relativeTime(input?: string | null): string {
  if (!input) return '—';
  const date = new Date(input);
  if (Number.isNaN(date.getTime())) return '—';
  const diff = Date.now() - date.getTime();
  const minute = 60_000;
  const hour = 60 * minute;
  const day = 24 * hour;
  if (diff < minute) return '刚刚';
  if (diff < hour) return Math.floor(diff / minute) + ' 分钟前';
  if (diff < day) return Math.floor(diff / hour) + ' 小时前';
  if (diff < 2 * day) return '昨天';
  if (diff < 7 * day) return Math.floor(diff / day) + ' 天前';
  return formatDate(input);
}
