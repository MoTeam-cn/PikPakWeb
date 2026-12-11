/**
 * EdgeOne Makers Cloud Functions 适配层（Node.js 20 运行时）。
 * 文件系统路由：cloud-functions/api/[[default]].js -> /api/*
 * EventContext = { request, env, params, clientIp, server, geo }，与 Pages Functions 形状一致，
 * 所以核心代码一行都不需要改。
 *
 * 额外能力（Node 独有）：环境变量 PIKPAK_PROXY= socks5h://host:port 或 http://host:port 时，
 * 上游请求经该代理转发 —— PikPak 会按机房 IP 地区风控，用它换出口。
 */
import { handlePikPakRequest } from '../_lib/pikpak-core.js';
import { createProxyFetch } from '../_lib/proxy-fetch.js';

let memo = { proxy: '', fetch: undefined };

async function resolveProxyFetch(proxyUrl) {
  if (!proxyUrl) return undefined;
  if (memo.proxy === proxyUrl) return memo.fetch;
  try {
    const fetchImpl = await createProxyFetch(proxyUrl);
    memo = { proxy: proxyUrl, fetch: fetchImpl };
    return fetchImpl;
  } catch (err) {
    console.warn('[pikpak-edge] PIKPAK_PROXY 初始化失败，将直连上游：', err);
    memo = { proxy: proxyUrl, fetch: undefined };
    return undefined;
  }
}

export const onRequest = async (context) => {
  const env = { ...(context.env || {}) };
  const proxyFetch = await resolveProxyFetch(env.PIKPAK_PROXY);
  if (proxyFetch) env.PIKPAK_FETCH = proxyFetch;
  return handlePikPakRequest(context.request, env);
};
