/**
 * 账号动作：登录 / 注册三步 / 刷新 / 资料 / 人工 captcha 回传。
 * 端点移植自 PikPakWeb 的 Login.php / Register.php / GetVerifiedCode.php。
 */
import { APP_USER_AGENT, PikPakError, STATUS } from './pikpak-client.js';
import { buildCaptchaMeta, captchaCacheState, newDeviceId, obtainCaptchaToken, resolveRedirectUri, storeManualCaptchaToken } from './captcha.js';
import { user } from './channels.js';

export function requireParam(params, key) {
  const value = params[key];
  if (value === undefined || value === null || value === '') {
    throw new PikPakError('E_PARAM_MISSING', { status: STATUS.PARAM_MISSING, httpStatus: 400, detail: key });
  }
  return value;
}

export function requireToken(ctx) {
  if (!ctx || !ctx.token) {
    throw new PikPakError('E_TOKEN_INVALID', { status: STATUS.TOKEN_INVALID, httpStatus: 401 });
  }
  return ctx.token;
}

/** 读取当前账号资料（失败不阻断登录流程） */
async function fetchProfile(cfg, token) {
  const data = await user(cfg, { path: '/v1/user/me', token });
  return {
    sub: data.sub,
    name: data.name || '',
    email: data.email || '',
    picture: data.picture || '',
    avatar: data.avatar || '',
    level: data.level || '',
  };
}

