import type { PikPakFile } from '@/api/types';
import { extensionOf, fileKindOf, type FileKind } from './format';

/** 有专门预览组件的类型；office / archive 只能落到兜底页 */
export type PreviewKind = 'video' | 'audio' | 'image' | 'pdf' | 'text' | 'office' | 'archive' | 'other';

const TEXT_EXTENSIONS = new Set([
  'txt', 'md', 'markdown', 'log', 'json', 'xml', 'yaml', 'yml', 'toml', 'ini', 'conf', 'env',
  'js', 'mjs', 'cjs', 'ts', 'tsx', 'jsx', 'vue', 'css', 'scss', 'less', 'html', 'htm', 'sh', 'bat', 'ps1',
  'py', 'go', 'rs', 'java', 'kt', 'c', 'h', 'cpp', 'hpp', 'cs', 'rb', 'php', 'sql', 'lua', 'swift',
  'srt', 'ass', 'vtt', 'csv', 'tsv',
]);

const OFFICE_EXTENSIONS = new Set(['doc', 'docx', 'xls', 'xlsx', 'ppt', 'pptx', 'epub', 'rtf', 'odt', 'ods']);

/** 有真实渲染器的 Office 子类：docx 走 docx-preview，表格走 SheetJS */
const DOCX_EXTENSIONS = new Set(['docx']);
const SHEET_EXTENSIONS = new Set(['xlsx', 'xls', 'csv', 'tsv']);

export type OfficePreviewMode = 'docx' | 'sheet' | 'none';

export function officePreviewMode(ext: string): OfficePreviewMode {
  const value = (ext || '').toLowerCase();
  if (DOCX_EXTENSIONS.has(value)) return 'docx';
  if (SHEET_EXTENSIONS.has(value)) return 'sheet';
  return 'none';
}

/** 只有 zip 能安全读中央目录列清单，其余压缩格式仍给下载引导 */
export function canListArchive(ext: string): boolean {
  return (ext || '').toLowerCase() === 'zip';
}

/** Office / 压缩包预览的体积上限，超过就只给下载引导，避免把浏览器拖死 */
export const OFFICE_PREVIEW_LIMIT = 48 * 1024 * 1024;
export const ARCHIVE_PREVIEW_LIMIT = 64 * 1024 * 1024;

const ARCHIVE_EXTENSIONS = new Set(['zip', 'rar', '7z', 'tar', 'gz', 'bz2', 'xz', 'iso', 'dmg', 'apk', 'exe']);

const DOCUMENT_KIND: Record<string, PreviewKind> = { pdf: 'pdf' };

export function previewKindOf(file: PikPakFile): PreviewKind {
  const ext = extensionOf(file);
  const kind: FileKind = fileKindOf(file);
  if (kind === 'video') return 'video';
  if (kind === 'audio') return 'audio';
  if (kind === 'image') return 'image';
  if (DOCUMENT_KIND[ext]) return 'pdf';
  if (TEXT_EXTENSIONS.has(ext)) return 'text';
  if (OFFICE_EXTENSIONS.has(ext)) return 'office';
  if (ARCHIVE_EXTENSIONS.has(ext) || kind === 'archive') return 'archive';
  return 'other';
}

/** 预览类型的中文名，对话框和页脚共用，避免各处各写一份 */
export const PREVIEW_KIND_LABELS: Record<PreviewKind, string> = {
  video: '视频',
  audio: '音频',
  image: '图片',
  pdf: 'PDF',
  text: '文本',
  office: '文档',
  archive: '压缩包',
  other: '文件',
};

/** 纯文本预览最多读这么多字节，超出截断并明确提示 */
export const TEXT_PREVIEW_LIMIT = 512 * 1024;

/** 上游直链可能是相对路径（本地 mock），统一补成可直接播放/下载的绝对地址 */
export function absoluteLink(link: string): string {
  if (!link) return '';
  try {
    return new URL(link, typeof location !== 'undefined' ? location.href : 'http://localhost').toString();
  } catch {
    return link;
  }
}

/** 文件名后缀，用于在预览面板上展示类型徽标 */
export function extLabel(file: PikPakFile): string {
  const ext = extensionOf(file);
  return ext ? ext.toUpperCase() : fileKindOf(file).toUpperCase();
}
