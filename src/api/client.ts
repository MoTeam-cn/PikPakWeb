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
const ACCOUNTS_KEY = 'pikpak-edge.accounts.v1';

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

export interface StoredAccount {
  id: string;
  session: Session;
}

interface SessionBook {
  activeId: string | null;
  accounts: StoredAccount[];
}

/** 账号标识优先用 PikPak 的用户 sub，其次邮箱/名称，最后退回设备 ID */
function accountIdOf(session: Session): string {
  return String(session.user?.sub || session.user?.email || session.user?.name || session.device_id || '').trim();
}

function readSessionBook(): SessionBook {
  const empty: SessionBook = { activeId: null, accounts: [] };
  try {
    const raw = localStorage.getItem(ACCOUNTS_KEY);
    if (raw) {
      const parsed = JSON.parse(raw) as Partial<SessionBook>;
      const accounts = (Array.isArray(parsed.accounts) ? parsed.accounts : []).filter(
        (entry): entry is StoredAccount => Boolean(entry && entry.id && entry.session?.access_token && entry.session?.device_id),
      );
      if (accounts.length) {
        const activeId = accounts.some((entry) => entry.id === parsed.activeId) ? String(parsed.activeId) : accounts[0].id;
        return { activeId, accounts };
      }
    }
    // 旧版本的单一账号存储迁移到多账号账本
    const legacy = localStorage.getItem(SESSION_KEY);
    if (legacy) {
      const parsed = JSON.parse(legacy) as Session;
      if (parsed?.access_token && parsed?.device_id) {
        const id = accountIdOf(parsed) || parsed.device_id;
        localStorage.removeItem(SESSION_KEY);
        return { activeId: id, accounts: [{ id, session: parsed }] };
      }
      localStorage.removeItem(SESSION_KEY);
    }
  } catch {
    /* 隐私模式 / 数据损坏：当作没有账号 */
  }
  return empty;
}

let book: SessionBook = readSessionBook();
const sessionListeners = new Set<(session: Session | null) => void>();
const accountsListeners = new Set<() => void>();

function persistBook(): void {
  try {
    localStorage.setItem(ACCOUNTS_KEY, JSON.stringify(book));
  } catch {
    /* 隐私模式下忽略 */
  }
}

function emitSession(): void {
  const session = getSession();
  for (const listener of sessionListeners) listener(session);
  for (const listener of accountsListeners) listener();
}

export function getSession(): Session | null {
  const entry = book.accounts.find((account) => account.id === book.activeId);
  return entry ? entry.session : null;
}

export function getActiveAccountId(): string | null {
  return book.activeId;
}

export function listAccounts(): StoredAccount[] {
  return book.accounts.map((entry) => ({ id: entry.id, session: entry.session }));
}

/** 把当前会话写入账本（同账号覆盖，新账号追加并切到它）；传 null 移除当前账号。 */
export function setSession(session: Session | null): void {
  if (!session) {
    if (book.activeId) removeAccount(book.activeId);
    return;
  }
  const id = accountIdOf(session) || 'account-' + Date.now();
  const index = book.accounts.findIndex((entry) => entry.id === id);
  if (index >= 0) book.accounts[index] = { id, session };
  else book.accounts.push({ id, session });
  book.activeId = id;
  persistBook();
  emitSession();
}

export function updateAccountSession(id: string, session: Session): void {
  const index = book.accounts.findIndex((entry) => entry.id === id);
  if (index < 0) return;
  book.accounts[index] = { id, session };
  persistBook();
  emitSession();
}

/** 给当前账号的会话打补丁（保持账号 id 不变，例如登录后补上用户资料） */
export function updateActiveSession(patch: Partial<Session>): void {
  const index = book.accounts.findIndex((entry) => entry.id === book.activeId);
  if (index < 0) return;
  const current = book.accounts[index];
  book.accounts[index] = { id: current.id, session: { ...current.session, ...patch } };
  persistBook();
  emitSession();
}

export function switchAccount(id: string): boolean {
  if (!book.accounts.some((entry) => entry.id === id)) return false;
  if (book.activeId === id) return true;
  book.activeId = id;
  persistBook();
  emitSession();
  return true;
}

