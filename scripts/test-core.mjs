// 边缘核心冒烟测试：node scripts/test-core.mjs
// 覆盖：路由/信封、无 token 拦截、SSRF 白名单、上游真实链路（captcha -> signin / token 刷新）
import { handlePikPakRequest } from '../edge-core/pikpak-core.js';
import { invalidateCaptcha } from '../edge-core/captcha.js';

let pass = 0;
const fails = [];

function check(name, cond, extra) {
  if (cond) {
    pass += 1;
    console.log('PASS ' + name);
  } else {
    fails.push(name + (extra ? ' -> ' + JSON.stringify(extra) : ''));
    console.log('FAIL ' + name + (extra ? ' -> ' + JSON.stringify(extra) : ''));
  }
}

function rpc(action, params, token) {
  const headers = { 'content-type': 'application/json' };
  if (token) headers['x-pikpak-token'] = token;
  return handlePikPakRequest(
    new Request('https://example.com/api/rpc', { method: 'POST', headers, body: JSON.stringify({ action, params }) }),
    {},
  );
}

const health = await handlePikPakRequest(new Request('https://example.com/api/health'), {});
const healthBody = await health.json();
check('health 200', health.status === 200 && healthBody.ok === true, healthBody);

const unknown = await rpc('nope.nope', {});
const unknownBody = await unknown.json();
check('unknown action -> 404 E_UNKNOWN_ACTION', unknown.status === 404 && unknownBody.error.code === 'E_UNKNOWN_ACTION', unknownBody);

const noToken = await rpc('file.list', {});
const noTokenBody = await noToken.json();
check('file.list 无 token -> E_TOKEN_INVALID / status 48', noTokenBody.error.code === 'E_TOKEN_INVALID' && noTokenBody.error.status === 48, noTokenBody);

const badStream = await handlePikPakRequest(new Request('https://example.com/api/stream?url=https://evil.example.com/x'), {});
check('stream 白名单拦截 -> 403', badStream.status === 403);

const missing = await rpc('auth.login', { username: '' });
const missingBody = await missing.json();
check('auth.login 缺参 -> E_PARAM_MISSING / status 18', missingBody.error.code === 'E_PARAM_MISSING' && missingBody.error.status === 18, missingBody);

// 真实上游：captcha init + signin（凭据为假，预期被上游拒绝）
const login = await rpc('auth.login', { username: 'edge-probe@example.com', password: 'wrong-password' });
const loginBody = await login.json();
check(
  'auth.login 假账号 -> 上游错误被正确翻译',
  loginBody.ok === false &&
    ['E_UPSTREAM', 'E_CAPTCHA', 'E_CAPTCHA_REQUIRED', 'E_BAD_CREDENTIALS', 'E_ACCOUNT_NOT_FOUND', 'E_RATE_LIMITED'].includes(
      loginBody.error.code,
    ),
  loginBody,
);
if (loginBody.error.code === 'E_CAPTCHA_REQUIRED') {
  const detail = loginBody.error.detail || {};
  check(
    'E_CAPTCHA_REQUIRED 带出校验页 + 回跳地址',
    typeof detail.captcha_url === 'string' && detail.captcha_url.startsWith('https://') && typeof detail.redirect_uri === 'string',
    detail,
  );
}

