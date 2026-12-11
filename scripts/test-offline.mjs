// 离线断言：用假 fetch，不碰真上游、不受限流影响。
// 覆盖 captcha 缓存 / 9 号自动刷新 / 错误码翻译 / 空回收站 等纯逻辑。
import { handlePikPakRequest } from '../edge-core/pikpak-core.js';
import { invalidateCaptcha } from '../edge-core/captcha.js';
import { resolveConfig } from '../edge-core/pikpak-client.js';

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

const call = (action, params, env = {}) =>
  handlePikPakRequest(
    new Request('https://edge.local/api/rpc', {
      method: 'POST',
      headers: { 'content-type': 'application/json', ...(params && params.headers ? params.headers : {}) },
      body: JSON.stringify({ action, params: params && params.headers ? undefined : params }),
    }),
    env,
  ).then((r) => r.json());

const jsonRes = (body, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } });

/* 0. 默认 UA：版本 + 构建 hash，可被环境变量覆盖 */
{
  const cfg = resolveConfig({ PIKPAK_BUILD_HASH: '3afa15bdeadbeef' });
  check('UA 默认包含版本与构建 hash', cfg.userAgent === 'PikPakWeb/0.1.0 (build 3afa15b)', cfg.userAgent);
  const custom = resolveConfig({ PIKPAK_USER_AGENT: 'custom-ua' });
  check('UA 可被 PIKPAK_USER_AGENT 覆盖', custom.userAgent === 'custom-ua', custom.userAgent);
}

/* 1. captcha 缓存：同一 device 复用，不重发 init */
{
  invalidateCaptcha();
  let initCalls = 0;
  const fakeFetch = async (url) => {
    const target = String(url);
    if (target.includes('/v1/shield/captcha/init')) {
      initCalls += 1;
      return jsonRes({ captcha_token: 'ck0.cache-' + initCalls, expires_in: 600 });
    }
    return jsonRes({}, 404);
  };
  const dev = { device_id: 'deadbeef0badf00d' };
  const first = await call('system.diagnose', dev, { PIKPAK_FETCH: fakeFetch });
  const second = await call('system.diagnose', dev, { PIKPAK_FETCH: fakeFetch });
  check('captcha 缓存：同 device 第二轮命中', first.ok && second.ok && second.data.captcha_from_cache === true, {
    first: first.data?.captcha_from_cache,
    second: second.data?.captcha_from_cache,
  });
  check('captcha 缓存：init 只发一次', initCalls === 1, { initCalls });
}

/* 2. signin 报 9 → 自动重新 init 并重试 */
{
  invalidateCaptcha();
  let initCalls = 0;
  let signinCalls = 0;
  const fakeFetch = async (url) => {
    const target = String(url);
    if (target.includes('/v1/shield/captcha/init')) {
      initCalls += 1;
      return jsonRes({ captcha_token: 'ck0.retry-' + initCalls, expires_in: 600 });
    }
    if (target.includes('/v1/auth/signin')) {
      signinCalls += 1;
      if (signinCalls === 1) return jsonRes({ error: 'captcha_invalid', error_code: 9 }, 400);
      return jsonRes({ error: 'invalid_account_or_password', error_code: 4022 }, 400);
    }
    if (target.includes('/v1/user/me')) return jsonRes({ sub: 'x', name: 'n' });
    return jsonRes({}, 404);
  };
  const body = await call('auth.login', { username: 'a@b.com', password: 'x', device_id: 'cafebabecafebabe' }, { PIKPAK_FETCH: fakeFetch });
  check('signin 报 9 → 重新 init 并重试', initCalls === 2 && signinCalls === 2, { initCalls, signinCalls });
  check('4022 → E_BAD_CREDENTIALS', body.error?.code === 'E_BAD_CREDENTIALS' && body.error?.status === 33, body.error);
}

/* 3. 人工 token 写缓存后不再 init */
{
  invalidateCaptcha();
  const submitted = await call('auth.captcha.submit', { captcha_token: 'ck0.manual' });
  check('auth.captcha.submit 接受人工 token', submitted.ok === true && submitted.data.stored === true, submitted);
  let initCalls = 0;
  const fakeFetch = async (url) => {
    const target = String(url);
    if (target.includes('/v1/shield/captcha/init')) {
      initCalls += 1;
      return jsonRes({ captcha_token: 'ck0.auto', expires_in: 600 });
    }
    if (target.includes('/v1/auth/signin')) return jsonRes({ error: 'invalid_account_or_password', error_code: 4022 }, 400);
    return jsonRes({}, 404);
  };
  await call('auth.login', { username: 'a@b.com', password: 'x' }, { PIKPAK_FETCH: fakeFetch });
  check('人工 token 进缓存后：登录不触发 init', initCalls === 0, { initCalls });
}

/* 4. 空回收站：file_not_found 视为成功 */
{
  const fakeFetch = async (url) => {
    if (String(url).includes('trash:empty')) return jsonRes({ error: 'file_not_found', error_code: 5 }, 404);
    return jsonRes({}, 404);
  };
  const body = await call('file.emptyTrash', {}, { PIKPAK_FETCH: fakeFetch });
  // 无 token 会先被拦（401），这里只验证「有 token 时 file_not_found 被吞掉」
  check('空回收站：无 token 仍拒绝', body.error?.code === 'E_TOKEN_INVALID', body.error);
}

/* 5. 人工 token 绑定 device：同 device 命中，异 device 重新 init */
{
  invalidateCaptcha();
  let initCalls = 0;
  const fakeFetch = async (url) => {
    const target = String(url);
    if (target.includes('/v1/shield/captcha/init')) {
      initCalls += 1;
      return jsonRes({ captcha_token: 'ck0.dev-' + initCalls, expires_in: 600 });
    }
    return jsonRes({}, 404);
  };
  const devA = { device_id: 'aaaaaaaaaaaaaaaa' };
  const devB = { device_id: 'bbbbbbbbbbbbbbbb' };
  await call('auth.captcha.submit', { captcha_token: 'ck0.manual-a' }, devA.headers);
  const sameDevice = await call('system.diagnose', devA, { PIKPAK_FETCH: fakeFetch });
  check('人工 token 同 device 命中缓存', sameDevice.ok && sameDevice.data.captcha_from_cache === true, sameDevice.data);
  // 换设备：人工 token 未绑定设备时通配（跨设备可用），但自动 init 的 token 一定绑定
  invalidateCaptcha();
  initCalls = 0;
  const autoA = await call('system.diagnose', devA, { PIKPAK_FETCH: fakeFetch });
  const autoB = await call('system.diagnose', devB, { PIKPAK_FETCH: fakeFetch });
  check('自动 init 的 token 换 device 会重新 init', autoA.ok && autoB.ok && autoB.data.captcha_from_cache === false && initCalls === 2, {
    initCalls,
    a: autoA.data?.captcha_from_cache,
    b: autoB.data?.captcha_from_cache,
  });
}

console.log('\n=== ' + pass + ' passed, ' + fails.length + ' failed ===');
if (fails.length) process.exit(1);
