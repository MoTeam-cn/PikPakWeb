import { defineConfig, type Plugin } from 'vite';
import vue from '@vitejs/plugin-vue';
import { fileURLToPath } from 'node:url';

/**
 * 本地开发把 /api/* 直接交给 edge-core 处理，和线上边缘函数跑的是同一份代码，
 * 因此不需要额外起后端进程，也不存在「本地一套、线上另一套」的偏差。
 */
let proxyFetchMemo: { proxy: string; fetch?: (input: any, init?: any) => Promise<Response> } | null = null;

/**
 * 本地可选代理：设置了 PIKPAK_PROXY 时，把上游请求交给它转发。
 * 原因：PikPak 按出口 IP 所属地区做限制，大陆出口登录会直接被拒
 * （/v1/auth/signin 返回 invalid_grant: AccessProhibited）。
 * 支持 socks5h://（v2rayN / clash 的 10808 之类）与 http:// 两种。
 */
async function getProxyFetch() {
  const proxy = process.env.PIKPAK_PROXY || process.env.PROXY || '';
  if (!proxy) return undefined;
  if (proxyFetchMemo && proxyFetchMemo.proxy === proxy) return proxyFetchMemo.fetch;
  const { createProxyFetch } = await import('./edge-node/proxy-fetch.js');
  const fetchImpl = await createProxyFetch(proxy);
  proxyFetchMemo = { proxy, fetch: fetchImpl };
  return fetchImpl;
}

function edgeApiDev(): Plugin {
  return {
    name: 'pikpak-edge-api-dev',
    configureServer(server) {
      server.middlewares.use(async (req, res, next) => {
        const url = req.url || '';
        if (!url.startsWith('/api/')) return next();
        try {
          const { handlePikPakRequest } = await import('./edge-core/pikpak-core.js');
          const proxyFetch = await getProxyFetch();
          const chunks: Buffer[] = [];
          for await (const chunk of req) chunks.push(chunk as Buffer);
          const method = (req.method || 'GET').toUpperCase();
          const headers = new Headers();
          for (const [key, value] of Object.entries(req.headers)) {
            if (typeof value === 'string') headers.set(key, value);
          }
          const init: RequestInit = { method, headers };
          if (method !== 'GET' && method !== 'HEAD' && chunks.length) {
            init.body = Buffer.concat(chunks);
          }
          // 用真实 Host 构造 Request：核心会根据这个 origin 生成 captcha 回跳地址，
          // 写死端口会让回跳地址指到别的端口（那里没有服务，token 就回不来）
          const host = (req.headers['x-forwarded-host'] as string) || req.headers.host || '127.0.0.1:5180';
          const proto = (req.headers['x-forwarded-proto'] as string) || 'http';
          const request = new Request(new URL(url, proto + '://' + host), init);
          const env = { ...(process.env as Record<string, string>) } as Record<string, unknown>;
          if (proxyFetch) env.PIKPAK_FETCH = proxyFetch;
          const response = await handlePikPakRequest(request, env);
          res.statusCode = response.status;
          response.headers.forEach((value, key) => res.setHeader(key, value));
          const buffer = Buffer.from(await response.arrayBuffer());
          res.end(buffer);
        } catch (err) {
          res.statusCode = 500;
          res.setHeader('content-type', 'application/json;charset=UTF-8');
          res.end(JSON.stringify({ ok: false, error: { code: 'E_DEV', message: String(err) } }));
        }
      });
    },
  };
}

export default defineConfig({
  plugins: [vue(), edgeApiDev()],
  resolve: {
    alias: {
      '@': fileURLToPath(new URL('./src', import.meta.url)),
    },
  },
  build: {
    target: 'es2022',
    sourcemap: false,
    chunkSizeWarningLimit: 1600,
  },
  server: {
    port: 5180,
  },
});
