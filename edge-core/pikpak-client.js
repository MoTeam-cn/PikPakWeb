/**
 * PikPak Edge Core — 传输层
 *
 * 纯 Web 标准实现（fetch / Headers / Request / Response），不依赖任何 Node 专有 API，
 * 因此同一份代码可同时跑在：
 *   - Cloudflare Pages Functions（V8 / workerd）
 *   - EdgeOne Makers Cloud Functions（Node.js 20）
 *   - 本地 Vite dev server（Node 20+，fetch 原生）
 *
 * 端点与请求体逐条移植自 PikPakWeb（github.com/UallenQbit/PikPakWeb）的 PHP 端点，
 * 原始对应关系见 docs/PORTING.md。
 */

import { STATUS, ERROR_MESSAGES, translateUpstream } from './status-codes.js';
import { BUILD_HASH } from './build-info.js';

export { STATUS, ERROR_MESSAGES };

/** PikPak Web 端公开客户端凭据（与 PikPakWeb 一致） */
export const DEFAULT_CLIENT_ID = 'YNxT9w7GMdWvEOKa';
export const DEFAULT_CLIENT_SECRET = 'F5hGE9NmC0K2s1J';
/**
 * 自有客户端标识：上游与日志里直接看到版本 + 构建 hash，便于把线上问题对到具体提交。
 *
 * 注意：上游风控对自报家门的 UA 比真实浏览器 UA 更敏感，极端情况下可能触发 409。
 * 真遇到时用 PIKPAK_USER_AGENT 临时覆盖成浏览器 UA，不要改死这里的默认值。
 */
export const PRODUCT_NAME = 'PikPakWeb';
export const PRODUCT_VERSION = '0.1.0';

/** 构建 hash 优先级：显式变量 > 平台注入的提交 SHA > dev */
export function resolveBuildHash(env) {
  const e = env || {};
  const raw = e.PIKPAK_BUILD_HASH || e.CF_PAGES_COMMIT_SHA || e.EDGEONE_COMMIT_SHA || e.GITHUB_SHA || '';
  const value = String(raw).trim();
  if (!value) return BUILD_HASH;
  // git SHA（7~40 位十六进制）取短码；其它自定义构建号只去掉不适合进 UA 的字符
  if (/^[0-9a-f]{7,40}$/i.test(value)) return value.slice(0, 7);
  return value.replace(/[^0-9A-Za-z._-]/g, '').slice(0, 16) || 'dev';
}

/** 默认 UA：PikPakWeb/<版本> (build <构建 hash>) */
export function buildUserAgent(env) {
  return PRODUCT_NAME + '/' + PRODUCT_VERSION + ' (build ' + resolveBuildHash(env) + ')';
}

export const DEFAULT_USER_AGENT = buildUserAgent({});

/**
 * 刷新令牌专用 UA：上游对「浏览器 UA + client_secret」的组合回 403
 * permission_denied（"Do Not Save Your client_secret in browser"），
 * 客户端形态 UA 才放行。
 */
export const APP_USER_AGENT = 'PikPak/1.44.1 (Android; Android 13; Xiaomi 2201123G)';

/** 上游主机 */
export const HOSTS = {
  user: 'https://user.mypikpak.com',
  drive: 'https://api-drive.mypikpak.com',
};

/** 允许被下载代理转发的域名后缀（防止 SSRF） */
export const PROXY_ALLOWED_SUFFIXES = [
  'mypikpak.com',
  'pikpak.com',
  '88cdn.com',
];

/**
 * 原 PikPakWeb 的 Status 数字表，保留以对齐移植前后的行为。
 * 新代码优先使用 code（语义化），status 作为向后兼容字段。
 */

/** 错误码 → 面向用户的中文提示（前端直接复用） */

/** 统一业务异常 */

export class PikPakError extends Error {
  constructor(code, options = {}) {
    super(options.message || ERROR_MESSAGES[code] || code);
    this.name = 'PikPakError';
    this.code = code;
    this.status = options.status;
    this.httpStatus = options.httpStatus || 400;
    this.upstream = options.upstream || null;
    this.detail = options.detail || null;
  }

  toJSON() {
    const out = { code: this.code, message: this.message };
    if (this.status !== undefined) out.status = this.status;
    if (this.detail) out.detail = this.detail;
    if (this.upstream) out.upstream = this.upstream;
    return out;
  }
}

/**
 * 生成稳定的设备 ID（16 位小写十六进制）。
 * PikPak 会把令牌与会话设备绑定，登录 / 刷新 / 后续调用必须带同一个 x-device-id，
 * 否则刷新会拿到 invalid_grant: AccessProhibited（已实测）。
 */
export function newDeviceId() {
  const bytes = new Uint8Array(8);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) {
    globalThis.crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < bytes.length; i += 1) bytes[i] = Math.floor(Math.random() * 256);
  }
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 从环境变量读配置；env 在 Cloudflare / EdgeOne 都是普通对象 */

function buildUrl(host, path, query) {
  const base = HOSTS[host] || host;
  let url = base + path;
  if (query) {
    const qs = new URLSearchParams();
    for (const key of Object.keys(query)) {
      const value = query[key];
      if (value === undefined || value === null || value === '') continue;
      qs.set(key, typeof value === 'string' ? value : JSON.stringify(value));
    }
    const s = qs.toString();
    if (s) url += (url.indexOf('?') >= 0 ? '&' : '?') + s;
  }
  return url;
}

/**
 * 发起一次 PikPak 上游请求。
 * @returns {Promise<{httpStatus:number, json:any, text:string}>}
 */
