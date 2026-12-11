// 对比：直连 vs 代理 走完整登录链路（假账号），看上游拒绝方式是否变化
import { createProxyFetch } from '../edge-node/proxy-fetch.js';
import { handlePikPakRequest } from '../edge-core/pikpak-core.js';

async function login(label, env, email) {
  const res = await handlePikPakRequest(
    new Request('https://edge.local/api/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'auth.login', params: { username: email, password: 'NotARealPassw0rd' } }),
    }),
    env,
  );
  const body = await res.json();
  const err = body.error || {};
  const up = err.upstream || {};
  console.log(
    label.padEnd(8),
    'http=' + res.status,
    '| code=' + (err.code || 'OK'),
    '| upstream=' + (up.error || '-') + '/' + (up.error_code ?? '-'),
    '| endpoint=' + (up.endpoint || '-'),
    '| desc=' + String(up.error_description || err.message || '').slice(0, 70),
  );
  return body;
}

const stamp = Date.now();
await login('[直连]', {}, 'cmp-direct-' + stamp + '@example.com');

const proxyFetch = await createProxyFetch('socks5h://127.0.0.1:10808');
await login('[代理]', { PIKPAK_FETCH: proxyFetch }, 'cmp-proxy-' + stamp + '@example.com');
