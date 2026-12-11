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

/** PikPak Web 端公开客户端凭据（与 PikPakWeb 一致） */
export const DEFAULT_CLIENT_ID = 'YNxT9w7GMdWvEOKa';
export const DEFAULT_CLIENT_SECRET = 'F5hGE9NmC0K2s1J';
export const DEFAULT_USER_AGENT = 'PikPakWeb (github.com/UallenQbit/PikPakWeb)';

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
export const STATUS = {
  OK: 0,
  LOGIN_FAILED: 7,
  PARAM_MISSING: 18,
  BAD_CREDENTIALS: 33,
  CAPTCHA_FAILED: 44,
  TOKEN_INVALID: 48,
  SMS_FAILED: 51,
  OFFLINE_FAILED: 58,
  DATA_ANOMALY: 72,
  RATE_LIMITED: 151,
  VERIFY_CODE_WRONG: 152,
  VERIFY_FAILED: 153,
  ACCOUNT_NOT_FOUND: 156,
  CREATE_FOLDER_FAILED: 157,
  RENAME_FAILED: 158,
  ACTIVATE_FAILED: 161,
  ACTIVATE_CODE_INVALID: 162,
  ACTIVATE_CODE_REUSED: 163,
  OFFLINE_DELETE_FAILED: 164,
  VIP_READ_FAILED: 175,
  DATA_READ_FAILED: 183,
  LIST_FAILED: 189,
  OPERATION_FAILED: 265,
};

/** 错误码 → 面向用户的中文提示（前端直接复用） */
export const ERROR_MESSAGES = {
  E_PARAM_MISSING: '缺少必要参数',
  E_TOKEN_INVALID: '登录状态已失效，请重新登录',
  E_BAD_CREDENTIALS: '账号或密码错误',
  E_ACCOUNT_NOT_FOUND: '账号不存在',
  E_CAPTCHA: '人机校验失败，请重试',
  E_RATE_LIMITED: '请求过于频繁，请稍后再试',
  E_VERIFY_CODE_WRONG: '验证码错误',
  E_VERIFY_FAILED: '验证码校验失败',
  E_LOGIN_FAILED: '登录失败',
  E_UPSTREAM: '上游接口返回错误',
  E_UPSTREAM_UNAVAILABLE: '上游接口暂时不可用',
  E_NETWORK: '网络请求失败',
  E_UNKNOWN_ACTION: '未知操作',
  E_BAD_REQUEST: '请求格式错误',
  E_NOT_ALLOWED: '目标地址不在允许范围内',
  E_FORBIDDEN: '拒绝访问',
  E_CREATE_FOLDER_FAILED: '创建文件夹失败',
  E_RENAME_FAILED: '重命名失败',
  E_OFFLINE_FAILED: '无法添加离线任务',
  E_OFFLINE_DELETE_FAILED: '删除任务失败',
  E_OPERATION_FAILED: '操作失败',
  E_ACTIVATE_FAILED: '会员兑换失败',
  E_ACTIVATE_CODE_INVALID: '会员码无效',
  E_ACTIVATE_CODE_REUSED: '该会员码已被使用',
  E_VIP_READ_FAILED: '会员信息读取失败',
  E_LIST_FAILED: '列表获取失败',
  E_DATA_READ_FAILED: '数据读取失败',
  E_FILE_NOT_FOUND: '文件不存在或无法导入',
  E_REFRESH_REJECTED: '刷新令牌已失效（可能已被轮换、或来自其它客户端/设备），请重新登录',
  E_CAPTCHA_REQUIRED: '上游要求完成人机校验，请在浏览器中通过校验后重试',
};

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
export function resolveConfig(env) {
  const e = env || {};
  const timeoutMs = Number(e.PIKPAK_TIMEOUT_MS || 20000);
  return {
    clientId: e.PIKPAK_CLIENT_ID || DEFAULT_CLIENT_ID,
    clientSecret: e.PIKPAK_CLIENT_SECRET || DEFAULT_CLIENT_SECRET,
    userAgent: e.PIKPAK_USER_AGENT || DEFAULT_USER_AGENT,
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
function translateUpstream(json, httpStatus, endpoint) {
  const error = json && json.error;
  const errorCode = json && json.error_code;
  const description = (json && (json.error_description || json.error)) || 'HTTP ' + httpStatus;
  const upstream = {
    error: error || null,
    error_code: errorCode === undefined ? null : errorCode,
    error_description: json && json.error_description ? json.error_description : null,
    httpStatus,
    endpoint: endpoint || null,
  };

  const hasError = Boolean(error) || (errorCode !== undefined && errorCode !== 0 && errorCode !== null) || httpStatus >= 400;

  if (!hasError) return json;

  if (errorCode === 16 || error === 'unauthenticated' || error === 'invalid_token') {
    return { __error: new PikPakError('E_TOKEN_INVALID', { status: STATUS.TOKEN_INVALID, httpStatus: 401, upstream }) };
  }
  if (error === 'invalid account or password') {
    return { __error: new PikPakError('E_BAD_CREDENTIALS', { status: STATUS.BAD_CREDENTIALS, httpStatus: 401, upstream }) };
  }
  if (error === 'verification failed') {
    return { __error: new PikPakError('E_ACCOUNT_NOT_FOUND', { status: STATUS.ACCOUNT_NOT_FOUND, httpStatus: 404, upstream }) };
  }
  if (error === 'captcha_invalid' || errorCode === 4002) {
    return { __error: new PikPakError('E_CAPTCHA', { status: STATUS.CAPTCHA_FAILED, httpStatus: 400, upstream }) };
  }
  // 8 = 验证码频率上限；10 / aborted / 409 = 上游整体限流（探测太密时会遇到）
  if (errorCode === 8 || errorCode === 10 || error === 'aborted' || httpStatus === 409) {
    return { __error: new PikPakError('E_RATE_LIMITED', { status: STATUS.RATE_LIMITED, httpStatus: 429, upstream }) };
  }
  // 刷新令牌被拒：invalid_grant / 4126（AccessProhibited、invalidate refresh token 等）
  if (error === 'invalid_grant' || errorCode === 4126) {
    return { __error: new PikPakError('E_REFRESH_REJECTED', { status: STATUS.TOKEN_INVALID, httpStatus: 401, upstream }) };
  }
  if (errorCode === 4014) {
    return { __error: new PikPakError('E_VERIFY_CODE_WRONG', { status: STATUS.VERIFY_CODE_WRONG, httpStatus: 400, upstream }) };
  }
  if (error === 'invalid_activation_code') {
    return { __error: new PikPakError('E_ACTIVATE_CODE_INVALID', { status: STATUS.ACTIVATE_CODE_INVALID, httpStatus: 400, upstream }) };
  }
  if (error === 'activation_code_reused') {
    return { __error: new PikPakError('E_ACTIVATE_CODE_REUSED', { status: STATUS.ACTIVATE_CODE_REUSED, httpStatus: 400, upstream }) };
  }
  return {
    __error: new PikPakError('E_UPSTREAM', {
      httpStatus: httpStatus >= 400 ? httpStatus : 502,
      message: ERROR_MESSAGES.E_UPSTREAM + '：' + description,
      upstream,
    }),
  };
}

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
