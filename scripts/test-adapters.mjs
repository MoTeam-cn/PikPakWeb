// 平台适配层集成测试：验证两个适配层（Cloudflare Pages / EdgeOne Makers）
// 用同一份 core 都能正确响应，且 EventContext 形状可直接复用。
import { onRequest as pagesAdapter } from '../functions/api/[[default]].js';
import { onRequest as makersAdapter } from '../cloud-functions/api/[[default]].js';

let pass = 0;
const fails = [];
function check(name, cond, extra) {
  if (cond) { pass += 1; console.log('PASS ' + name); }
  else { fails.push(name); console.log('FAIL ' + name + ' -> ' + JSON.stringify(extra)); }
}

async function call(adapter, path, init, env) {
  const request = new Request('https://edge.example.com' + path, init);
  const response = await adapter({ request, env: env || {}, params: {}, clientIp: '127.0.0.1', server: { region: 'test' } });
  let body = null;
  try { body = await response.json(); } catch (e) { body = null; }
  return { status: response.status, body, headers: response.headers };
}

for (const [label, adapter] of [['Cloudflare Pages', pagesAdapter], ['EdgeOne Makers', makersAdapter]]) {
  const health = await call(adapter, '/api/health', { method: 'GET' });
  check(label + ' /api/health', health.status === 200 && health.body && health.body.ok === true && health.body.data.service === 'pikpak-edge', health.body);

  const bad = await call(adapter, '/api/rpc', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ action: 'file.list', params: {} }) });
  check(label + ' 无 token 拒绝', bad.status === 401 && bad.body.error.code === 'E_TOKEN_INVALID', bad.body);

  const cors = await call(adapter, '/api/rpc', { method: 'OPTIONS' });
  check(label + ' CORS 预检 204', cors.status === 204 && cors.headers.get('access-control-allow-origin') === '*');

  const envQuota = await call(adapter, '/api/health', { method: 'GET' }, { PIKPAK_PROXY_DOWNLOAD: '0' });
  check(label + ' env 生效（关闭代理）', envQuota.body.data.proxy_download === false, envQuota.body);

  const legacy = await call(adapter, '/api/nope', { method: 'GET' });
  check(label + ' 未知路径 404 信封', legacy.status === 404 && legacy.body.ok === false, legacy.body);
}

console.log('\n=== ' + pass + ' passed, ' + fails.length + ' failed ===');
if (fails.length) process.exit(1);
