/**
 * captcha_token 缓存与获取 —— 对齐 alist 的 RefreshCTokenCk 机制。
 *
 * PikPak 的 captcha_token 是长寿命凭证（expires_in 600s，人工过验的更久），
 * 而 init 接口限流很紧（error_code 10 = 409 aborted）。
 * init 只发生在：缓存为空 / 距过期不足 30 秒 / 上游报 error_code 9。
 *
 * 实测三个风控特征（违反任何一个都会 409）：
 *   1. UA 不得是自报家门字符串（如 'PikPakWeb (...)')，用真实浏览器 UA；
 *   2. device_id 必须是真实生成的 16 位十六进制，写 '0' 会被标记；
 *   3. 该接口不能带 ?client_id= 查询参数（其余 user 系接口反而需要）。
 */

/** 模块级缓存：边缘实例生命周期内复用同一枚 token */
const captchaCache = { token: '', expiresAt: 0 };

/** 人工过验后回传的 token 按多久计（上游未明确给出；30 分钟，过期后走 9 号重建） */
const MANUAL_TOKEN_TTL_MS = 30 * 60 * 1000;

/** 局部生成 device_id（避免与 router 循环依赖） */
export function newDeviceId() {
  const bytes = new Uint8Array(8);
  if (globalThis.crypto && globalThis.crypto.getRandomValues) globalThis.crypto.getRandomValues(bytes);
  else for (let i = 0; i < 8; i++) bytes[i] = Math.floor(Math.random() * 256);
  return Array.from(bytes, (b) => b.toString(16).padStart(2, '0')).join('');
}

/** 缓存里的 token 是否可用（留 30 秒余量） */
export function cachedCaptchaUsable() {
  if (!captchaCache.token) return false;
  if (captchaCache.expiresAt && Date.now() > captchaCache.expiresAt - 30_000) return false;
  return true;
}

/** 当前缓存 token（供请求通道附带 X-Captcha-Token 头） */
export function currentCaptchaToken() {
  return cachedCaptchaUsable() ? captchaCache.token : '';
}

/** 缓存状态（供诊断动作展示） */
export function captchaCacheState() {
  return {
    token: Boolean(captchaCache.token),
    expiresAt: captchaCache.expiresAt,
    expiresIn: captchaCache.expiresAt ? Math.max(0, Math.round((captchaCache.expiresAt - Date.now()) / 1000)) : 0,
  };
}

/** 上游报 9 时丢弃缓存，下次调用会重新 init */
export function invalidateCaptcha() {
  captchaCache.token = '';
  captchaCache.expiresAt = 0;
}

/** 人工过验后回传的 token 写进缓存（review 通过的 token 含金量更高） */
export function storeManualCaptchaToken(token) {
  if (!token) return;
  captchaCache.token = String(token);
  captchaCache.expiresAt = Date.now() + MANUAL_TOKEN_TTL_MS;
}

/** 人工过验后能拿回 captcha_token 的回跳地址 */
export function resolveRedirectUri(cfg) {
  if (cfg.captchaRedirectUri) return cfg.captchaRedirectUri;
  if (cfg.origin) return cfg.origin.replace(/\/$/, '') + '/captcha-callback';
  return 'xlaccsdk01://xbase.cloud/callback?state=harbor';
}

/** 按上游要求把邮箱映射成 captcha 的 meta（signin 要 username，注册/验证码要 email） */
export function buildCaptchaMeta(mode, kind, email) {
  if (kind === 'signin') {
    if (mode === 'email') return { email };
    if (mode === 'both') return { username: email, email };
    return { username: email };
  }
  return { email };
}

/**
 * 调 shield/captcha/init。仅当缓存不可用时真正发起。
 * @param {Function} userCall 预绑定 cfg 的 user 通道（见 channels.js）
 */
export async function obtainCaptchaToken(userCall, cfg, action, meta, deviceId) {
  if (cachedCaptchaUsable()) {
    return { token: captchaCache.token, url: '', cached: true };
  }

  const redirectUri = resolveRedirectUri(cfg);
  const device = deviceId || cfg.deviceId || newDeviceId();
  const body =
    cfg.authMode === 'strict'
      ? { captcha_token: captchaCache.token, client_id: cfg.clientId, device_id: device, action, meta, redirect_uri: redirectUri }
      : { device_id: device, client_id: cfg.clientId, action, meta, redirect_uri: redirectUri };

  const data = await userCall({ path: '/v1/shield/captcha/init', method: 'POST', deviceId: device, body });
  if (!data.captcha_token) {
    const { PikPakError, STATUS } = await import('./pikpak-client.js');
    throw new PikPakError('E_CAPTCHA', { status: STATUS.CAPTCHA_FAILED, httpStatus: 400, detail: data.url || null });
  }
  captchaCache.token = data.captcha_token;
  captchaCache.expiresAt = data.expires_in ? Date.now() + data.expires_in * 1000 : 0;
  return { token: data.captcha_token, url: data.url || '', cached: false };
}
