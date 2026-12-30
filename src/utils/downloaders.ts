/**
 * 外部下载器适配：Gopeed、aria2、Motrix。
 *
 * 全部由浏览器直连用户本机的 HTTP 接口（不经过本站服务器）：
 * - Gopeed v2: POST /api/v1/tasks  { req: { url }, opts: { name } }，可选 X-Api-Token；
 *   健康检查 GET /api/v1/info。
 * - aria2 / Motrix: JSON-RPC 2.0，方法 aria2.addUri / aria2.getVersion，
 *   密钥通过 params 的第一位 "token:<secret>" 传递。
 *
 * 统一以「一个文件一次请求」发送，失败时按文件返回具体错误，方便部分成功。
 */
import type { DownloaderKey } from '@/stores/ui';

export interface DownloaderTask {
  url: string;
  name: string;
  /** 相对路径（含文件名），用于「保留目录结构」；不传时按 name 平铺 */
  path?: string;
}

export interface DownloaderConfig {
  url: string;
  token: string;
  /** 保存根目录（可选）：Gopeed 用于拼 opts.path；aria2/Motrix 作为 dir 传下去 */
  dir?: string;
  /** User-Agent：下载器请求 PikPak 直链时用；留空则不发自定义 UA */
  userAgent?: string;
  /** 下载线程数，缺省 64 */
  threads?: number;
  /** 下载器上报的可用选项名（发送前探测）：aria2=getGlobalOption 的键，Gopeed=protocolConfig.http 的字段；未提供时不做过滤 */
  supportedOptions?: string[];
}

export const DOWNLOADER_LABELS: Record<DownloaderKey, string> = {
  gopeed: 'Gopeed',
  aria2: 'aria2',
  motrix: 'Motrix',
};

const REQUEST_TIMEOUT = 20_000;

function labelOf(key: DownloaderKey): string {
  return DOWNLOADER_LABELS[key];
}