export function removeAccount(id: string): boolean {
  const index = book.accounts.findIndex((entry) => entry.id === id);
  if (index < 0) return false;
  book.accounts.splice(index, 1);
  if (book.activeId === id) book.activeId = book.accounts[0]?.id ?? null;
  persistBook();
  emitSession();
  return true;
}

export function onSessionChange(listener: (session: Session | null) => void): () => void {
  sessionListeners.add(listener);
  return () => sessionListeners.delete(listener);
}

export function onAccountsChange(listener: () => void): () => void {
  accountsListeners.add(listener);
  return () => accountsListeners.delete(listener);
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

async function rpcRaw<T>(
  action: string,
  params: Record<string, unknown> = {},
  token?: string,
  deviceIdOverride?: string,
): Promise<T> {
  const headers: Record<string, string> = { 'content-type': 'application/json' };
  if (token) headers['x-pikpak-token'] = token;
  // 登录时不要带上当前账号的 device_id：新账号要用自己的设备 ID 签发令牌
  const deviceId = deviceIdOverride !== undefined ? deviceIdOverride : action === 'auth.login' ? '' : getSession()?.device_id;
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

const refreshing = new Map<string, Promise<string | null>>();

async function refreshToken(accountId?: string | null): Promise<string | null> {
  const id = accountId || book.activeId;
  if (!id) return null;
  const running = refreshing.get(id);
  if (running) return running;

  const account = book.accounts.find((entry) => entry.id === id);
  if (!account?.session.refresh_token) return null;
  const session = account.session;

  const task = rpcRaw<{ access_token: string; refresh_token?: string; expires_in?: number; device_id?: string }>(
    'auth.refresh',
    { refresh_token: session.refresh_token, device_id: session.device_id },
    undefined,
    session.device_id,
  )
    .then((data) => {
      const next: Session = {
        access_token: data.access_token,
        refresh_token: data.refresh_token || session.refresh_token,
        expires_at: Date.now() + Math.max(60, data.expires_in || 7200) * 1000,
        device_id: data.device_id || session.device_id,
        user: session.user,
      };
      updateAccountSession(id, next);
      return data.access_token;
    })
    .catch((err) => {
      // 刷新被上游拒绝属于正常生命周期事件：只移除这个账号，有其他账号就自动接管
      console.warn('[pikpak-edge] 刷新令牌被拒，已移除该账号会话：', err);
      removeAccount(id);
      notifyAuthExpired();
      return null;
    })
    .finally(() => {
      refreshing.delete(id);
    });

  refreshing.set(id, task);
  return task;
}

/** 调用边缘接口；过期自动刷新一次，失败则抛出 ApiError */
export async function rpc<T>(action: string, params: Record<string, unknown> = {}): Promise<T> {
  const account = book.accounts.find((entry) => entry.id === book.activeId) || null;
  const isAuthAction = action.startsWith('auth.');
  // 登录本身不携带任何旧账号令牌，完全按新会话处理
  let token = action === 'auth.login' ? undefined : account?.session.access_token;

  // 登录 / 注册 / 刷新 / 取资料这些 auth 动作自己就是拿令牌的，
  // 绝不能被「旧会话要不要续期」干扰，否则用户会看到一个与登录无关的刷新错误。
  if (!isAuthAction && account?.session.expires_at && account.session.expires_at - Date.now() < 60_000) {
    token = (await refreshToken(account.id)) || undefined;
  }

  try {
    // auth.login 用空 deviceId 以便上游签发新的设备 ID；其余请求固定用发起时那个账号的设备 ID
    const deviceId = action === 'auth.login' ? undefined : account?.session.device_id || '';
    return await rpcRaw<T>(action, params, token, deviceId);
  } catch (err) {
    if (!isAuthAction && err instanceof ApiError && err.code === 'E_TOKEN_INVALID' && account) {
      const latest = book.accounts.find((entry) => entry.id === account.id)?.session;
      if (latest?.refresh_token) {
        const fresh = await refreshToken(account.id);
        if (fresh) return rpcRaw<T>(action, params, fresh, latest.device_id || '');
      }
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

export async function health(): Promise<{ service: string; version: string; proxy_download: boolean; user_agent?: string }> {
  const response = await fetch('/api/health');
  const payload = (await response.json()) as Envelope<{ service: string; version: string; proxy_download: boolean; user_agent?: string }>;
  if (!payload.ok || !payload.data) throw new ApiError('E_HEALTH', '健康检查失败');
  return payload.data;
}
