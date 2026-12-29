/**
 * PikPak Edge Core — 路由与入口（组装层）。
 *
 * 对外只暴露三个端点，平台无关：
 *   POST /api/rpc      { action, params }
 *   GET  /api/stream    ?url=            （下载 / 播放代理，支持 Range，域名白名单防 SSRF）
 *   GET  /api/health
 *
 * 动作实现在 actions-*.js，请求通道在 channels.js，captcha 在 captcha.js —— 见各模块注释。
 * 访问令牌由前端经 x-pikpak-token 头传入（无状态，不落库）。
 */
import {
  PikPakError,
  STATUS,
  isProxyableUrl,
  ok,
  fail,
  resolveConfig,
  resolveBuildHash,
} from './pikpak-client.js';
import { AUTH_ACTIONS } from './actions-auth.js';
import { FILE_ACTIONS } from './actions-files.js';
import { EXTRA_ACTIONS } from './actions-extra.js';
import { drive } from './channels.js';

const ACTIONS = Object.assign({}, AUTH_ACTIONS, FILE_ACTIONS, EXTRA_ACTIONS);

async function handleStream(request, cfg) {
  if (!cfg.proxyDownload) {
    throw new PikPakError('E_FORBIDDEN', { httpStatus: 403 });
  }
  const url = new URL(request.url);
  const target = url.searchParams.get('url');
  if (!target) throw new PikPakError('E_PARAM_MISSING', { status: STATUS.PARAM_MISSING, detail: 'url' });
  if (!isProxyableUrl(target)) throw new PikPakError('E_NOT_ALLOWED', { httpStatus: 403 });

  const headers = { 'user-agent': cfg.userAgent };
  const range = request.headers.get('range');
  if (range) headers.range = range;

  const init = { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers };
  const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined;
  if (signal) init.signal = signal;

  const upstream = await cfg.fetchImpl(target, init);
  const outHeaders = new Headers();
  for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']) {
    const value = upstream.headers.get(key);
    if (value) outHeaders.set(key, value);
  }
  outHeaders.set('access-control-allow-origin', '*');
  outHeaders.set('cache-control', 'public, max-age=3600');
  const fileName = url.searchParams.get('name');
  if (fileName) {
    outHeaders.set('content-disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(fileName));
  }
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}

/* ------------------------------------------------------------------ */
/* 路由                                                                */
/* ------------------------------------------------------------------ */

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type,x-pikpak-token,x-device-id',
  'access-control-max-age': '86400',
};

/**
 * 边缘函数统一入口。上下文形状与 Cloudflare Pages Functions 的 EventContext 兼容
 * （EdgeOne Makers 的 EventContext 也是 request / env 两个字段），
 * 因此适配层只需一行转发。
 */
export async function handlePikPakRequest(request, env) {
  const cfg = resolveConfig(env);
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    if (url.pathname === '/api/health') {
      return ok({
        service: 'pikpak-edge',
        version: '0.1.0',
        build: resolveBuildHash(env),
        runtime: typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : 'node',
        proxy_download: cfg.proxyDownload,
        upstream_proxy: Boolean(env && env.PIKPAK_FETCH),
        auth_mode: cfg.authMode,
        user_agent: cfg.userAgent,
        time: new Date().toISOString(),
      });
    }

    if (url.pathname === '/api/stream') {
      return await handleStream(request, cfg);
    }

    if (url.pathname === '/api/rpc') {
      if (request.method !== 'POST') {
        throw new PikPakError('E_BAD_REQUEST', { httpStatus: 405, detail: 'POST only' });
      }
      let payload;
      try {
        payload = await request.json();
      } catch (e) {
        throw new PikPakError('E_BAD_REQUEST', { httpStatus: 400 });
      }
      const action = payload && payload.action;
      const params = (payload && payload.params) || {};
      if (!action) throw new PikPakError('E_PARAM_MISSING', { status: STATUS.PARAM_MISSING, detail: 'action' });

      const handler = ACTIONS[action];
      if (!handler) throw new PikPakError('E_UNKNOWN_ACTION', { httpStatus: 404, detail: action });

      const ctx = {
        token: request.headers.get('x-pikpak-token') || params.access_token || '',
        deviceId: request.headers.get('x-device-id') || params.deviceId || params.device_id || '',
      };
      // device_id 与会话绑定：带上就把所有上游请求都挂在同一设备下
      cfg.deviceId = ctx.deviceId;
      cfg.origin = url.origin;
      const data = await handler(cfg, params, ctx);
      const res = ok({ action, ...(data && typeof data === 'object' && !Array.isArray(data) ? data : { result: data }) });
      for (const key of Object.keys(CORS_HEADERS)) res.headers.set(key, CORS_HEADERS[key]);
      return res;
    }

    throw new PikPakError('E_BAD_REQUEST', { httpStatus: 404, detail: url.pathname });
  } catch (err) {
    const res = fail(err);
    for (const key of Object.keys(CORS_HEADERS)) res.headers.set(key, CORS_HEADERS[key]);
    return res;
  }
}

export { PikPakError, STATUS };
