/**
 * PikPak Edge Core — 动作层与路由
 *
 * 对外只暴露两个端点，平台无关：
 *   POST /api/rpc      { action, params }
 *   GET  /api/stream    ?url=            （可选：下载 / 播放代理，支持 Range）
 *   GET  /api/health
 *
 * 访问令牌由前端通过 x-pikpak-token 请求头传入（无状态，不落库），
 * 因此无需 KV / 数据库即可在任意边缘平台部署；需要多用户会话时可在适配层加 KV。
 *
 * 端点移植自 PikPakWeb 的 PHP 端点，逐条对应关系见 docs/PORTING.md。
 */
import {
  PikPakError,
  STATUS,
  newDeviceId,
  pikpakCall,
  resolveConfig,
  isProxyableUrl,
  jsonResponse,
  ok,
  fail,
} from './pikpak-client.js';

const FILE_FILTERS = {
  complete: { phase: { eq: 'PHASE_TYPE_COMPLETE' }, trashed: { eq: false } },
  trashed: { phase: { eq: 'PHASE_TYPE_COMPLETE' }, trashed: { eq: true } },
};

function requireParam(params, key) {
  const value = params[key];
  if (value === undefined || value === null || value === '') {
    throw new PikPakError('E_PARAM_MISSING', { status: STATUS.PARAM_MISSING, httpStatus: 400, detail: key });
  }
  return value;
}

function requireToken(ctx) {
  if (!ctx.token) {
    throw new PikPakError('E_TOKEN_INVALID', { status: STATUS.TOKEN_INVALID, httpStatus: 401 });
  }
  return ctx.token;
}

/**
 * drive 调用统一通道：自动带缓存的 X-Captcha-Token（alist 同款）。
 * 上游回 error_code 9（验证码过期）时丢弃缓存并重试一次。
 */
async function drive(cfg, options) {
  const opts = Object.assign({ host: 'drive', deviceId: cfg.deviceId }, options);
  if (cachedCaptchaUsable()) opts.captchaToken = captchaCache.token;
  try {
    return await pikpakCall(cfg, opts);
  } catch (err) {
    if (err instanceof PikPakError && err.upstream?.error_code === 9) {
      invalidateCaptcha();
      const captcha = await obtainCaptchaToken(cfg, 'POST:' + (opts.path || ''), {}, cfg.deviceId);
      return pikpakCall(cfg, Object.assign({}, opts, { captchaToken: captcha.token }));
    }
    throw err;
  }
}

/**
 * user 调用统一通道（signin / signup / verification / token 刷新）。
 * 与 drive() 同样的 9 号错误处理：验证码过期 → 丢缓存 → 重新 init → 重试一次。
 * 区别：重试的 init 需要 action / meta 上下文，由调用方通过 opts.captchaAction / opts.captchaMeta 提供；
 * 没提供的（如 auth.token 刷新）不自动重试——刷新不校验 captcha。
 */
async function user(cfg, options) {
  const opts = Object.assign({}, options);
  if (!opts.captchaToken && cachedCaptchaUsable()) opts.captchaToken = captchaCache.token;
  const call = (extra) =>
    pikpakCall(
      cfg,
      Object.assign({ host: 'user', deviceId: cfg.deviceId }, opts, extra, {
        query: Object.assign({ client_id: cfg.clientId }, (opts.query || {}), ((extra || {}).query || {})),
      }),
    );
  try {
    return await call();
  } catch (err) {
    if (
      err instanceof PikPakError &&
      err.upstream?.error_code === 9 &&
      opts.captchaAction &&
      !opts.captchaRetried
    ) {
      invalidateCaptcha();
      const captcha = await obtainCaptchaToken(cfg, opts.captchaAction, opts.captchaMeta || {}, cfg.deviceId);
      return call({ captchaToken: captcha.token, captchaRetried: true });
    }
    throw err;
  }
}

/**
 * 取验证码 token（PikPak 的 shield/captcha/init）。
 * 参数形态对齐 alist 的 pikpak driver：真实 device_id、redirect_uri、上一枚 captcha_token。
 * 返回 url 时表示上游要求人工过验证（风控），调用方应把它透出给前端。
 */