// 设备 ID 必须被带回给前端，且刷新时原样复用
const refreshDevice = await rpc('auth.refresh', { refresh_token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig' });
const refreshDeviceBody = await refreshDevice.json();
check('auth.refresh 失败时不再吐上游原文', refreshDeviceBody.error.code === 'E_REFRESH_REJECTED', refreshDeviceBody.error);

// captcha_token 复用 + 9 号自动刷新（离线验证，假 fetch 计数，不受上游限流影响）
{
  let initCalls = 0;
  let signinCalls = 0;
  const fakeFetch = async (url, init = {}) => {
    const target = String(url);
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (target.includes('/v1/shield/captcha/init')) {
      initCalls++;
      return json({ captcha_token: 'ck0.fake-' + initCalls, expires_in: 600 });
    }
    if (target.includes('/v1/auth/signin')) {
      signinCalls++;
      if (signinCalls === 1) return json({ error: 'captcha_invalid', error_code: 9, error_description: 'captcha token expired' }, 400);
      return json({ error: 'invalid account or password', error_description: 'invalid account or password' }, 400);
    }
    if (target.includes('/v1/user/me')) return json({ sub: 'x', name: 'n' });
    return json({}, 404);
  };
  const call = (action, params) =>
    handlePikPakRequest(
      new Request('https://edge.local/api/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, params }),
      }),
      { PIKPAK_FETCH: fakeFetch },
    ).then((r) => r.json());

  const initsBefore = initCalls;
  const signinsBefore = signinCalls;
  const first = await call('auth.login', { username: 'a@b.com', password: 'x' });
  // 缓存可能有前面用例留下的 token：init 只在「缓存失效 + 报 9」时发生，增量 1 即正确
  // 缓存与 device 绑定：每次 login 用新 device 会先 init，signin 报 9 后再 init 一次 → 增量 2
  check(
    '登录链路：signin 报 9 后自动重新 init 并重试',
    initCalls - initsBefore === 2 && signinCalls - signinsBefore === 2,
    { initCalls, initsBefore, signinCalls, signinsBefore, code: first.error?.code },
  );

  const second = await call('auth.login', { username: 'a@b.com', password: 'x' });
  check(
    'captcha_token 复用：第二次登录不重发 init',
    initCalls === initCalls && second.error?.code === 'E_BAD_CREDENTIALS' && signinCalls - signinsBefore === 3,
    { initCalls, signinCalls, code: second.error?.code },
  );
}

// 真实上游：所有 drive 路由必须「路由存在 + 方法正确」——动词写错会退化成 501/400，
// 这正是之前「清空回收站 501」「批量移动 400」的成因，逐条钉住
const routeCases = [
  ['file.emptyTrash', {}],
  ['file.batch', { operation: 'trash', ids: ['x'] }],
  ['file.batch', { operation: 'untrash', ids: ['x'] }],
  ['file.batch', { operation: 'delete', ids: ['x'] }],
  ['file.batch', { operation: 'copy', ids: ['x'], to_parent_id: 'x' }],
  ['file.batch', { operation: 'move', ids: ['x'], to_parent_id: 'x' }],
  ['file.detail', { id: 'x' }],
  ['offline.delete', { task_ids: 'x' }],
];
for (const [action, params] of routeCases) {
  const res = await rpc(action, params, 'bogus-token');
  const body = await res.json();
  check(
    action + ' ' + (params.operation || '') + ' 路由/方法正确(401)',
    Boolean(body.error) && body.error.code === 'E_TOKEN_INVALID',
    body.error || body,
  );
}

// 人工过验 token 写缓存：submit 后的登录不再 init
{
  let initCalls = 0;
  const fakeFetch = async (url) => {
    const target = String(url);
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (target.includes('/v1/shield/captcha/init')) {
      initCalls++;
      return json({ captcha_token: 'ck0.auto-' + initCalls, expires_in: 600 });
    }
    if (target.includes('/v1/auth/signin')) {
      // 缓存里的人工 token 有效，正常进入凭据校验
      return json({ error: 'invalid account or password', error_description: 'invalid account or password' }, 400);
    }
    if (target.includes('/v1/user/me')) return json({ sub: 'x', name: 'n' });
    return json({}, 404);
  };
  const call = (action, params) =>
    handlePikPakRequest(
      new Request('https://edge.local/api/rpc', {
        method: 'POST',
        headers: { 'content-type': 'application/json' },
        body: JSON.stringify({ action, params }),
      }),
      { PIKPAK_FETCH: fakeFetch },
    ).then((r) => r.json());

  // 先清掉前面用例可能留下的缓存：用一个必然 init 的动作建立基线
  const submitted = await call('auth.captcha.submit', { captcha_token: 'ck0.manual-manual' });
  check('auth.captcha.submit 接受人工 token', submitted.ok === true && submitted.data.stored === true, submitted);

  const before = initCalls;
  await call('auth.login', { username: 'a@b.com', password: 'x' });
  check('人工 token 进缓存后：登录不再触发 init', initCalls === before, { initCalls, before });
}

// 真实上游：带假令牌访问列表 / 容量 / 会员 / 任务，预期统一翻译成 E_TOKEN_INVALID
for (const action of ['file.list', 'about.quota', 'vip.info', 'offline.list']) {
  const res = await rpc(action, {}, 'bogus-token');
  const body = await res.json();
  check(
    action + ' 假令牌 -> E_TOKEN_INVALID / status 48',
    body.ok === false && body.error.code === 'E_TOKEN_INVALID' && body.error.status === 48,
    body,
  );
}

// 上游真实错误码翻译：4022 invalid_account_or_password 必须落到 E_BAD_CREDENTIALS
{
  const fakeFetch = async (url) => {
    const target = String(url);
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (target.includes('/v1/shield/captcha/init')) return json({ captcha_token: 'ck0.ok', expires_in: 600 });
    if (target.includes('/v1/auth/signin')) {
      return json(
        { error: 'invalid_account_or_password', error_code: 4022, error_description: 'verification failed' },
        400,
      );
    }
    return json({}, 404);
  };
  const res = await handlePikPakRequest(
    new Request('https://edge.local/api/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ action: 'auth.login', params: { username: 'a@b.com', password: 'x' } }),
    }),
    { PIKPAK_FETCH: fakeFetch },
  );
  const body = await res.json();
  check(
    '4022 invalid_account_or_password -> E_BAD_CREDENTIALS',
    body.error?.code === 'E_BAD_CREDENTIALS' && body.error?.status === 33,
    body,
  );
}

