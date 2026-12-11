/**
 * 上游请求通道 —— drive() 与 user()。
 *
 * 两件事集中在这里做，动作层（actions-*）不重复：
 *   1. 自动附带缓存的 X-Captcha-Token（captcha.js）；
 *   2. 上游回 error_code 9（验证码过期）时：丢缓存 → 重新 init → 重试一次。
 *      user 通道重放 init 上下文靠调用方传 captchaAction / captchaMeta。
 *
 * 实测：captcha/init 不能带 ?client_id=（会 409），其余 user 系接口需要。
 */
import {
  cachedCaptchaUsable,
  currentCaptchaToken,
  invalidateCaptcha,
  obtainCaptchaToken,
} from './captcha.js';
import { PikPakError, pikpakCall } from './pikpak-client.js';

/** drive 系接口（api-drive.mypikpak.com） */
export async function drive(cfg, options) {
  const opts = Object.assign({ host: 'drive', deviceId: cfg.deviceId }, options);
  if (!opts.captchaToken && cachedCaptchaUsable(cfg.deviceId)) opts.captchaToken = currentCaptchaToken(cfg.deviceId);
  try {
    return await pikpakCall(cfg, opts);
  } catch (err) {
    if (err instanceof PikPakError && err.upstream?.error_code === 9) {
      invalidateCaptcha();
      const captcha = await obtainCaptchaToken((o) => userRaw(cfg, o), cfg, 'POST:' + (opts.path || ''), {}, cfg.deviceId);
      return pikpakCall(cfg, Object.assign({}, opts, { captchaToken: captcha.token }));
    }
    throw err;
  }
}

/** user 系接口（user.mypikpak.com）：signin / signup / verification / token 刷新 */
export async function user(cfg, options) {
  const opts = Object.assign({}, options);
  if (!opts.captchaToken && cachedCaptchaUsable(cfg.deviceId)) opts.captchaToken = currentCaptchaToken(cfg.deviceId);

  const call = (extra) => {
    const merged = Object.assign({ host: 'user', deviceId: cfg.deviceId }, opts, extra);
    if (merged.path && merged.path.indexOf('captcha/init') >= 0) {
      delete merged.query; // init 独不适用 ?client_id=
    } else {
      merged.query = Object.assign({ client_id: cfg.clientId }, opts.query || {});
    }
    return pikpakCall(cfg, merged);
  };

  try {
    return await call();
  } catch (err) {
    if (err instanceof PikPakError && err.upstream?.error_code === 9 && opts.captchaAction && !opts.captchaRetried) {
      invalidateCaptcha();
      const captcha = await obtainCaptchaToken((o) => userRaw(cfg, o), cfg, opts.captchaAction, opts.captchaMeta || {}, cfg.deviceId);
      return call({ captchaToken: captcha.token, captchaRetried: true });
    }
    throw err;
  }
}

/** 不带缓存注入的原始 user 调用（专供 init 自身使用，避免递归注入） */
function userRaw(cfg, options) {
  const merged = Object.assign({ host: 'user', deviceId: cfg.deviceId }, options);
  if (merged.path && merged.path.indexOf('captcha/init') >= 0) delete merged.query;
  else merged.query = Object.assign({ client_id: cfg.clientId }, options.query || {});
  return pikpakCall(cfg, merged);
}