/** 补协议、去尾斜杠、校验 URL；不合法时抛出能直接展示的中文错误 */
export function normalizeEndpoint(raw: string): string {
  let value = raw.trim();
  if (!value) throw new Error('接口地址为空');
  if (!/^https?:\/\//i.test(value)) value = 'http://' + value;
  value = value.replace(/\/+$/, '');
  try {
    const parsed = new URL(value);
    if (!parsed.hostname) throw new Error('no host');
    return value;
  } catch {
    throw new Error('接口地址格式不正确：' + raw);
  }
}

/** aria2 / Motrix：只填了 host:port 时自动补上 /jsonrpc */
export function aria2Endpoint(raw: string): string {
  const value = normalizeEndpoint(raw);
  try {
    const parsed = new URL(value);
    if (!parsed.pathname || parsed.pathname === '/') return value + '/jsonrpc';
    return value;
  } catch {
    return value;
  }
}

type NetworkSpace = 'loopback' | 'local';
type LnaRequestInit = RequestInit & { targetAddressSpace?: NetworkSpace };

function addressSpaceOf(endpoint: string): NetworkSpace | undefined {
  try {
    const host = new URL(endpoint).hostname.toLowerCase();
    if (host === 'localhost' || host === '127.0.0.1' || host === '::1' || host === '[::1]' || host.endsWith('.localhost')) {
      return 'loopback';
    }
    if (
      /^10\./.test(host) ||
      /^192\.168\./.test(host) ||
      /^172\.(1[6-9]|2\d|3[0-1])\./.test(host) ||
      host.endsWith('.local')
    ) {
      return 'local';
    }
  } catch {
    /* 地址不合法时交给上层 normalizeEndpoint 报错 */
  }
  return undefined;
}

/** Chrome 142+ Local Network Access 权限名（loopback-network / local-network），老浏览器不认识就按 unknown */
async function queryNetworkPermission(space: NetworkSpace): Promise<PermissionState | 'unknown'> {
  try {
    if (!navigator.permissions?.query) return 'unknown';
    const status = await navigator.permissions.query({
      name: (space === 'loopback' ? 'loopback-network' : 'local-network') as PermissionName,
    });
    return status.state;
  } catch {
    return 'unknown';
  }
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

/**
 * 带上 targetAddressSpace 的 fetch。
 * Chrome 142+ 从 HTTPS 页面访问 127.0.0.1 会弹「允许访问本地网络」的权限框；
 * 首次点击时原请求可能因权限流程失败，等权限变为 granted 后自动重试一次。
 */
async function lnaFetch(endpoint: string, init: RequestInit): Promise<Response> {
  const space = addressSpaceOf(endpoint);
  const options: LnaRequestInit = { ...init, mode: 'cors', credentials: 'omit' };
  if (space) options.targetAddressSpace = space;

  try {
    return await fetch(endpoint, options);
  } catch (err) {
    if (!space) throw err;
    let state = await queryNetworkPermission(space);
    for (let i = 0; i < 25 && state === 'prompt'; i++) {
      await sleep(200);
      state = await queryNetworkPermission(space);
    }
    if (state === 'granted') return fetch(endpoint, options);
    throw err;
  }
}

function isAbortLike(err: unknown): boolean {
  return err instanceof DOMException && (err.name === 'TimeoutError' || err.name === 'AbortError');
}

function networkError(key: DownloaderKey, endpoint: string, err: unknown): Error {
  const detail = isAbortLike(err)
    ? '请求超时'
    : err instanceof Error
      ? err.message
      : String(err);
  const label = labelOf(key);
  return new Error(
    '连不上 ' + label + '（' + endpoint + '）：' + detail +
      '。请确认客户端已启动、接口地址与端口正确。Chrome 首次会询问「允许访问本地网络」，请点允许；' +
      '若曾拒绝，请在地址栏左侧的网站设置里允许「本地网络 / Loopback network」后重试。',
  );
}

async function readJson(response: Response): Promise<unknown> {
  const text = await response.text();
  if (!text) return null;
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Error('接口返回了非 JSON 响应（HTTP ' + response.status + '）');
  }
}

interface GopeedEnvelope<T> {
  code?: number;
  msg?: string;
  data?: T;
}

async function gopeedRequest<T>(
  config: DownloaderConfig,
  path: string,
  init: { method?: string; body?: string } = {},
): Promise<T> {
  const base = normalizeEndpoint(config.url);
  const headers: Record<string, string> = {};
  if (init.body) headers['content-type'] = 'application/json';
  const token = config.token.trim();
  if (token) headers['X-Api-Token'] = token;

  let response: Response;
  try {
    response = await lnaFetch(base + path, {
      method: init.method || 'GET',
      headers,
      body: init.body,
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
  } catch (err) {
    throw networkError('gopeed', base, err);
  }

  const payload = (await readJson(response)) as GopeedEnvelope<T> | null;
  if (response.status === 401) throw new Error('Gopeed 接口令牌不正确（401）');
  if (!response.ok) {
    throw new Error('Gopeed 返回 HTTP ' + response.status + (payload?.msg ? '：' + payload.msg : ''));
  }
  if (!payload || typeof payload !== 'object') throw new Error('Gopeed 返回的数据格式异常');
  if (typeof payload.code === 'number' && payload.code !== 0) {
    throw new Error('Gopeed 返回错误：' + (payload.msg || 'code ' + payload.code));
  }
  return payload.data as T;
}

let rpcId = 0;

interface JsonRpcError {
  code?: number;
  message?: string;
}

interface JsonRpcPayload {
  result?: unknown;
  error?: JsonRpcError;
}

function aria2ErrorMessage(key: DownloaderKey, error: JsonRpcError): string {
  const label = labelOf(key);
  const message = error.message || '未知错误';
  if (/unauthorized/i.test(message)) return label + ' RPC 密钥不正确（Unauthorized）';
  if (/not found|no such/i.test(message)) return label + ' 接口路径可能不对：' + message;
  return label + ' 返回错误：' + message + (typeof error.code === 'number' ? '（code ' + error.code + '）' : '');
}

async function aria2Call(
  key: DownloaderKey,
  endpoint: string,
  token: string,
  method: string,
  params: unknown[],
): Promise<unknown> {
  const id = 'pikpak-edge-' + Date.now() + '-' + ++rpcId;
  const body = {
    jsonrpc: '2.0',
    id,
    method,
    params: token ? ['token:' + token, ...params] : params,
  };

  let response: Response;
  try {
    // aria2 的 HTTP 服务只处理 GET/POST，不答复 OPTIONS 预检；
    // 所以这里必须用 CORS 简单请求（text/plain）发送 JSON 字符串，不能设 application/json。
    response = await lnaFetch(endpoint, {
      method: 'POST',
      headers: { 'content-type': 'text/plain;charset=UTF-8' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(REQUEST_TIMEOUT),
    });
  } catch (err) {
    throw networkError(key, endpoint, err);
  }

  if (!response.ok) throw new Error(labelOf(key) + ' 返回 HTTP ' + response.status);
  const payload = (await readJson(response)) as JsonRpcPayload | null;
  if (!payload || typeof payload !== 'object') throw new Error(labelOf(key) + ' 返回的数据格式异常');
  if (payload.error) throw new Error(aria2ErrorMessage(key, payload.error));
  return payload.result;
}

/** 相对路径取目录部分（入参用 / 分隔） */
export function dirnameOf(path: string): string {
  const normalized = path.replace(/\\/g, '/');
  const i = normalized.lastIndexOf('/');
  return i > 0 ? normalized.slice(0, i) : '';
}

/** 把相对目录拼到下载器所在机器的根目录上（根目录是 Windows 路径时用反斜杠） */
export function joinFsPath(root: string, rel: string): string {
  const sep = root.includes('\\') && !root.includes('/') ? '\\' : '/';
  const base = root.replace(/[\\/]+$/, '');
  return base + sep + rel.split('/').filter(Boolean).join(sep);
}

/** 下载线程数：Gopeed connections / aria2 split + max-connection-per-server；默认 64 */
export function threadCountOf(value: unknown): number {
  const n = Number(value);
  if (!Number.isFinite(n) || n <= 0) return 64;
  return Math.max(1, Math.min(256, Math.round(n)));
}

export interface DownloaderProbe {
  /** aria2: aria2.getGlobalOption 返回的 option 名；Gopeed: protocolConfig.http 的字段名。拿不到时为 undefined */
  optionNames?: string[];
  /** 下载器当前默认下载目录（Gopeed downloadDir / aria2 全局 dir） */
  defaultDir: string;
  /** 可同时下载数：aria2 max-concurrent-downloads；Gopeed maxRunning */
  maxConcurrent: number;
}

function optionNamesOf(value: unknown): string[] | undefined {
  if (!value || typeof value !== 'object') return undefined;
  return Object.keys(value as Record<string, unknown>);
}

/** 读取下载器上报的并发上限；缺失或非法时用回退值（aria2 默认 5，Gopeed 保守取 1） */
function positiveIntOf(value: unknown, fallback: number): number {
  const n = Math.floor(Number(value));
  return Number.isFinite(n) && n > 0 ? n : fallback;
}

/** 发送前探测下载器当前支持的参数；只把它支持的选项写进任务，避免 -32602 / aria2_option_unsupported */
export async function probeDownloader(key: DownloaderKey, config: DownloaderConfig): Promise<DownloaderProbe> {
  if (key === 'gopeed') {
    const cfg = (await gopeedRequest<Record<string, unknown> | null>(config, '/api/v1/config')) || {};
    const protocolConfig = cfg.protocolConfig;
    let httpConfig: unknown;
    if (protocolConfig && typeof protocolConfig === 'object') {
      httpConfig = (protocolConfig as Record<string, unknown>).http;
    }
    return {
      optionNames: optionNamesOf(httpConfig),
      defaultDir: typeof cfg.downloadDir === 'string' ? cfg.downloadDir.trim() : '',
      maxConcurrent: positiveIntOf(cfg.maxRunning, 1),
    };
  }
  const endpoint = aria2Endpoint(config.url);
  const token = config.token.trim();
  const all = (await aria2Call(key, endpoint, token, 'aria2.getGlobalOption', [])) as unknown;
  if (!all || typeof all !== 'object') return { optionNames: undefined, defaultDir: '', maxConcurrent: 5 };
  const options = all as Record<string, unknown>;
  return {
    optionNames: Object.keys(options),
    defaultDir: String(options.dir || '').trim(),
    maxConcurrent: positiveIntOf(options['max-concurrent-downloads'], 5),
  };
}

/** 只使用探测到的支持项；未探测（脚本直接调用）时保持旧行为，不拦截 */
function optionSupported(config: DownloaderConfig, name: string): boolean {
  if (!Array.isArray(config.supportedOptions)) return true;
  const wanted = name.toLowerCase();
  return config.supportedOptions.some((item) => String(item).toLowerCase() === wanted);
}

/** 自动读取本站当前请求 PikPak API 用的 User-Agent（/api/health 的 user_agent） */
export async function fetchPikPakUserAgent(): Promise<string> {
  try {
    const response = await fetch('/api/health', { credentials: 'omit', signal: AbortSignal.timeout(8000) });
    if (!response.ok) return '';
    const payload = (await response.json()) as { data?: { user_agent?: string } } | null;
    return String(payload?.data?.user_agent || '').trim();
  } catch {
    return '';
  }
}

/** 测试连接：成功返回带版本号的描述，失败抛 Error */
export async function testDownloader(key: DownloaderKey, config: DownloaderConfig): Promise<string> {
  const token = config.token.trim();
  if (key === 'gopeed') {
    const info = await gopeedRequest<{ version?: string } | null>(config, '/api/v1/info');
    return 'Gopeed' + (info?.version ? ' ' + info.version : '') + ' · 已连接';
  }
  const endpoint = aria2Endpoint(config.url);
  const result = (await aria2Call(key, endpoint, token, 'aria2.getVersion', [])) as
    | { version?: string }
    | undefined;
  return labelOf(key) + ' · 已连接' + (result?.version ? '（aria2 ' + result.version + '）' : '');
}

/** 向指定下载器提交一个任务；成功 resolve，失败抛带原因的错误 */
export async function sendTaskToDownloader(
  key: DownloaderKey,
  config: DownloaderConfig,
  task: DownloaderTask,
): Promise<string> {
  if (!task.url) throw new Error('链接为空');
  const token = config.token.trim();
  const relPath = (task.path || task.name || '').replace(/\\/g, '/').replace(/^\/+/, '');
  const subDir = dirnameOf(relPath);
  const rootDir = (config.dir || '').trim();
  const userAgent = (config.userAgent || '').trim();
  const threads = threadCountOf(config.threads);
  const fileName = (task.name || relPath.split('/').pop() || 'download').replace(/[\\/]/g, '_');

  if (key === 'gopeed') {
    const opts: Record<string, unknown> = { name: fileName };
    // Gopeed 的 HTTP 配置字段由 /api/v1/config 的 protocolConfig.http 上报；没上报就不发。
    if (optionSupported(config, 'connections')) opts.extra = { connections: threads };
    if (subDir) {
      if (!rootDir) throw new Error('Gopeed 保留目录结构需要保存根目录，请在下载器配置里填写「保存根目录」');
      opts.path = joinFsPath(rootDir, subDir);
      opts.skipAutoCategorize = true;
    } else if (rootDir) {
      opts.path = rootDir;
      opts.skipAutoCategorize = true;
    }
    const req: Record<string, unknown> = { url: task.url };
    if (userAgent && optionSupported(config, 'userAgent')) req.extra = { header: { 'User-Agent': userAgent } };
    const created = await gopeedRequest<string>(config, '/api/v1/tasks', {
      method: 'POST',
      body: JSON.stringify({ req, opts }),
    });
    return created == null ? '' : String(created);
  }

  // aria2 / Motrix：out 只能是单个普通文件名（带目录会报 -32602）。
  // 保留目录结构时把子目录拼进绝对 dir；没填根目录由调用方先读默认下载目录。
  // 选项逐个按 aria2.getGlobalOption 上报的可用键过滤，避免 aria2_option_unsupported。
  const endpoint = aria2Endpoint(config.url);
  const options: Record<string, string> = {};
  if (fileName) options.out = fileName;
  if (subDir) {
    if (!rootDir) throw new Error(labelOf(key) + ' 保留目录结构需要保存根目录，请在下载器配置里填写「保存根目录」');
    if (!optionSupported(config, 'dir')) throw new Error(labelOf(key) + ' 当前不支持 dir 选项，无法保留目录结构');
    options.dir = joinFsPath(rootDir, subDir);
  } else if (rootDir && optionSupported(config, 'dir')) {
    options.dir = rootDir;
  }
  if (threads > 1) {
    if (optionSupported(config, 'split')) options.split = String(threads);
    if (optionSupported(config, 'max-connection-per-server')) options['max-connection-per-server'] = String(threads);
    if (optionSupported(config, 'min-split-size')) options['min-split-size'] = '1M';
  }
  if (userAgent && optionSupported(config, 'user-agent')) options['user-agent'] = userAgent;
  const gid = await aria2Call(key, endpoint, token, 'aria2.addUri', [[task.url], options]);
  return gid == null ? '' : String(gid);
}

export type DownloaderTaskPhase = 'active' | 'waiting' | 'paused' | 'done' | 'error' | 'unknown';

export interface DownloaderTaskProgress {
  phase: DownloaderTaskPhase;
  /** 0-100 */
  percent: number;
  downloaded: number;
  total: number;
  speed: number;
  error?: string;
}

export interface DownloaderPoll {
  maxConcurrent: number;
  /** 下载器里当前正在下载的任务数（包括不是本队列发起的任务） */
  activeCount: number;
  /** 下载器里排队占位、尚未开始的任务数（排除 paused） */
  waitingCount: number;
  /** 可立即再添加的本队列下载数（已扣除运行 + 等待占位） */
  freeSlots: number;
  /** 以 tracked gid 为键；每个 tracked id 都有条目 */
  tasks: Record<string, DownloaderTaskProgress>;
}

function numberOrZero(value: unknown): number {
  const n = Number(value);
  return Number.isFinite(n) && n > 0 ? n : 0;
}

function progressOf(
  completed: number,
  total: number,
  speed: number,
  phase: DownloaderTaskPhase,
  error?: string,
): DownloaderTaskProgress {
  const percent = total > 0 ? Math.max(0, Math.min(100, Math.round((completed / total) * 1000) / 10)) : 0;
  return { phase, percent: phase === 'done' ? 100 : percent, downloaded: completed, total, speed, error };
}

function errorTextOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

interface Aria2StatusLike {
  gid?: string;
  status?: string;
  completedLength?: string | number;
  totalLength?: string | number;
  downloadSpeed?: string | number;
  errorCode?: string | number;
  errorMessage?: string;
}

function aria2PhaseOf(status: unknown): DownloaderTaskPhase {
  if (status === 'active') return 'active';
  if (status === 'waiting') return 'waiting';
  if (status === 'paused') return 'paused';
  if (status === 'complete') return 'done';
  if (status === 'error' || status === 'removed') return 'error';
  return 'unknown';
}

function aria2ProgressOf(item: Aria2StatusLike, fallbackPhase: DownloaderTaskPhase): DownloaderTaskProgress {
  const mapped = aria2PhaseOf(item.status);
  const phase = mapped === 'unknown' ? fallbackPhase : mapped;
  let error: string | undefined;
  if (phase === 'error') {
    if (item.errorMessage) error = item.errorMessage;
    else if (item.status === 'removed') error = '任务已被移除';
    else error = 'aria2 返回错误' + (item.errorCode ? '（' + item.errorCode + '）' : '');
  } else if (phase === 'paused') {
    error = '任务已暂停';
  }
  return progressOf(
    numberOrZero(item.completedLength),
    numberOrZero(item.totalLength),
    numberOrZero(item.downloadSpeed),
    phase,
    error,
  );
}

async function pollAria2(
  key: DownloaderKey,
  config: DownloaderConfig,
  trackedIds: string[],
  maxConcurrent: number,
): Promise<DownloaderPoll> {
  const endpoint = aria2Endpoint(config.url);
  const token = config.token.trim();
  const results = await Promise.all([
    aria2Call(key, endpoint, token, 'aria2.tellActive', []),
    aria2Call(key, endpoint, token, 'aria2.tellWaiting', [0, 1000]),
  ]);
  const active = Array.isArray(results[0]) ? (results[0] as Aria2StatusLike[]) : [];
  const waiting = Array.isArray(results[1]) ? (results[1] as Aria2StatusLike[]) : [];
  const tasks: Record<string, DownloaderTaskProgress> = {};
  for (const item of active) {
    if (item.gid) tasks[item.gid] = aria2ProgressOf(item, 'active');
  }
  for (const item of waiting) {
    if (item.gid) tasks[item.gid] = aria2ProgressOf(item, 'waiting');
  }
  const waitingCount = waiting.filter((item) => item.status !== 'paused').length;

  const missing = trackedIds.filter((id) => !tasks[id]);
  await Promise.all(
    missing.map(async (id) => {
      try {
        const result = await aria2Call(key, endpoint, token, 'aria2.tellStatus', [id]);
        if (result && typeof result === 'object') {
          tasks[id] = aria2ProgressOf(result as Aria2StatusLike, 'unknown');
        } else {
          tasks[id] = progressOf(0, 0, 0, 'unknown', 'aria2 未返回任务状态');
        }
      } catch (err) {
        tasks[id] = progressOf(0, 0, 0, 'unknown', errorTextOf(err));
      }
    }),
  );

  const activeCount = active.length;
  return {
    maxConcurrent,
    activeCount,
    waitingCount,
    freeSlots: Math.max(0, maxConcurrent - activeCount - waitingCount),
    tasks,
  };
}

interface GopeedTaskLike {
  id?: string;
  status?: string;
  size?: number;
  progress?: { downloaded?: number; speed?: number } | null;
  meta?: { res?: { size?: number } | null } | null;
}

function gopeedPhaseOf(status: unknown): DownloaderTaskPhase {
  if (status === 'running') return 'active';
  if (status === 'wait' || status === 'ready') return 'waiting';
  if (status === 'pause') return 'paused';
  if (status === 'done') return 'done';
  if (status === 'error') return 'error';
  return 'unknown';
}

function gopeedProgressOf(task: GopeedTaskLike): DownloaderTaskProgress {
  const phase = gopeedPhaseOf(task.status);
  const downloaded = numberOrZero(task.progress?.downloaded);
  const total = numberOrZero(task.size) || numberOrZero(task.meta?.res?.size);
  const speed = numberOrZero(task.progress?.speed);
  let error: string | undefined;
  if (phase === 'error') error = 'Gopeed 任务失败';
  else if (phase === 'paused') error = '任务已暂停';
  return progressOf(downloaded, total, speed, phase, error);
}

async function pollGopeed(
  config: DownloaderConfig,
  trackedIds: string[],
  maxConcurrent: number,
): Promise<DownloaderPoll> {
  const raw = await gopeedRequest<GopeedTaskLike[]>(config, '/api/v1/tasks');
  const list = Array.isArray(raw) ? raw : [];
  const tasks: Record<string, DownloaderTaskProgress> = {};
  let activeCount = 0;
  let waitingCount = 0;
  for (const task of list) {
    if (!task || !task.id) continue;
    const progress = gopeedProgressOf(task);
    tasks[task.id] = progress;
    if (progress.phase === 'active') activeCount++;
    else if (progress.phase === 'waiting') waitingCount++;
  }
  for (const id of trackedIds) {
    if (!tasks[id]) {
      tasks[id] = progressOf(0, 0, 0, 'unknown', 'Gopeed 中找不到该任务（可能已被删除）');
    }
  }
  return {
    maxConcurrent,
    activeCount,
    waitingCount,
    freeSlots: Math.max(0, maxConcurrent - activeCount - waitingCount),
    tasks,
  };
}

/**
 * 读取下载器当前状态：正在下载的数量、排队占位、并发上限和指定任务的进度。
 * 仅用下载器自身的 RPC/REST 数据，不依赖浏览器里之前发送过的列表。
 */
export async function pollDownloader(
  key: DownloaderKey,
  config: DownloaderConfig,
  trackedIds: string[],
  maxConcurrent: number,
): Promise<DownloaderPoll> {
  const ids = Array.from(new Set(trackedIds.filter(Boolean)));
  if (key === 'gopeed') return pollGopeed(config, ids, maxConcurrent);
  return pollAria2(key, config, ids, maxConcurrent);
}

/** 批量发送前端队列的并发上限：下载器设 3 就用 3，设 5 及以上最多 5 */
export const QUEUE_CONCURRENCY_CAP = 5;

/**
 * 把下载器探测到的 maxConcurrent 换算成前端队列实际使用的槽位数。
 * 封顶 5（Math.max(1, Math.min(maxConcurrent, 5))）；0、负数、NaN、Infinity 等非法值回退 1。
 */
export function queueConcurrencyCap(maxConcurrent: unknown): number {
  const n = Math.floor(Number(maxConcurrent));
  if (!Number.isFinite(n) || n <= 0) return 1;
  return Math.max(1, Math.min(n, QUEUE_CONCURRENCY_CAP));
}

/**
 * 同一目标继续 / 重试时判断条目是否应跳过：已完成，或已交给下载器（有 gid）且仍在下载 / 排队。
 * 已完成或仍在下载器里的 gid 不会重复发送。
 */
export function isSendSettledOrInFlight(entry: { sendState?: string; gid?: string }): boolean {
  const inFlight = Boolean(entry.gid) && (entry.sendState === 'downloading' || entry.sendState === 'waiting');
  return entry.sendState === 'done' || inFlight;
}

/**
 * 当前还能交给下载器的条目：状态为 queued 且尚未拿到 gid。
 * 队列模式取前 N 个填空闲槽位；直接发送模式一次性取全部（不受槽位限制）。
 */
export function selectSendableEntries<T extends { sendState?: string; gid?: string }>(entries: readonly T[]): T[] {
  return entries.filter((entry) => entry.sendState === 'queued' && !entry.gid);
}

/** 「发送队列」开关的持久化值解析：默认开，只有明确的关闭值（0 / false / off）才返回 false */
export function parseSendQueuePref(raw: string | null | undefined): boolean {
  if (raw == null) return true;
  const value = String(raw).trim().toLowerCase();
  return value !== '0' && value !== 'false' && value !== 'off';
}

/** 把「发送队列」开关写成 localStorage 字符串（'1' 开 / '0' 关） */
export function serializeSendQueuePref(enabled: boolean): string {
  return enabled ? '1' : '0';
}


/**
 * IDM 导入用：一行一个 URL（CRLF），末尾换行。
 * IDM 官方只说明了「从文本文件中找出所有 URL」，没有文件名/路径列语法：
 * 所以这里只输出纯 URL，按 URL 去重，并尽量把非 ASCII 字符 percent-encode 成纯 ASCII。
 */
export function buildLinkList(tasks: DownloaderTask[]): string {
  const seen = new Set<string>();
  const lines: string[] = [];
  for (const task of tasks) {
    if (!task.url) continue;
    let url = task.url;
    try {
      url = new URL(task.url).href;
    } catch {
      /* 原样保留 */
    }
    if (seen.has(url)) continue;
    seen.add(url);
    lines.push(url);
  }
  return lines.join('\r\n') + (lines.length ? '\r\n' : '');
}

/** 触发浏览器下载一个 .txt；用于 IDM 的「从文件导入」。不写 BOM，纯 ASCII URL 下兼容性最好 */
export function downloadTextFile(filename: string, content: string): void {
  const blob = new Blob([content], { type: 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const anchor = document.createElement('a');
  anchor.href = url;
  anchor.download = filename;
  anchor.style.display = 'none';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
  window.setTimeout(() => URL.revokeObjectURL(url), 30_000);
}
