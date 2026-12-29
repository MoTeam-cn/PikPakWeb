import type { PikPakFile, PikPakLinkInfo, PikPakMedia } from '@/api/types';

/**
 * 移植自 PikPakWeb List.php 的细节：上游返回的缩略图域名为 static.mypikpak.com，
 * 该域名在浏览器里直接访问会被重定向/拒载，替换为同源的 CDN 域名即可正常显示。
 */
const THUMB_HOST_REPLACEMENTS: Array<[string, string]> = [
  ['static.mypikpak.com', 'backstage-img-ssl.a.88cdn.com'],
  ['static.mypikpak.com', 'backstage-img-ssl.a.88cdn.com'],
];

export function thumbUrl(file: PikPakFile): string {
  const raw = file.thumbnail?.url || '';
  if (!raw) return '';
  let url = raw;
  for (const [from, to] of THUMB_HOST_REPLACEMENTS) {
    url = url.replace(from, to);
  }
  return url;
}

/** link 可能是字符串，也可能是 { url, token, expire } 对象（PikPak 实际返回的是对象） */
function linkUrlOf(link: unknown): string {
  if (typeof link === 'string') return link.trim();
  if (link && typeof link === 'object') {
    const url = (link as PikPakLinkInfo).url;
    return typeof url === 'string' ? url.trim() : '';
  }
  return '';
}

/** 预览/播放用：保持原行为，优先 web_content_link；没有时退回 medias 的 is_default */
export function pickLink(file: PikPakFile): string {
  if (file.web_content_link) return file.web_content_link;
  if (file.medias && file.medias.length) {
    const preferred = file.medias.find((media) => media.is_default) || file.medias[0];
    return linkUrlOf(preferred?.link);
  }
  return '';
}

export interface MediaPick {
  url: string;
  /** 例如 Original · 1080p · H.264 */
  label: string;
}

export interface DownloadLinkPick extends MediaPick {
  source: 'medias' | 'links' | 'web_content_link';
}

/** 编码器优先级（同画质下）：H.264 兼容性最好，其次 HEVC、AV1、VP9、VP8 */
function codecRankOf(codec: unknown): number {
  const value = String(codec || '').toLowerCase();
  if (!value) return 0;
  if (value.includes('avc') || value.includes('h264')) return 50;
  if (value.includes('hevc') || value.includes('h265') || value.includes('hvc')) return 40;
  if (value.includes('av1')) return 30;
  if (value.includes('vp9')) return 20;
  if (value.includes('vp8')) return 10;
  return 5;
}

function codecLabelOf(codec: unknown): string {
  const value = String(codec || '').toLowerCase();
  if (!value) return '';
  if (value.includes('avc') || value.includes('h264')) return 'H.264';
  if (value.includes('hevc') || value.includes('h265') || value.includes('hvc')) return 'HEVC';
  if (value.includes('av1')) return 'AV1';
  if (value.includes('vp9')) return 'VP9';
  if (value.includes('vp8')) return 'VP8';
  return String(codec);
}

function mediaLabelOf(media: PikPakMedia): string {
  const video = media.video || {};
  const height = Number(video.height) || 0;
  const resolution = height ? height + 'p' : '';
  const name = String(media.media_name || media.resolution_name || '').trim();
  const codec = codecLabelOf(video.video_codec);
  const parts: string[] = [];
  if (name && name.toLowerCase() !== resolution.toLowerCase()) parts.push(name);
  if (resolution) parts.push(resolution);
  if (codec) parts.push(codec);
  return parts.join(' · ');
}

/**
 * 发送/下载用的最优媒体链接：
 * 1) 原画（is_origin）优先；2) 分辨率、宽度降序；3) 编码器优先级；4) 码率降序；
 * 5) is_default；6) priority 小者优先；7) medias 原始顺序。
 * 只考虑有 url 且 is_visible !== false 的条目。
 */
export function pickBestMedia(file: PikPakFile): MediaPick | null {
  const all = Array.isArray(file.medias) ? file.medias : [];
  const candidates = all
    .map((media, index) => ({ media, index, url: linkUrlOf(media?.link) }))
    .filter((item) => Boolean(item.url));
  const visible = candidates.filter((item) => item.media.is_visible !== false);
  const pool = visible.length ? visible : candidates;
  if (!pool.length) return null;
  pool.sort((a, b) => {
    const av = a.media.video || {};
    const bv = b.media.video || {};
    return (
      Number(Boolean(b.media.is_origin)) - Number(Boolean(a.media.is_origin)) ||
      (Number(bv.height) || 0) - (Number(av.height) || 0) ||
      (Number(bv.width) || 0) - (Number(av.width) || 0) ||
      codecRankOf(bv.video_codec) - codecRankOf(av.video_codec) ||
      (Number(bv.bit_rate) || 0) - (Number(av.bit_rate) || 0) ||
      Number(Boolean(b.media.is_default)) - Number(Boolean(a.media.is_default)) ||
      (Number(a.media.priority) || 0) - (Number(b.media.priority) || 0) ||
      a.index - b.index
    );
  });
  const best = pool[0];
  return { url: best.url, label: mediaLabelOf(best.media) || '媒体' };
}

/**
 * 发送到下载器时选链：最优 medias 链接 > links 里的下载链接 > web_content_link（预览）。
 * 旧的 web_content_link 被用户反馈可能是限速的预览链，所以只在没有更优链接时兜底。
 */
export function pickDownloadLink(file: PikPakFile): DownloadLinkPick | null {
  const media = pickBestMedia(file);
  if (media) return { ...media, source: 'medias' };
  const links = file.links && typeof file.links === 'object' ? file.links : null;
  if (links) {
    const preferred = links['application/octet-stream'] || Object.values(links).find((item) => linkUrlOf(item));
    const url = linkUrlOf(preferred);
    if (url) return { url, label: '下载链接', source: 'links' };
  }
  if (file.web_content_link) return { url: file.web_content_link, label: '', source: 'web_content_link' };
  return null;
}
