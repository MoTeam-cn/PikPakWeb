const UA_OLD = 'PikPakWeb (github.com/UallenQbit/PikPakWeb)';
const CID = 'YNxT9w7GMdWvEOKa';
const SEC = 'F5hGE9NmC0K2s1J';
const EMAIL = 'edge-cmp-' + Date.now() + '@example.com';

// 1) 取两枚真实 captcha_token：一枚用 PikPakWeb 形态，一枚用我的形态
async function initCaptcha(mode) {
  const isOld = mode === 'old';
  const url = 'https://user.mypikpak.com/v1/shield/captcha/init' + (isOld ? '' : '?client_id=' + CID);
  const body = isOld
    ? { device_id: '0', client_id: CID, action: 'POST:/v1/auth/signin', meta: { email: EMAIL } }
    : { captcha_token: '', client_id: CID, device_id: 'a1b2c3d4e5f60718', action: 'POST:/v1/auth/signin', meta: { email: EMAIL }, redirect_uri: 'xlaccsdk01://xbase.cloud/callback?state=harbor' };
  const headers = { 'content-type': 'application/json', 'user-agent': UA_OLD };
  if (!isOld) headers['x-device-id'] = 'a1b2c3d4e5f60718';
  const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const j = await r.json();
  return j.captcha_token || '';
}

const tokOld = await initCaptcha('old');
const tokNew = await initCaptcha('new');
console.log('captcha_token 取得:', Boolean(tokOld), Boolean(tokNew));

// 2) 同一次登录，两种形态打上游，比较响应
async function signin(mode, captchaToken) {
  const isOld = mode === 'old';
  const url = 'https://user.mypikpak.com/v1/auth/signin' + (isOld ? '' : '?client_id=' + CID);
  const headers = { 'content-type': 'application/json', 'user-agent': UA_OLD };
  let body;
  if (isOld) {
    headers['x-captcha-token'] = captchaToken;
    body = { client_id: CID, username: EMAIL, password: 'NotARealPassw0rd' };
  } else {
    headers['x-device-id'] = 'a1b2c3d4e5f60718';
    body = { captcha_token: captchaToken, client_id: CID, client_secret: SEC, username: EMAIL, password: 'NotARealPassw0rd' };
  }
  const r = await fetch(url, { method: 'POST', headers, body: JSON.stringify(body) });
  const t = await r.text();
  return r.status + ' | ' + t.replace(/\s+/g, ' ').slice(0, 260);
}

console.log('\nPikPakWeb 形态 signin :', await signin('old', tokOld));
console.log('我的形态     signin :', await signin('new', tokNew));