/** 按上游要求把邮箱映射成 captcha 的 meta（signin 要 username，注册/验证码要 email） */
function buildCaptchaMeta(mode, kind, email) {
  if (kind === 'signin') {
    if (mode === 'email') return { email };
    if (mode === 'both') return { username: email, email };
    return { username: email };
  }
  return { email };
}

/** 人工过校验后能拿回 captcha_token 的回跳地址 */
function resolveRedirectUri(cfg) {
  if (cfg.captchaRedirectUri) return cfg.captchaRedirectUri;
  if (cfg.origin) return cfg.origin.replace(/\/$/, '') + '/captcha-callback';
  return 'xlaccsdk01://xbase.cloud/callback?state=harbor';
}

/**
 * captcha_token 缓存（模块级）—— 对齐 alist 的 RefreshCTokenCk 机制：
 *
 * PikPak 的 captcha_token 是长寿命凭证（expires_in 600s，人工过验后的更久），
 * 而 init 接口本身限流很紧（error_code 10 = 409 aborted，就是之前那个报错）。
 * alist 的做法：拿到一枚就一直复用，所有请求都带 X-Captcha-Token，
 * 只在收到 error_code 9（验证码过期/无效）时才重新 init。
 *
 * 这里同理：init 只发生在「缓存为空 / 已过期 / 上游报 9」时。
 */
const captchaCache = { token: '', expiresAt: 0 };

/** 人工过验后回传的 token 按多久计（上游未明确给出；30 分钟，过期后走 9 号重建） */
const MANUAL_TOKEN_TTL_MS = 30 * 60 * 1000;

/** 把人工过验得到的 token 写进缓存（/captcha-callback 与登录弹窗回传都会调用） */
export function storeManualCaptchaToken(token) {
  if (!token) return;
  captchaCache.token = String(token);
  captchaCache.expiresAt = Date.now() + MANUAL_TOKEN_TTL_MS;
}

/** 缓存里的 token 是否可用（留 30 秒余量） */
function cachedCaptchaUsable() {
  if (!captchaCache.token) return false;
  if (captchaCache.expiresAt && Date.now() > captchaCache.expiresAt - 30_000) return false;
  return true;
}

/** 上游报 9 时丢弃缓存，下次调用会重新 init */
function invalidateCaptcha() {
  captchaCache.token = '';
  captchaCache.expiresAt = 0;
}

async function obtainCaptchaToken(cfg, action, meta, deviceId) {
  if (cachedCaptchaUsable()) {
    return { token: captchaCache.token, url: '', cached: true };
  }

  const strict = cfg.authMode === 'strict';
  const redirectUri = resolveRedirectUri(cfg);
  const body = strict
    ? {
        captcha_token: captchaCache.token,
        client_id: cfg.clientId,
        device_id: deviceId || cfg.deviceId || '0',
        action,
        meta,
        redirect_uri: redirectUri,
      }
    : // legacy：与 PikPakWeb 的 GetVerifiedCode.php / Login.php 一致，
      // 唯一新增的是 redirect_uri —— 没有它，一旦上游要求人工校验就再也拿不回 captcha_token
      { device_id: '0', client_id: cfg.clientId, action, meta, redirect_uri: redirectUri };
  const data = await user(cfg, { path: '/v1/shield/captcha/init', method: 'POST', body });
  if (!data.captcha_token) {
    throw new PikPakError('E_CAPTCHA', { status: STATUS.CAPTCHA_FAILED, httpStatus: 400, detail: data.url || null });
  }
  captchaCache.token = data.captcha_token;
  captchaCache.expiresAt = data.expires_in ? Date.now() + data.expires_in * 1000 : 0;
  return { token: data.captcha_token, url: data.url || '', cached: false };
}

/* ------------------------------------------------------------------ */
/* 动作表                                                              */
/* ------------------------------------------------------------------ */