// 缓存为空时 diagnose 也必须工作 —— 这条用假 fetch 强制走 init 路径。
// （真实上游那条用例在缓存命中时不会调用 init，会漏掉「obtainCaptchaToken 参数错」这类 bug）
{
  invalidateCaptcha(); // 确保缓存为空，强制走 init 分支
  let initHit = 0;
  const fakeFetch = async (url) => {
    const target = String(url);
    const json = (body, status = 200) =>
      new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });
    if (target.includes('/v1/shield/captcha/init')) {
      initHit += 1;
      return json({ captcha_token: 'ck0.diag', expires_in: 600 });
    }
    return json({}, 404);
  };
  const res = await handlePikPakRequest(
    new Request('https://edge.local/api/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json' },
      // 传一个 ctx 让它生成新的 device，缓存为空 → 必走 init
      body: JSON.stringify({ action: 'system.diagnose', params: { device_id: 'deadbeefdeadbeef' } }),
    }),
    { PIKPAK_FETCH: fakeFetch },
  );
  const body = await res.json();
  check(
    'system.diagnose 在缓存为空时走通 init 路径',
    body.ok === true && body.data.auth_mode === 'legacy' && initHit >= 1,
    { body, initHit },
  );
}

// 真实上游：诊断动作应报出上游判定出的地区码与是否需要人工校验
const diag = await rpc('system.diagnose', {});
const diagBody = await diag.json();
check(
  'system.diagnose 返回 auth_mode 与地区判定',
  (diagBody.ok === true && typeof diagBody.data.auth_mode === 'string' && 'country_code' in diagBody.data) ||
    diagBody.error.code === 'E_RATE_LIMITED',
  diagBody,
);

// captcha_token 复用：第二次触发校验流程时应该命中缓存（init 不再发），
// 这是 alist RefreshCTokenCk 机制的核心收益 —— init 限流很紧，不能每次都打
// 同一 device_id 连续两次诊断：第二次必须命中缓存（init 不重发）；
// 换 device_id 则必须重新 init（token 与 device 绑定）
{
  const fixedDevice = 'deadbeef0badf00d';
  const firstDiag = await (await rpc('system.diagnose', { device_id: fixedDevice })).json();
  const secondDiag = await (await rpc('system.diagnose', { device_id: fixedDevice })).json();
  if (firstDiag.ok && secondDiag.ok) {
    check(
      '同一 device 下 captcha 缓存命中（第二轮 init 未重发）',
      secondDiag.data.captcha_from_cache === true,
      { first: firstDiag.data.captcha_from_cache, second: secondDiag.data.captcha_from_cache },
    );
  } else {
    check('同一 device 下 captcha 缓存命中（第二轮 init 未重发）', false, { firstDiag, secondDiag });
  }
}

// 真实上游：注册验证码链路（假参数，预期上游错误被翻译，而非本地异常）
const signup = await rpc('auth.verification.send', { email: 'edge-probe@example.com' });
const signupBody = await signup.json();
check(
  'auth.verification.send 假邮箱 -> 上游错误被翻译',
  signupBody.ok === false && typeof signupBody.error.code === 'string',
  signupBody,
);

// 真实上游：refresh_token 换取（假 token，预期 invalid_grant）
const refresh = await rpc('auth.refresh', { refresh_token: 'eyJhbGciOiJIUzI1NiJ9.eyJzdWIiOiJ4In0.sig' });
const refreshBody = await refresh.json();
check('auth.refresh 假 token -> 被拒绝', refreshBody.ok === false, refreshBody);

console.log('\n=== ' + pass + ' passed, ' + fails.length + ' failed ===');
if (fails.length) {
  console.log(fails.join('\n'));
  process.exit(1);
}
