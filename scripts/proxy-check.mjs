// 代理自检：node scripts/proxy-check.mjs socks5h://127.0.0.1:10808
// 会分别用「直连」和「代理」各做一次 captcha init，对比上游判定出的地区码。
import { createProxyFetch, normalizeProxy } from '../edge-node/proxy-fetch.js';
import { handlePikPakRequest } from '../edge-core/pikpak-core.js';

const raw = process.argv[2] || process.env.PIKPAK_PROXY || 'socks5h://127.0.0.1:10808';
const proxy = normalizeProxy(raw);

async function diagnose(label, env) {
  const res = await handlePikPakRequest(
    new Request('https://edge.local/api/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'system.diagnose', params: {} }),
    }),
    env,
  );
  const body = await res.json();
  if (!body.ok) {
    console.log(label.padEnd(10), 'FAILED ->', JSON.stringify(body.error));
    return body;
  }
  const d = body.data;
  console.log(label.padEnd(10), 'country=' + (d.country_code || 'none'), '| 人工校验=' + d.human_captcha_required, '| event=' + (d.captcha_event || '-'));
  return body;
}

async function egressIp(fetchImpl) {
  try {
    const res = await (fetchImpl || fetch)('https://ipinfo.io/json', { headers: { 'user-agent': 'pikpak-edge' } });
    const json = await res.json();
    return json.country + ' / ' + json.city + ' / ' + json.ip;
  } catch (err) {
    return 'ERR ' + (err && err.message ? err.message : String(err));
  }
}

console.log('直连出口 :', await egressIp(undefined));
await diagnose('[直连]', {});

console.log('\n使用代理 :', proxy);
let proxyFetch;
try {
  proxyFetch = await createProxyFetch(proxy);
} catch (err) {
  console.log('代理初始化失败：', err && err.message ? err.message : err);
  process.exit(1);
}
console.log('代理出口 :', await egressIp(proxyFetch));
await diagnose('[代理]', { PIKPAK_FETCH: proxyFetch });
