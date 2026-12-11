import type {
  BatchOperation,
  FileListResult,
  LoginResult,
  OfflineListResult,
  PikPakFile,
  QuotaResult,
  Session,
  UserProfile,
  VerificationSendResult,
  VipResult,
} from './types';

const SESSION_KEY = 'pikpak-edge.session.v1';

export class ApiError extends Error {
  code: string;
  status?: number;
  /** 服务端附加信息，例如风控要求的人工校验页地址 */
  detail?: unknown;
  /** 出问题的上游接口，例如 "POST https://user.mypikpak.com/v1/auth/signin" */
  endpoint?: string;

  constructor(code: string, message: string, status?: number, detail?: unknown, endpoint?: string) {
    super(message);
    this.name = 'ApiError';
    this.code = code;
    this.status = status;
    this.detail = detail;
    this.endpoint = endpoint;
  }
}

const AUTH_EXPIRED_EVENT = 'pikpak-edge:auth-expired';

/** 令牌彻底失效（刷新也被拒）时触发，UI 据此踢回登录页 */
export function onAuthExpired(listener: () => void): () => void {
  const handler = () => listener();
  window.addEventListener(AUTH_EXPIRED_EVENT, handler);
  return () => window.removeEventListener(AUTH_EXPIRED_EVENT, handler);
}

function notifyAuthExpired(): void {
  if (typeof window !== 'undefined') window.dispatchEvent(new Event(AUTH_EXPIRED_EVENT));
}

/* ------------------------------------------------------------------ */
/* 会话存储（localStorage，无服务端状态）                              */
/* ------------------------------------------------------------------ */

function readSession(): Session | null {
  try {
    const raw = localStorage.getItem(SESSION_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Session;
    if (!parsed || !parsed.access_token) return null;
    // 迁移：旧版本会话没有 device_id，令牌已无法刷新，直接丢弃而不是留着报错
    if (!parsed.device_id) {
      localStorage.removeItem(SESSION_KEY);
      return null;
    }
    return parsed;
  } catch {
    return null;
  }
}

let current: Session | null = readSession();
const listeners = new Set<(session: Session | null) => void>();

export function getSession(): Session | null {
  return current;
}

export function setSession(session: Session | null): void {
  current = session;
  try {
    if (session) localStorage.setItem(SESSION_KEY, JSON.stringify(session));
    else localStorage.removeItem(SESSION_KEY);
  } catch {
    /* 隐私模式下忽略 */
  }
  for (const listener of listeners) listener(session);
}

export function onSessionChange(listener: (session: Session | null) => void): () => void {
  listeners.add(listener);
  return () => listeners.delete(listener);
}

/* ------------------------------------------------------------------ */
/* RPC                                                                 */
/* ------------------------------------------------------------------ */

interface Envelope<T> {
  ok: boolean;
  data?: T;
  error?: {
    code: string;
    message: string;
    status?: number;
    detail?: unknown;
    upstream?: { endpoint?: string } | null;
  };
}

async function rpcRaw<T>(action: string, params: Record<string, unknown> = {}, token?: string): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['x-pikpak-token'] = token;
  const deviceId = getSession()?.device_id;
  if (deviceId) headers['x-device-id'] = deviceId;

  let response: Response;
  try {
    response = await fetch('/api/rpc', {
      method: 'POST',
      headers,
      body: JSON.stringify({ action, params }),
    });
  } catch (err) {
    throw new ApiError('E_NETWORK', '无法连接边缘接口：' + (err instanceof Error ? err.message : String(err)));
  }

  let payload: Envelope<T>;
  try {
    payload = (await response.json()) as Envelope<T>;
  } catch {
    throw new ApiError('E_NETWORK', '接口返回了非 JSON 响应（HTTP ' + response.status + '）');
  }

  if (!payload.ok) {
    throw new ApiError(
      payload.error?.code || 'E_UPSTREAM',
      payload.error?.message || '请求失败',
      payload.error?.status,
      payload.error?.detail,
      payload.error?.upstream?.endpoint || undefined,
    );
  }
  return payload.data as T;
}

let refreshing: Promise<string | null> | null = null;

async function refreshToken(): Promise<string | null> {
  const session = getSession();
  if (!session?.refresh_token) return null;
  if (!refreshing) {
    refreshing = rpcRaw<{ access_token: string; refresh_token?: string; expires_in?: number; device_id?: string }>(
      'auth.refresh',
      { refresh_token: session.refresh_token, device_id: session.device_id },
    )
      .then((data) => {
        const next: Session = {
          access_token: data.access_token,
          refresh_token: data.refresh_token || session.refresh_token,
          expires_at: Date.now() + Math.max(60, data.expires_in || 7200) * 1000,
          device_id: data.device_id || session.device_id,
          user: session.user,
        };
        setSession(next);
        return data.access_token;
      })
      .catch((err) => {
        // 刷新被上游拒绝属于正常生命周期事件，界面只提示「请重新登录」，细节留在控制台
        console.warn('[pikpak-edge] 刷新令牌被拒，已清除本地会话：', err);
        setSession(null);
        notifyAuthExpired();
        return null;
      })
      .finally(() => {
        refreshing = null;
      });
  }
  return refreshing;
}

