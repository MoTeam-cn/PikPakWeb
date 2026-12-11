const CID = 'YNxT9w7GMdWvEOKa';
const sleep = (ms) => new Promise(r => setTimeout(r, ms));
const EMAIL = 'probe-' + Date.now() + '@example.com';

async function init(label, redirectUri) {
  const body = { device_id: '0', client_id: CID, action: 'POST:/v1/auth/signin', meta: { username: EMAIL } };
  if (redirectUri) body.redirect_uri = redirectUri;
  const r = await fetch('https://user.mypikpak.com/v1/shield/captcha/init', {
    method: 'POST',
    headers: { 'content-type': 'application/json', 'user-agent': 'PikPakWeb (github.com/UallenQbit/PikPakWeb)' },
    body: JSON.stringify(body),
  });
  const j = await r.json();
  if (!j.url) { console.log(label.padEnd(26), r.status, '| 无挑战 | token=' + Boolean(j.captcha_token), j.error || ''); return; }
  const u = new URL(j.url);
  console.log(label.padEnd(26), r.status, '| redirect_uri=' + (u.searchParams.get('redirect_uri') || '(空)'));
}
await init('A 不带 redirect_uri', '');
await sleep(8000);
await init('B 自定义 https 回调', 'https://pikpak-edge.example.com/captcha-callback');
