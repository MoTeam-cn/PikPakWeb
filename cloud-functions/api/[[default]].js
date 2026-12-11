/**
 * EdgeOne Makers Cloud Functions 适配层（Node.js 20 运行时）。
 * 文件系统路由：cloud-functions/api/[[default]].js -> /api/*
 * EventContext = { request, env, params, clientIp, server, geo }，与 Pages Functions 形状一致，
 * 所以核心代码一行都不需要改。
 */
import { handlePikPakRequest } from '../_lib/pikpak-core.js';

export const onRequest = (context) => handlePikPakRequest(context.request, context.env || {});
