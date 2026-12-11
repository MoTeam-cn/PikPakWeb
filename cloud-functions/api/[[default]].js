/**
 * EdgeOne Makers Cloud Functions 适配层（Node.js 20 运行时）。
 * 文件系统路由：cloud-functions/api/[[default]].js -> /api/*
 * EventContext = { request, env, params, clientIp, server, geo }，与 Pages Functions 形状一致，
 * 所以核心代码一行都不需要改。
 *
 * 额外能力（Node 独有）：设置环境变量 PIKPAK_PROXY 时，上游请求经该代理转发。
 * PikPak 按出口 IP 地区做限制，机房 IP 被风控时用它换出口。
 */
import { handlePikPakRequest } from '../_lib/pikpak-core.js';

let memoProxy = { proxy: '', fetch: undefined };

async function resolveProxyFetch(proxyUrl) {
  if (!proxyUrl) return undefined;
  if (memoProxy.proxy === proxyUrl) return memoProxy.fetch;
  try {
    const { ProxyAgent } = await import('undici');
    const dispatcher = new ProxyAgent(proxyUrl);
    const fetchImpl = (input, init = {}) => fetch(input, { ...init, dispatcher });
    memoProxy = { proxy: proxyUrl, fetch: fetchImpl };
    return fetchImpl;
  } catch (err) {
    console.warn('[pikpak-edge] PIKPAK_PROXY 初始化失败，将直连上游：', err);
    memoProxy = { proxy: proxyUrl, fetch: undefined };
    return undefined;
  }
}

export const onRequest = async (context) => {
  const env = { ...(context.env || {}) };
  const proxyFetch = await resolveProxyFetch(env.PIKPAK_PROXY);
  if (proxyFetch) env.PIKPAK_FETCH = proxyFetch;
  return handlePikPakRequest(context.request, env);
};
