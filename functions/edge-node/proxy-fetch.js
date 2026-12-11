/**
 * Node 专用的「带代理的 fetch」实现（本文件不进 edge-core，Cloudflare 侧永远不引用它）。
 *
 * 为什么不用 undici 的 ProxyAgent：它只支持 HTTP CONNECT 代理，而 v2rayN / clash 的
 * 10808 端口是 **SOCKS5**，undici 会因为 CONNECT 失败直接抛 "fetch failed"（就是之前那个报错）。
 * 这里统一支持：
 *   socks5:// socks5h:// socks4:// socks://   -> socks-proxy-agent
 *   http:// https://                          -> https-proxy-agent（CONNECT 隧道）
 *   只写端口或 host:port                       -> 视为 socks5h://（换 DNS 也在代理侧解析）
 *
 * 返回的是标准 (input, init) => Promise<Response>，直接塞给 edge-core 的 PIKPAK_FETCH 即可。
 */
import http from 'node:http';
import https from 'node:https';
import { Readable } from 'node:stream';

let agentsCache = null;

async function loadAgents() {
  if (!agentsCache) {
    const [socks, httpsProxy] = await Promise.all([import('socks-proxy-agent'), import('https-proxy-agent')]);
    agentsCache = { SocksProxyAgent: socks.SocksProxyAgent, HttpsProxyAgent: httpsProxy.HttpsProxyAgent };
  }
  return agentsCache;
}

export function normalizeProxy(raw) {
  const text = String(raw || '').trim();
  if (!text) return '';
  if (/^[a-z0-9+.-]+:\/\//i.test(text)) return text;
  // 只给了端口 / host:port：按 SOCKS5（远程解析 DNS）处理
  if (/^\d+$/.test(text)) return 'socks5h://127.0.0.1:' + text;
  return 'socks5h://' + text;
}

function headersToObject(raw) {
  const out = {};
  if (!raw) return out;
  if (typeof raw.forEach === 'function' && typeof raw.get === 'function') {
    raw.forEach((value, key) => {
      out[key] = value;
    });
    return out;
  }
  for (const key of Object.keys(raw)) {
    const value = raw[key];
    if (value === undefined || value === null) continue;
    out[key] = Array.isArray(value) ? value.join(', ') : String(value);
  }
  return out;
}

async function bodyToBuffer(body) {
  if (body === undefined || body === null) return undefined;
  if (typeof body === 'string') return Buffer.from(body);
  if (Buffer.isBuffer(body)) return body;
  if (body instanceof Uint8Array) return Buffer.from(body);
  if (typeof body.arrayBuffer === 'function') return Buffer.from(await body.arrayBuffer());
  return Buffer.from(String(body));
}

function toResponse(nodeRes) {
  const headers = new Headers();
  for (const [key, value] of Object.entries(nodeRes.headers)) {
    if (value === undefined) continue;
    if (Array.isArray(value)) value.forEach((item) => headers.append(key, item));
    else headers.set(key, value);
  }
  const status = nodeRes.statusCode || 502;
  const noBody = status === 204 || status === 304;
  const body = noBody ? null : Readable.toWeb(nodeRes);
  return new Response(body, { status, statusText: nodeRes.statusMessage || '', headers });
}

/**
 * @param {string} rawProxy 代理地址
 * @param {{ timeoutMs?: number, maxRedirects?: number }} [options]
 * @returns {Promise<((input: any, init?: any) => Promise<Response>) | undefined>}
 */
export async function createProxyFetch(rawProxy, options = {}) {
  const proxy = normalizeProxy(rawProxy);
  if (!proxy) return undefined;
  const { SocksProxyAgent, HttpsProxyAgent } = await loadAgents();
  const isSocks = /^socks/i.test(proxy);
  const agent = isSocks ? new SocksProxyAgent(proxy) : new HttpsProxyAgent(proxy);
  const timeoutMs = options.timeoutMs || 60000;
  const maxRedirects = options.maxRedirects === undefined ? 3 : options.maxRedirects;
  console.log('[pikpak-edge] 上游请求经代理：' + proxy + (isSocks ? '（SOCKS）' : '（HTTP CONNECT）'));

  async function once(urlString, init, depth) {
    const url = new URL(urlString);
    const method = String(init.method || 'GET').toUpperCase();
    const headers = headersToObject(init.headers);
    const body = method === 'GET' || method === 'HEAD' ? undefined : await bodyToBuffer(init.body);
    const isHttps = url.protocol === 'https:';
    const lib = isHttps ? https : http;

    const response = await new Promise((resolve, reject) => {
      const req = lib.request(
        {
          protocol: url.protocol,
          hostname: url.hostname,
          port: url.port || (isHttps ? 443 : 80),
          path: url.pathname + url.search,
          method,
          headers,
          agent: isHttps || isSocks ? agent : undefined,
        },
        (res) => resolve(res),
      );
      req.setTimeout(timeoutMs, () => req.destroy(new Error('代理连接超时（' + proxy + '）')));
      req.on('error', reject);
      if (body) req.write(body);
      req.end();
    });

    const status = response.statusCode || 0;
    const redirect = headersToObject({ location: response.headers.location }).location;
    if (status >= 300 && status < 400 && redirect && init.redirect !== 'manual' && depth < maxRedirects) {
      response.resume();
      const nextUrl = new URL(redirect, url).toString();
      const nextInit = status === 307 || status === 308 ? { ...init, method } : { ...init, method: 'GET', body: undefined };
      return once(nextUrl, nextInit, depth + 1);
    }
    return toResponse(response);
  }

  return (input, init = {}) => once(typeof input === 'string' ? input : input.url, init, 0);
}
