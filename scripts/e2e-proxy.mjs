// 端到端：走 EdgeOne 适配层 + PIKPAK_PROXY 环境变量，验证代理真的生效
import { onRequest } from '../cloud-functions/api/[[default]].js';

async function call(env, label) {
  const res = await onRequest({
    request: new Request('https://edge.local/api/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'system.diagnose', params: {} }),
    }),
    env,
    params: {},
  });
  const body = await res.json();
  if (!body.ok) {
    console.log(label.padEnd(16), 'FAILED ->', JSON.stringify(body.error));
    return;
  }
  console.log(label.padEnd(16), 'http=' + res.status, '| country=' + body.data.country_code, '| auth_mode=' + body.data.auth_mode);
}

const health = await onRequest({ request: new Request('https://edge.local/api/health'), env: { PIKPAK_PROXY: 'socks5h://127.0.0.1:10808' }, params: {} });
console.log('health(上游代理) :', JSON.stringify((await health.json()).data));

await call({}, '[直连]');
await call({ PIKPAK_PROXY: 'socks5h://127.0.0.1:10808' }, '[经10808代理]');
