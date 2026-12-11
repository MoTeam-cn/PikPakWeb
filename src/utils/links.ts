import type { PikPakFile } from '@/api/types';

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

export function pickLink(file: PikPakFile): string {
  if (file.web_content_link) return file.web_content_link;
  if (file.medias && file.medias.length) {
    const preferred = file.medias.find((media) => media.is_default) || file.medias[0];
    return preferred?.link || '';
  }
  return '';
}