export const AUTH_ACTIONS = {

  /* ---------- 账号 ---------- */

  /**
   * 登录：captcha init -> /v1/auth/signin -> /v1/user/me
   * 与 alist 的 pikpak driver 对齐的三处关键细节：
   *   1. 整个会话绑定一个稳定的 device_id（登录、刷新、后续调用都用它）
   *   2. signin 的 body 里同时给 client_id 和 client_secret（否则签发的令牌刷新时会被拒：AccessProhibited）
   *   3. captcha_token 既进 body 也进 X-Captcha-Token 头
   */
  'auth.login': async (cfg, params, ctx) => {
    const username = requireParam(params, 'username');
    const password = requireParam(params, 'password');
    const strict = cfg.authMode === 'strict';
    // legacy 模式同样生成稳定 device_id：无设备指纹的请求更容易被风控标记（实测 UA+device 组合通过率最高）
    const deviceId = (ctx && ctx.deviceId) || params.device_id || newDeviceId();
    const localCfg = Object.assign({}, cfg, { deviceId });
    // 上游风控要求人工过校验时，允许前端把拿到的 captcha_token 回填，跳过 init。
    // 人工过验的 token 含金量更高（review 通过），写进缓存让后续所有请求复用。
    const captcha = params.captcha_token
      ? (() => {
          storeManualCaptchaToken(String(params.captcha_token), deviceId);
          return { token: String(params.captcha_token), url: '' };
        })()
      : await obtainCaptchaToken(
          (o) => user(localCfg, o),
          localCfg,
          'POST:/v1/auth/signin',
          buildCaptchaMeta(cfg.captchaMeta, 'signin', username),
          deviceId,
        );

    let token;
    try {
      // legacy 模式：请求体与 PikPakWeb 的 Login.php 完全一致（captcha_token 只走请求头）
      token = await user(
        localCfg,
        strict
          ? {
              path: '/v1/auth/signin',
              method: 'POST',
              captchaToken: captcha.token,
              captchaAction: 'POST:/v1/auth/signin',
              captchaMeta: buildCaptchaMeta(cfg.captchaMeta, 'signin', username),
              body: {
                captcha_token: captcha.token,
                client_id: cfg.clientId,
                client_secret: cfg.clientSecret,
                username,
                password,
              },
            }
          : {
              path: '/v1/auth/signin',
              method: 'POST',
              captchaToken: captcha.token,
              captchaAction: 'POST:/v1/auth/signin',
              captchaMeta: buildCaptchaMeta(cfg.captchaMeta, 'signin', username),
              body: { client_id: cfg.clientId, username, password },
            },
      );
    } catch (err) {
      if (err instanceof PikPakError && err.code === 'E_CAPTCHA' && captcha.url) {
        throw new PikPakError('E_CAPTCHA_REQUIRED', {
          status: STATUS.CAPTCHA_FAILED,
          httpStatus: 400,
          // 把回跳地址一起给出：用户能直接看到「过完校验会回到哪里」，排障不用猜
          detail: { captcha_url: captcha.url, redirect_uri: resolveRedirectUri(cfg) },
          upstream: err.upstream,
        });
      }
      throw err;
    }

    if (!token.access_token) {
      throw new PikPakError('E_LOGIN_FAILED', { status: STATUS.LOGIN_FAILED, httpStatus: 401 });
    }
    const profile = await fetchProfile(localCfg, token.access_token);
    return {
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      expires_in: token.expires_in,
      sub: token.sub,
      device_id: deviceId,
      auth_mode: cfg.authMode,
      captcha_url: captcha.url || '',
      user: profile,
    };
  },

  /**
   * 用 refresh_token 换新 access_token（客户端凭据只在边缘侧出现）。
   * 必须带登录时那一个 x-device-id + ?client_id=，否则上游回 invalid_grant: AccessProhibited。
   */
  'auth.refresh': async (cfg, params, ctx) => {
    const refreshToken = requireParam(params, 'refresh_token');
    const deviceId = (ctx && ctx.deviceId) || params.device_id || '';
    const localCfg = Object.assign({}, cfg, { deviceId: deviceId || cfg.deviceId });
    const data = await user(localCfg, {
      path: '/v1/auth/token',
      method: 'POST',
      token: undefined,
      headers: { 'user-agent': APP_USER_AGENT }, // 上游拒绝浏览器 UA + client_secret 组合
      body: {
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      },
    });
    if (!data.access_token) {
      throw new PikPakError('E_REFRESH_REJECTED', { status: STATUS.TOKEN_INVALID, httpStatus: 401 });
    }
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token || refreshToken,
      expires_in: data.expires_in,
      device_id: deviceId,
    };
  },

  /** 注册第一步：发送邮箱验证码 */
  'auth.verification.send': async (cfg, params) => {
    const email = requireParam(params, 'email');
    const captcha = await obtainCaptchaToken(
      (o) => user(cfg, o),
      cfg,
      'POST:/v1/auth/verification',
      buildCaptchaMeta(cfg.captchaMeta, 'verify', email),
      cfg.deviceId,
    );
    const data = await user(cfg, {
      path: '/v1/auth/verification',
      method: 'POST',
      captchaToken: captcha.token,
      body: {
        captcha_token: captcha.token,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        email,
        target: 'ANY',
      },
    });
    return { verification_id: data.verification_id, expires_in: data.expires_in };
  },

  /** 注册第二步：校验验证码 -> verification_token */
  'auth.verification.verify': async (cfg, params) => {
    const verificationId = requireParam(params, 'verification_id');
    const verificationCode = requireParam(params, 'verification_code');
    const data = await user(cfg, {
      path: '/v1/auth/verification/verify',
      method: 'POST',
      body: { client_id: cfg.clientId, verification_id: verificationId, verification_code: verificationCode },
    });
    if (!data.verification_token) {
      throw new PikPakError('E_VERIFY_FAILED', { status: STATUS.VERIFY_FAILED, httpStatus: 400 });
    }
    return { verification_token: data.verification_token };
  },

  /** 注册第三步：captcha init -> /v1/auth/signup */
  'auth.signup': async (cfg, params) => {
    const email = requireParam(params, 'email');
    const password = requireParam(params, 'password');
    const verificationToken = requireParam(params, 'verification_token');
    const captcha = await obtainCaptchaToken(
      (o) => user(cfg, o),
      cfg,
      'POST:/v1/auth/signup',
      buildCaptchaMeta(cfg.captchaMeta, 'signup', email),
      cfg.deviceId,
    );
    const data = await user(cfg, {
      path: '/v1/auth/signup',
      method: 'POST',
      captchaToken: captcha.token,
      body: {
        captcha_token: captcha.token,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        verification_token: verificationToken,
        email,
        password,
      },
    });
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_in: data.expires_in,
      sub: data.sub,
      device_id: cfg.deviceId,
    };
  },

  /** 当前账号资料 */
  'auth.me': async (cfg, params, ctx) => fetchProfile(cfg, requireToken(ctx)),

  /**
   * 人工过验后回传 captcha_token：写进缓存，后续所有请求复用（不再 init）。
   * /captcha-callback 页在拿到 token 后调用；不需要登录态。
   */
  'auth.captcha.submit': async (cfg, params) => {
    const token = requireParam(params, 'captcha_token');
    storeManualCaptchaToken(token);
    return { stored: true, expires_in: Math.round(MANUAL_TOKEN_TTL_MS / 1000) };
  },

  /**
   * 诊断：不打账号接口，只做一次 captcha init，把上游判定出的信息摊开。
   * 用来区分「请求写错了」还是「出口 IP 被上游按地区/风控拒了」。
   */
  'system.diagnose': async (cfg, params, ctx) => {
    const email = params.email || 'diagnose@example.com';
    const diagDevice = ctx.deviceId || cfg.deviceId || newDeviceId();
    const diagCfg = Object.assign({}, cfg, { deviceId: diagDevice });
    const captcha = await obtainCaptchaToken(
      (o) => user(diagCfg, o),
      diagCfg,
      'POST:/v1/auth/signin',
      buildCaptchaMeta(cfg.captchaMeta, 'signin', email),
      diagDevice,
    );
    let country = null;
    let event = null;
    try {
      const parsed = new URL(captcha.url);
      country = parsed.searchParams.get('countryCode');
      event = parsed.searchParams.get('event');
    } catch (e) {
      /* 没有 url 属于正常情况（未触发风控） */
    }
    return {
      client_id: cfg.clientId,
      auth_mode: cfg.authMode,
      captcha_meta: cfg.captchaMeta,
      captcha_redirect_uri: resolveRedirectUri(cfg),
      captcha_token: Boolean(captcha.token),
      captcha_from_cache: Boolean(captcha.cached),
      captcha_cache_expires_in: captchaCacheState().expiresIn,
      human_captcha_required: Boolean(captcha.url),
      country_code: country,
      captcha_event: event,
      edge_ip: null,
      note:
        'country_code 是上游按出口 IP 判定的地区。PikPak 对部分地区（如 CN）不提供服务，登录会被拒（invalid_grant / AccessProhibited）。' +
        '这不是请求体的问题：请让请求从境外出口发出（部署到边缘节点，或本地用 PIKPAK_PROXY 走代理）。',
    };
  },


  /** 人工过验后回传 captcha_token：写进缓存，后续所有请求复用（不再 init）。不需要登录态。 */
  'auth.captcha.submit': async (cfg, params) => {
    const token = requireParam(params, 'captcha_token');
    storeManualCaptchaToken(token);
    return { stored: true, expires_in: Math.round(30 * 60) };
  },
};