export const ACTIONS = {
  /* ---------- 账号 ---------- */

  /**
   * 登录：captcha init -> /v1/auth/signin -> /v1/user/me
   * 与 alist 的 pikpak driver 对齐的三处关键细节：
   *   1. 整个会话绑定一个稳定的 device_id（登录、刷新、后续调用都用它）
   *   2. signin 的 body 里同时给 client_id 和 client_secret（否则签发的令牌刷新时会被拒：AccessProhibited）
   *   3. captcha_token 既进 body 也进 X-Captcha-Token 头
   */
  'auth.login': async (cfg, params, ctx) => {
    const username = requireParam(params, 'username');
    const password = requireParam(params, 'password');
    const strict = cfg.authMode === 'strict';
    const deviceId = strict ? (ctx && ctx.deviceId) || params.device_id || newDeviceId() : '';
    const localCfg = Object.assign({}, cfg, { deviceId });
    // 上游风控要求人工过校验时，允许前端把拿到的 captcha_token 回填，跳过 init。
    // 人工过验的 token 含金量更高（review 通过），写进缓存让后续所有请求复用。
    const captcha = params.captcha_token
      ? (() => {
          storeManualCaptchaToken(String(params.captcha_token));
          return { token: String(params.captcha_token), url: '' };
        })()
      : await obtainCaptchaToken(
          localCfg,
          'POST:/v1/auth/signin',
          buildCaptchaMeta(cfg.captchaMeta, 'signin', username),
          deviceId,
        );

    let token;
    try {
      // legacy 模式：请求体与 PikPakWeb 的 Login.php 完全一致（captcha_token 只走请求头）
      token = await user(
        localCfg,
        strict
          ? {
              path: '/v1/auth/signin',
              method: 'POST',
              captchaToken: captcha.token,
              captchaAction: 'POST:/v1/auth/signin',
              captchaMeta: buildCaptchaMeta(cfg.captchaMeta, 'signin', username),
              body: {
                captcha_token: captcha.token,
                client_id: cfg.clientId,
                client_secret: cfg.clientSecret,
                username,
                password,
              },
            }
          : {
              path: '/v1/auth/signin',
              method: 'POST',
              captchaToken: captcha.token,
              captchaAction: 'POST:/v1/auth/signin',
              captchaMeta: buildCaptchaMeta(cfg.captchaMeta, 'signin', username),
              body: { client_id: cfg.clientId, username, password },
            },
      );
    } catch (err) {
      if (err instanceof PikPakError && err.code === 'E_CAPTCHA' && captcha.url) {
        throw new PikPakError('E_CAPTCHA_REQUIRED', {
          status: STATUS.CAPTCHA_FAILED,
          httpStatus: 400,
          // 把回跳地址一起给出：用户能直接看到「过完校验会回到哪里」，排障不用猜
          detail: { captcha_url: captcha.url, redirect_uri: resolveRedirectUri(cfg) },
          upstream: err.upstream,
        });
      }
      throw err;
    }

    if (!token.access_token) {
      throw new PikPakError('E_LOGIN_FAILED', { status: STATUS.LOGIN_FAILED, httpStatus: 401 });
    }
    const profile = await fetchProfile(localCfg, token.access_token);
    return {
      access_token: token.access_token,
      refresh_token: token.refresh_token,
      expires_in: token.expires_in,
      sub: token.sub,
      device_id: deviceId,
      auth_mode: cfg.authMode,
      captcha_url: captcha.url || '',
      user: profile,
    };
  },

  /**
   * 用 refresh_token 换新 access_token（客户端凭据只在边缘侧出现）。
   * 必须带登录时那一个 x-device-id + ?client_id=，否则上游回 invalid_grant: AccessProhibited。
   */
  'auth.refresh': async (cfg, params, ctx) => {
    const refreshToken = requireParam(params, 'refresh_token');
    const deviceId = (ctx && ctx.deviceId) || params.device_id || '';
    const localCfg = Object.assign({}, cfg, { deviceId: deviceId || cfg.deviceId });
    const data = await user(localCfg, {
      path: '/v1/auth/token',
      method: 'POST',
      token: undefined,
      body: {
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        grant_type: 'refresh_token',
        refresh_token: refreshToken,
      },
    });
    if (!data.access_token) {
      throw new PikPakError('E_REFRESH_REJECTED', { status: STATUS.TOKEN_INVALID, httpStatus: 401 });
    }
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token || refreshToken,
      expires_in: data.expires_in,
      device_id: deviceId,
    };
  },

  /** 注册第一步：发送邮箱验证码 */
  'auth.verification.send': async (cfg, params) => {
    const email = requireParam(params, 'email');
    const captcha = await obtainCaptchaToken(
      cfg,
      'POST:/v1/auth/verification',
      buildCaptchaMeta(cfg.captchaMeta, 'verify', email),
      cfg.deviceId,
    );
    const data = await user(cfg, {
      path: '/v1/auth/verification',
      method: 'POST',
      captchaToken: captcha.token,
      body: {
        captcha_token: captcha.token,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        email,
        target: 'ANY',
      },
    });
    return { verification_id: data.verification_id, expires_in: data.expires_in };
  },

  /** 注册第二步：校验验证码 -> verification_token */
  'auth.verification.verify': async (cfg, params) => {
    const verificationId = requireParam(params, 'verification_id');
    const verificationCode = requireParam(params, 'verification_code');
    const data = await user(cfg, {
      path: '/v1/auth/verification/verify',
      method: 'POST',
      body: { client_id: cfg.clientId, verification_id: verificationId, verification_code: verificationCode },
    });
    if (!data.verification_token) {
      throw new PikPakError('E_VERIFY_FAILED', { status: STATUS.VERIFY_FAILED, httpStatus: 400 });
    }
    return { verification_token: data.verification_token };
  },

  /** 注册第三步：captcha init -> /v1/auth/signup */
  'auth.signup': async (cfg, params) => {
    const email = requireParam(params, 'email');
    const password = requireParam(params, 'password');
    const verificationToken = requireParam(params, 'verification_token');
    const captcha = await obtainCaptchaToken(
      cfg,
      'POST:/v1/auth/signup',
      buildCaptchaMeta(cfg.captchaMeta, 'signup', email),
      cfg.deviceId,
    );
    const data = await user(cfg, {
      path: '/v1/auth/signup',
      method: 'POST',
      captchaToken: captcha.token,
      body: {
        captcha_token: captcha.token,
        client_id: cfg.clientId,
        client_secret: cfg.clientSecret,
        verification_token: verificationToken,
        email,
        password,
      },
    });
    return {
      access_token: data.access_token,
      refresh_token: data.refresh_token,
      expires_in: data.expires_in,
      sub: data.sub,
      device_id: cfg.deviceId,
    };
  },

  /** 当前账号资料 */
  'auth.me': async (cfg, params, ctx) => fetchProfile(cfg, requireToken(ctx)),

  /**
   * 人工过验后回传 captcha_token：写进缓存，后续所有请求复用（不再 init）。
   * /captcha-callback 页在拿到 token 后调用；不需要登录态。
   */
  'auth.captcha.submit': async (cfg, params) => {
    const token = requireParam(params, 'captcha_token');
    storeManualCaptchaToken(token);
    return { stored: true, expires_in: Math.round(MANUAL_TOKEN_TTL_MS / 1000) };
  },

  /**
   * 诊断：不打账号接口，只做一次 captcha init，把上游判定出的信息摊开。
   * 用来区分「请求写错了」还是「出口 IP 被上游按地区/风控拒了」。
   */
  'system.diagnose': async (cfg, params, ctx) => {
    const email = params.email || 'diagnose@example.com';
    const captcha = await obtainCaptchaToken(
      Object.assign({}, cfg, { deviceId: ctx.deviceId || cfg.deviceId || '0' }),
      'POST:/v1/auth/signin',
      buildCaptchaMeta(cfg.captchaMeta, 'signin', email),
      ctx.deviceId || cfg.deviceId || '0',
    );
    let country = null;
    let event = null;
    try {
      const parsed = new URL(captcha.url);
      country = parsed.searchParams.get('countryCode');
      event = parsed.searchParams.get('event');
    } catch (e) {
      /* 没有 url 属于正常情况（未触发风控） */
    }
    return {
      client_id: cfg.clientId,
      auth_mode: cfg.authMode,
      captcha_meta: cfg.captchaMeta,
      captcha_redirect_uri: resolveRedirectUri(cfg),
      captcha_token: Boolean(captcha.token),
      captcha_from_cache: Boolean(captcha.cached),
      captcha_cache_expires_in: captchaCache.expiresAt ? Math.max(0, Math.round((captchaCache.expiresAt - Date.now()) / 1000)) : 0,
      human_captcha_required: Boolean(captcha.url),
      country_code: country,
      captcha_event: event,
      edge_ip: null,
      note:
        'country_code 是上游按出口 IP 判定的地区。PikPak 对部分地区（如 CN）不提供服务，登录会被拒（invalid_grant / AccessProhibited）。' +
        '这不是请求体的问题：请让请求从境外出口发出（部署到边缘节点，或本地用 PIKPAK_PROXY 走代理）。',
    };
  },

  /* ---------- 文件 ---------- */

  /** 文件列表（对应 List.php / List_RecycleBin.php） */
  'file.list': async (cfg, params, ctx) => {
    const trashed = Boolean(params.trashed);
    const filters = params.filters || (trashed ? FILE_FILTERS.trashed : FILE_FILTERS.complete);
    const data = await drive(cfg, {
      path: '/drive/v1/files',
      token: requireToken(ctx),
      query: {
        filters: typeof filters === 'string' ? filters : JSON.stringify(filters),
        parent_id: params.parent_id === undefined ? '' : params.parent_id,
        page_token: params.page_token || '',
        page_size: params.page_size || 100,
        with_audit: params.with_audit ? 'true' : undefined,
        // 实测：上游 order 只接受整型枚举，传 file_name 之类的字符串会被 400 拒绝
        // （parsing field "order": ... is not a valid value），因此默认不传，排序交给前端。
        order: params.order !== undefined && /^\d+$/.test(String(params.order)) ? String(params.order) : undefined,
      },
    });
    if (!data.files && data.kind !== 'drive#fileList') {
      throw new PikPakError('E_LIST_FAILED', { status: STATUS.LIST_FAILED, httpStatus: 502 });
    }
    return { kind: data.kind, files: data.files || [], next_page_token: data.next_page_token || '', is_recycle_bin: Boolean(trashed) };
  },

  /** 文件详情（含直链，对应 DownLoad.php） */
  'file.detail': async (cfg, params, ctx) => {
    const id = requireParam(params, 'id');
    const data = await drive(cfg, { path: '/drive/v1/files/' + encodeURIComponent(id), token: requireToken(ctx) });
    return {
      id: data.id,
      name: data.name,
      size: data.size,
      hash: data.hash,
      kind: data.kind,
      mime_type: data.mime_type,
      phase: data.phase,
      web_content_link: data.web_content_link || '',
      medias: data.medias || [],
      links: data.links || null,
      thumbnail: data.thumbnail || null,
      created_time: data.created_time,
      modified_time: data.modified_time,
      parent_id: data.parent_id,
    };
  },

  /** 新建文件夹（对应 CreateFolder.php） */
  'file.folder.create': async (cfg, params, ctx) => {
    const name = requireParam(params, 'name');
    const data = await drive(cfg, {
      path: '/drive/v1/files',
      method: 'POST',
      token: requireToken(ctx),
      body: { kind: 'drive#folder', parent_id: params.parent_id || '', name },
    });
    if (!data.file || !data.file.id) {
      throw new PikPakError('E_CREATE_FOLDER_FAILED', { status: STATUS.CREATE_FOLDER_FAILED, httpStatus: 502 });
    }
    return { id: data.file.id, name: data.file.name };
  },

  /** 重命名（对应 Rename.php） */
  'file.rename': async (cfg, params, ctx) => {
    const id = requireParam(params, 'id');
    const name = requireParam(params, 'name');
    const data = await drive(cfg, {
      path: '/drive/v1/files/' + encodeURIComponent(id),
      method: 'PATCH',
      token: requireToken(ctx),
      body: { name },
    });
    if (data.name !== name) {
      throw new PikPakError('E_RENAME_FAILED', { status: STATUS.RENAME_FAILED, httpStatus: 502 });
    }
    return { id, name };
  },

  /** 批量操作（对应 FileOperations.php）：trash / untrash / copy / move / delete */
  'file.batch': async (cfg, params, ctx) => {
    const operation = requireParam(params, 'operation');
    const ids = requireParam(params, 'ids');
    const map = {
      trash: 'files:batchTrash',
      untrash: 'files:batchUntrash',
      copy: 'files:batchCopy',
      move: 'files:batchMove',
      delete: 'files:batchDelete',
    };
    const endpoint = map[operation];
    if (!endpoint) {
      throw new PikPakError('E_UNKNOWN_ACTION', { httpStatus: 400, detail: operation });
    }
    const body = { ids: Array.isArray(ids) ? ids : [ids] };
    // 实测：字段是 to，且必须是对象 { parent_id }（字符串会 proto syntax error，
    // 写成 to_parent_id 会 400 invalid BatchCopyFilesRequest.To: value is required）
    if (operation === 'copy' || operation === 'move') {
      const target = params.to_parent_id || params.to || '';
      body.to = { parent_id: typeof target === 'string' ? target : (target && target.parent_id) || '' };
    }
    const data = await drive(cfg, {
      path: '/drive/v1/' + endpoint,
      method: 'POST',
      token: requireToken(ctx),
      body,
    });
    if (!data.task_id) {
      throw new PikPakError('E_OPERATION_FAILED', { status: STATUS.OPERATION_FAILED, httpStatus: 502 });
    }
    return { task_id: data.task_id };
  },

  /**
   * 清空回收站：实测唯一端点是 DELETE /drive/v1/files/trash:empty
   * （POST 会 501）。回收站本来就是空的时候，上游会回 file_not_found(5)，
   * 这种情况按成功处理，否则用户清空第二次会被报错劝住。
   */
  'file.emptyTrash': async (cfg, params, ctx) => {
    const token = requireToken(ctx);
    try {
      await drive(cfg, { path: '/drive/v1/files/trash:empty', method: 'DELETE', token });
    } catch (err) {
      const notFound = err instanceof PikPakError && (err.upstream?.error === 'file_not_found' || err.upstream?.error_code === 5);
      if (!notFound) throw err;
    }
    return { emptied: true };
  },

  /** 按 hash 秒传导入（对应 AddFileSignature.php） */
  'file.importByHash': async (cfg, params, ctx) => {
    const name = requireParam(params, 'name');
    const size = requireParam(params, 'size');
    const hash = requireParam(params, 'hash');
    const data = await drive(cfg, {
      path: '/drive/v1/files',
      method: 'POST',
      token: requireToken(ctx),
      body: {
        kind: 'drive#file',
        parent_id: params.parent_id || '',
        name,
        size: String(size),
        hash,
        upload_type: 'UPLOAD_TYPE_RESUMABLE',
        objProvider: { provider: 'UPLOAD_TYPE_UNKNOWN' },
      },
    });
    if (data.upload_type !== 'UPLOAD_TYPE_UNKNOWN') {
      const message = data.upload_type === 'UPLOAD_TYPE_RESUMABLE'
        ? '服务器没有找到该文件（hash 不匹配，无法秒传）'
        : (data.error_description || ERROR_FALLBACK);
      throw new PikPakError('E_FILE_NOT_FOUND', { status: STATUS.OFFLINE_FAILED, httpStatus: 404, message });
    }
    return { imported: true, file: data.file || null };
  },

  /* ---------- 离线下载 ---------- */

  /** 添加离线任务（对应 AddOffline.php） */
  'offline.add': async (cfg, params, ctx) => {
    const url = requireParam(params, 'url');
    const data = await drive(cfg, {
      path: '/drive/v1/files',
      method: 'POST',
      token: requireToken(ctx),
      body: {
        kind: 'drive#file',
        parent_id: params.parent_id || '',
        upload_type: 'UPLOAD_TYPE_URL',
        url: { url },
        folder_type: params.folder_type || '',
      },
    });
    const task = data.task || {};
    if (!task.id) {
      throw new PikPakError('E_OFFLINE_FAILED', { status: STATUS.OFFLINE_FAILED, httpStatus: 502 });
    }
    return {
      task_id: task.id,
      name: task.name || data.file && data.file.name,
      file_id: data.file && data.file.id,
      phase: task.phase,
      progress: task.progress,
    };
  },

  /** 离线任务列表 */
  'offline.list': async (cfg, params, ctx) => {
    const filters = params.filters || {
      phase: { in: 'PHASE_TYPE_PENDING,PHASE_TYPE_RUNNING,PHASE_TYPE_ERROR,PHASE_TYPE_COMPLETE' },
    };
    const data = await drive(cfg, {
      path: '/drive/v1/tasks',
      token: requireToken(ctx),
      query: {
        type: params.type || 'offline',
        page_size: params.page_size || 100,
        page_token: params.page_token || '',
        filters: typeof filters === 'string' ? filters : JSON.stringify(filters),
        with: params.with,
      },
    });
    return { tasks: data.tasks || [], next_page_token: data.next_page_token || '' };
  },

  /** 删除离线任务（对应 DeleteOffline.php） */
  'offline.delete': async (cfg, params, ctx) => {
    const taskIds = requireParam(params, 'task_ids');
    const joined = Array.isArray(taskIds) ? taskIds.join(',') : String(taskIds);
    try {
      await drive(cfg, {
        path: '/drive/v1/tasks',
        method: 'DELETE',
        token: requireToken(ctx),
        query: { task_ids: joined },
      });
    } catch (err) {
      if (err instanceof PikPakError && err.code === 'E_TOKEN_INVALID') throw err;
      throw new PikPakError('E_OFFLINE_DELETE_FAILED', { status: STATUS.OFFLINE_DELETE_FAILED, httpStatus: 502 });
    }
    return { deleted: joined.split(',').filter(Boolean) };
  },

  /* ---------- 账号数据 ---------- */

  /** 容量（对应 GetUserQuota.php） */
  'about.quota': async (cfg, params, ctx) => {
    const data = await drive(cfg, { path: '/drive/v1/about', token: requireToken(ctx) });
    const quota = data.quota || {};
    if (quota.limit === undefined) {
      throw new PikPakError('E_DATA_READ_FAILED', { status: STATUS.DATA_READ_FAILED, httpStatus: 502 });
    }
    return { limit: quota.limit, usage: quota.usage, usage_in_trash: quota.usage_in_trash, free: Math.max(0, Number(quota.limit) - Number(quota.usage)) };
  },

  /** 会员信息（对应 VIPExpiredTime.php） */
  'vip.info': async (cfg, params, ctx) => {
    const data = await drive(cfg, { path: '/drive/v1/privilege/vip', token: requireToken(ctx) });
    const payload = data.data || {};
    return { status: payload.status || 'NON_VIP', expire: payload.expire || '', result: data.result || null };
  },

  /** 兑换会员码（对应 MemberCode.php） */
  'vip.activate': async (cfg, params, ctx) => {
    const code = requireParam(params, 'activation_code');
    const data = await drive(cfg, {
      path: '/vip/v1/order/activation-code',
      method: 'POST',
      token: requireToken(ctx),
      body: { activation_code: code },
    });
    if (data.result !== 'ACCEPTED') {
      throw new PikPakError('E_ACTIVATE_FAILED', { status: STATUS.ACTIVATE_FAILED, httpStatus: 502, upstream: data });
    }
    return { activated: true };
  },

  /** 邀请信息（对应 InviteInfo.php） */
  'invite.info': async (cfg, params, ctx) => {
    const data = await drive(cfg, { path: '/vip/v1/activity/inviteInfo', token: requireToken(ctx) });
    if (data.add_days === undefined) {
      throw new PikPakError('E_DATA_READ_FAILED', { status: STATUS.DATA_READ_FAILED, httpStatus: 502 });
    }
    return data;
  },
};

