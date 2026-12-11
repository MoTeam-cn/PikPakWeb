/**
 * 下载源相关的纯函数：域名 / IP 两种直链、剪贴板。
 *
 * 为什么不直接给「IP 链接」：PikPak 的 web_content_link 是 https + 域名，把 host 换成 IP 后
 * 证书 SAN 不匹配，浏览器直开会被拦；IP 链接的真实用途是给 IDM / aria2 / 代理工具做 DNS 兜底。
 * 因此 UI 上会明确标注，默认复制的是可用链接，IP 只是备选。
 */

/** 取链接里的 host（不含端口），失败返回空串 */
export function linkHost(link: string): string {
  try {
    return new URL(link).hostname;
  } catch {
    return '';
  }
}

/** 把链接的 host 替换成 IP，保留协议、端口、路径与查询串 */
export function withHostIp(link: string, ip: string): string {
  try {
    const url = new URL(link);
    url.hostname = ip;
    return url.toString();
  } catch {
    return link;
  }
}

/** 只在确实需要时走 DNS-over-HTTPS：拿不到就静默返回空串，UI 隐藏 IP 选项 */
export async function resolveIpv4(host: string): Promise<string> {
  if (!host || /^[0-9.]+$/.test(host)) return host;
  const endpoints = [
    'https://cloudflare-dns.com/dns-query?name=' + encodeURIComponent(host) + '&type=A',
    'https://dns.google/resolve?name=' + encodeURIComponent(host) + '&type=A',
  ];
  for (const endpoint of endpoints) {
    try {
      const response = await fetch(endpoint, { headers: { accept: 'application/dns-json' } });
      if (!response.ok) continue;
      const payload = (await response.json()) as { Answer?: Array<{ type?: number; data?: string }> };
      const answer = (payload.Answer || []).find((item) => item.type === 1 && item.data && /^[0-9.]+$/.test(item.data));
      if (answer?.data) return answer.data;
    } catch {
      /* 换下一个 DoH 端点 */
    }
  }
  return '';
}

/** 复制文本：优先 Clipboard API，非 https / 旧内核退回 textarea + execCommand */
export async function copyText(text: string): Promise<boolean> {
  try {
    if (navigator.clipboard && window.isSecureContext) {
      await navigator.clipboard.writeText(text);
      return true;
    }
  } catch {
    /* 继续走兜底 */
  }
  try {
    const area = document.createElement('textarea');
    area.value = text;
    area.setAttribute('readonly', '');
    area.style.position = 'fixed';
    area.style.opacity = '0';
    document.body.appendChild(area);
    area.select();
    const ok = document.execCommand('copy');
    area.remove();
    return ok;
  } catch {
    return false;
  }
}