/** 调用边缘接口；过期自动刷新一次，失败则抛出 ApiError */
export async function rpc<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const session = getSession();
  let token = session?.access_token;

  // 登录 / 注册 / 刷新 / 取资料这些 auth 动作自己就是拿令牌的，
  // 绝不能被「旧会话要不要续期」干扰，否则用户会看到一个与登录无关的刷新错误。
  const isAuthAction = action.startsWith('auth.');

  if (!isAuthAction && session && session.expires_at && session.expires_at - Date.now() < 60_000) {
    token = (await refreshToken()) || undefined;
  }

  try {
    return await rpcRaw<T>(action, params, token);
  } catch (err) {
    if (!isAuthAction && err instanceof ApiError && err.code === 'E_TOKEN_INVALID' && getSession()?.refresh_token) {
      const fresh = await refreshToken();
      if (fresh) return rpcRaw<T>(action, params, fresh);
    }
    throw err;
  }
}

/* ------------------------------------------------------------------ */
/* 业务接口                                                            */
/* ------------------------------------------------------------------ */

export interface FileListQuery {
  parent_id?: string;
  page_token?: string;
  page_size?: number;
  order?: string;
  trashed?: boolean;
}

export const api = {
  /* 账号 */
  login: (username: string, password: string, captchaToken?: string) =>
    rpc<LoginResult>('auth.login', { username, password, captcha_token: captchaToken || undefined }),

  me: () => rpc<UserProfile>('auth.me'),

  sendVerification: (email: string) => rpc<VerificationSendResult>('auth.verification.send', { email }),

  verifyCode: (verificationId: string, verificationCode: string) =>
    rpc<{ verification_token: string }>('auth.verification.verify', {
      verification_id: verificationId,
      verification_code: verificationCode,
    }),

  signup: (email: string, password: string, verificationToken: string) =>
    rpc<{ access_token: string; refresh_token: string; expires_in: number }>('auth.signup', {
      email,
      password,
      verification_token: verificationToken,
    }),

  /* 文件 */
  listFiles: (query: FileListQuery = {}) => rpc<FileListResult>('file.list', query as Record<string, unknown>),

  fileDetail: (id: string) => rpc<PikPakFile>('file.detail', { id }),

  createFolder: (name: string, parentId = '') => rpc<{ id: string; name: string }>('file.folder.create', { name, parent_id: parentId }),

  rename: (id: string, name: string) => rpc<{ id: string; name: string }>('file.rename', { id, name }),

  batch: (payload: BatchOperation) => rpc<{ task_id: string }>('file.batch', payload as unknown as Record<string, unknown>),

  emptyTrash: () => rpc<{ emptied: boolean }>('file.emptyTrash'),

  importByHash: (payload: { name: string; size: string | number; hash: string; parent_id?: string }) =>
    rpc<{ imported: boolean }>('file.importByHash', payload),

  /* 离线下载 */
  offlineAdd: (url: string, parentId = '') => rpc<{ task_id: string }>('offline.add', { url, parent_id: parentId }),

  offlineList: (pageToken = '') => rpc<OfflineListResult>('offline.list', { page_token: pageToken }),

  offlineDelete: (taskIds: string[]) => rpc<{ deleted: string[] }>('offline.delete', { task_ids: taskIds }),

  /* 账号数据 */
  quota: () => rpc<QuotaResult>('about.quota'),

  vip: () => rpc<VipResult>('vip.info'),

  vipProducts: () => rpc<Record<string, unknown>>('vip.products'),

  activate: (code: string) => rpc<{ activated: boolean }>('vip.activate', { activation_code: code }),

  invite: () => rpc<Record<string, unknown>>('invite.info'),

  /** 环境诊断：不碰账号数据，看上游怎么判定当前出口 */
  diagnose: () => rpc<import('./types').DiagnoseResult>('system.diagnose', {}),

  /** 人工过验后回传 captcha_token，写进边缘侧缓存供所有请求复用 */
  submitCaptcha: (captchaToken: string) => rpc<{ stored: boolean }>('auth.captcha.submit', { captcha_token: captchaToken }),
};

/** 直链走边缘代理（可选），避免跨域与防盗链 */
export function streamUrl(link: string, name?: string): string {
  const params = new URLSearchParams({ url: link });
  if (name) params.set('name', name);
  return '/api/stream?' + params.toString();
}

export async function health(): Promise<{ service: string; version: string; proxy_download: boolean }> {
  const response = await fetch('/api/health');
  const payload = (await response.json()) as Envelope<{ service: string; version: string; proxy_download: boolean }>;
  if (!payload.ok || !payload.data) throw new ApiError('E_HEALTH', '健康检查失败');
  return payload.data;
}