const ERROR_FALLBACK = '无法导入该文件';

/** 读取当前账号资料（失败不阻断登录流程） */
async function fetchProfile(cfg, token) {
  const data = await user(cfg, { path: '/v1/user/me', token });
  return {
    sub: data.sub,
    name: data.name || '',
    email: data.email || '',
    picture: data.picture || '',
    avatar: data.avatar || '',
    level: data.level || '',
  };
}

/* ------------------------------------------------------------------ */
/* 下载 / 播放代理                                                     */
/* ------------------------------------------------------------------ */

async function handleStream(request, cfg) {
  if (!cfg.proxyDownload) {
    throw new PikPakError('E_FORBIDDEN', { httpStatus: 403 });
  }
  const url = new URL(request.url);
  const target = url.searchParams.get('url');
  if (!target) throw new PikPakError('E_PARAM_MISSING', { status: STATUS.PARAM_MISSING, detail: 'url' });
  if (!isProxyableUrl(target)) throw new PikPakError('E_NOT_ALLOWED', { httpStatus: 403 });

  const headers = { 'user-agent': cfg.userAgent };
  const range = request.headers.get('range');
  if (range) headers.range = range;

  const init = { method: request.method === 'HEAD' ? 'HEAD' : 'GET', headers };
  const signal = typeof AbortSignal !== 'undefined' && AbortSignal.timeout ? AbortSignal.timeout(60000) : undefined;
  if (signal) init.signal = signal;

  const upstream = await cfg.fetchImpl(target, init);
  const outHeaders = new Headers();
  for (const key of ['content-type', 'content-length', 'content-range', 'accept-ranges', 'last-modified', 'etag']) {
    const value = upstream.headers.get(key);
    if (value) outHeaders.set(key, value);
  }
  outHeaders.set('access-control-allow-origin', '*');
  outHeaders.set('cache-control', 'public, max-age=3600');
  const fileName = url.searchParams.get('name');
  if (fileName) {
    outHeaders.set('content-disposition', 'attachment; filename*=UTF-8\'\'' + encodeURIComponent(fileName));
  }
  return new Response(upstream.body, { status: upstream.status, headers: outHeaders });
}