export async function pikpakFetch(cfg, options) {
  const opts = options || {};
  const url = buildUrl(opts.host || 'drive', opts.path, opts.query);
  const headers = { 'user-agent': cfg.userAgent, accept: 'application/json' };
  if (opts.token) headers.authorization = 'Bearer ' + opts.token;
  if (opts.captchaToken) headers['x-captcha-token'] = opts.captchaToken;
  if (opts.deviceId) headers['x-device-id'] = opts.deviceId;
  if (opts.headers) Object.assign(headers, opts.headers);

  const init = { method: opts.method || 'GET', headers };
  if (opts.body !== undefined) {
    headers['content-type'] = 'application/json;charset=UTF-8';
    init.body = typeof opts.body === 'string' ? opts.body : JSON.stringify(opts.body);
  }

  const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout
    ? AbortSignal.timeout(cfg.timeoutMs)
    : undefined;
  if (signal) init.signal = signal;

  let res;
  try {
    res = await cfg.fetchImpl(url, init);
  } catch (err) {
    throw new PikPakError('E_NETWORK', { message: '网络请求失败：' + (err && err.message ? err.message : String(err)), httpStatus: 502 });
  }

  const text = await res.text();
  let json = null;
  if (text) {
    try {
      json = JSON.parse(text);
    } catch (e) {
      json = null;
    }
  }
  if (json === null && res.status >= 400 && (!text || text.indexOf('<') >= 0)) {
    throw new PikPakError('E_UPSTREAM_UNAVAILABLE', {
      httpStatus: 502,
      detail: '上游返回了非 JSON 响应（HTTP ' + res.status + '）',
    });
  }
  return {
    httpStatus: res.status,
    json: json || {},
    text,
    // 报错时能一眼看出是哪条上游接口出的问题，避免「登录报错」其实是刷新报错这种误判
    endpoint: init.method + ' ' + url.split('?')[0],
  };
}

/** 把上游错误体翻译成统一异常 */


/** 从环境变量读配置；env 在 Cloudflare / EdgeOne 都是普通对象 */
export function resolveConfig(env) {
  const e = env || {};
  const timeoutMs = Number(e.PIKPAK_TIMEOUT_MS || 20000);
  return {
    clientId: e.PIKPAK_CLIENT_ID || DEFAULT_CLIENT_ID,
    clientSecret: e.PIKPAK_CLIENT_SECRET || DEFAULT_CLIENT_SECRET,
    userAgent: e.PIKPAK_USER_AGENT || buildUserAgent(e),
    timeoutMs: Number.isFinite(timeoutMs) && timeoutMs > 0 ? timeoutMs : 20000,
    proxyDownload: String(e.PIKPAK_PROXY_DOWNLOAD || '1') !== '0',
    // legacy：与 PikPakWeb 的 PHP 请求逐字段一致（默认，最忠实）
    // strict：alist 形态（signin 带 client_secret、全程带 x-device-id），为刷新链路准备
    authMode: String(e.PIKPAK_AUTH_MODE || 'legacy') === 'strict' ? 'strict' : 'legacy',
    // 上游对 signin 的 captcha 要求 meta 键为 username（用 email 会被直接指出 key 不匹配，已实测）
    // email      -> 与 PikPakWeb 完全一致的旧写法
    // username   -> 上游明确要求的写法（默认）
    // both       -> 两个键都带上
    captchaMeta: ['email', 'both'].includes(String(e.PIKPAK_CAPTCHA_META || '')) ? String(e.PIKPAK_CAPTCHA_META) : 'username',
    // 人工过校验后的回跳地址；留空则用当前站点 origin + /captcha-callback
    captchaRedirectUri: e.PIKPAK_CAPTCHA_REDIRECT_URI || '',
    fetchImpl: e.PIKPAK_FETCH || globalThis.fetch.bind(globalThis),
  };
}


/**
 * 发起一次 PikPak 上游请求。
 * @returns {Promise<{httpStatus:number, json:any, text:string}>}
 */


/** 上游请求 + 错误翻译，一步到位 */
export async function pikpakCall(cfg, options) {
  const res = await pikpakFetch(cfg, options);
  const translated = translateUpstream(res.json, res.httpStatus, res.endpoint);
  if (translated && translated.__error) throw translated.__error;
  return translated;
}

/** 判断 URL 是否允许经下载代理转发 */
export function isProxyableUrl(raw) {
  let u;
  try {
    u = new URL(raw);
  } catch (e) {
    return false;
  }
  if (u.protocol !== 'https:' && u.protocol !== 'http:') return false;
  const host = u.hostname.toLowerCase();
  return PROXY_ALLOWED_SUFFIXES.some((suffix) => host === suffix || host.endsWith('.' + suffix));
}

/** 统一的 JSON 响应 */
export function jsonResponse(data, status) {
  return new Response(JSON.stringify(data), {
    status: status || 200,
    headers: {
      'content-type': 'application/json;charset=UTF-8',
      'cache-control': 'no-store',
    },
  });
}

/** 统一的成功 / 失败信封 */
export function ok(data) {
  return jsonResponse({ ok: true, data: data === undefined ? null : data });
}

export function fail(err) {
  const error = err instanceof PikPakError
    ? err
    : new PikPakError('E_UPSTREAM', { message: err && err.message ? err.message : String(err) });
  const httpStatus = error.httpStatus || 400;
  return jsonResponse({ ok: false, error: error.toJSON() }, httpStatus);
}

