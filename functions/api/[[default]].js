/**
 * Cloudflare Pages Functions 适配层。
 * 文件系统路由：functions/api/[[default]].js -> /api/*
 * Cloudflare 的构建器会用 esbuild 打包 import，_lib/ 是 scripts/sync-core.mjs 生成的副本。
 */
import { handlePikPakRequest } from '../_lib/pikpak-core.js';

export const onRequest = (context) => handlePikPakRequest(context.request, context.env || {});