/* ------------------------------------------------------------------ */
/* 路由                                                                */
/* ------------------------------------------------------------------ */

const CORS_HEADERS = {
  'access-control-allow-origin': '*',
  'access-control-allow-methods': 'GET,POST,OPTIONS',
  'access-control-allow-headers': 'content-type,x-pikpak-token,x-device-id',
  'access-control-max-age': '86400',
};

/**
 * 边缘函数统一入口。上下文形状与 Cloudflare Pages Functions 的 EventContext 兼容
 * （EdgeOne Makers 的 EventContext 也是 request / env 两个字段），
 * 因此适配层只需一行转发。
 */
export async function handlePikPakRequest(request, env) {
  const cfg = resolveConfig(env);
  const url = new URL(request.url);

  if (request.method === 'OPTIONS') {
    return new Response(null, { status: 204, headers: CORS_HEADERS });
  }

  try {
    if (url.pathname === '/api/health') {
      return ok({
        service: 'pikpak-edge',
        version: '0.1.0',
        runtime: typeof navigator !== 'undefined' && navigator.userAgent ? navigator.userAgent : 'node',
        proxy_download: cfg.proxyDownload,
        upstream_proxy: Boolean(env && env.PIKPAK_FETCH),
        auth_mode: cfg.authMode,
        time: new Date().toISOString(),
      });
    }

    if (url.pathname === '/api/stream') {
      return await handleStream(request, cfg);
    }

    if (url.pathname === '/api/rpc') {
      if (request.method !== 'POST') {
        throw new PikPakError('E_BAD_REQUEST', { httpStatus: 405, detail: 'POST only' });
      }
      let payload;
      try {
        payload = await request.json();
      } catch (e) {
        throw new PikPakError('E_BAD_REQUEST', { httpStatus: 400 });
      }
      const action = payload && payload.action;
      const params = (payload && payload.params) || {};
      if (!action) throw new PikPakError('E_PARAM_MISSING', { status: STATUS.PARAM_MISSING, detail: 'action' });

      const handler = ACTIONS[action];
      if (!handler) throw new PikPakError('E_UNKNOWN_ACTION', { httpStatus: 404, detail: action });

      const ctx = {
        token: request.headers.get('x-pikpak-token') || params.access_token || '',
        deviceId: request.headers.get('x-device-id') || params.deviceId || params.device_id || '',
      };
      // device_id 与会话绑定：带上就把所有上游请求都挂在同一设备下
      cfg.deviceId = ctx.deviceId;
      cfg.origin = url.origin;
      const data = await handler(cfg, params, ctx);
      const res = ok({ action, ...(data && typeof data === 'object' && !Array.isArray(data) ? data : { result: data }) });
      for (const key of Object.keys(CORS_HEADERS)) res.headers.set(key, CORS_HEADERS[key]);
      return res;
    }

    throw new PikPakError('E_BAD_REQUEST', { httpStatus: 404, detail: url.pathname });
  } catch (err) {
    const res = fail(err);
    for (const key of Object.keys(CORS_HEADERS)) res.headers.set(key, CORS_HEADERS[key]);
    return res;
  }
}

export { PikPakError, STATUS };
