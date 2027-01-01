<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { NAlert, NButton, NCheckbox, NInput, NInputNumber, NModal, NRadioButton, NRadioGroup, NSpin, NSwitch, useMessage } from 'naive-ui';
import { api, streamUrl } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { useUiStore, type DownloaderKey } from '@/stores/ui';
import { pickDownloadLink, pickLink } from '@/utils/links';
import { formatBytes, isFolder } from '@/utils/format';
import { absoluteLink } from '@/utils/preview';
import { copyText } from '@/utils/download';
import {
  DOWNLOADER_LABELS,
  buildLinkList,
  downloadTextFile,
  fetchPikPakUserAgent,
  isSendSettledOrInFlight,
  parseSendQueuePref,
  pollDownloader,
  probeDownloader,
  queueConcurrencyCap,
  selectSendableEntries,
  sendTaskToDownloader,
  serializeSendQueuePref,
  testDownloader,
  threadCountOf,
  type DownloaderConfig,
  type DownloaderPoll,
  type DownloaderTask,
} from '@/utils/downloaders';
import {
  DEFAULT_FILENAME_BLOCK_TERMS_TEXT,
  matchBlockedName,
  parseBlockTerms,
} from '@/utils/filename-filter';
import { stripLtxSuffix, stripLtxSuffixFromPath } from '@/utils/filename-clean';

/**
 * 批量获取 / 批量发送：
 * 1) 选中的文件直接取直链；选中的文件夹递归展开成文件；
 * 2) 发送模式由「发送队列」开关决定（默认开，持久化）：
 *    - 开：前端队列读取下载器并发上限（封顶 5）与实时状态，空出一个槽位才为一个文件取 file.detail 的最新直链并推送；
 *    - 关：直接发送，不等空槽位，把当前待发送条目逐个取最新直链后全部交给下载器，由下载器自己排队；
 * 3) 复制链接 / 导出 IDM 列表时才批量解析直链；结果可导出 .txt，也可发送给 Gopeed / aria2 / Motrix。
 */
const props = defineProps<{
  show: boolean;
  files: PikPakFile[];
  /** 按清单找回：文件 id → PikPak 内路径，用于「保留目录结构」时还原子目录 */
  paths?: Record<string, string>;
  /** 按清单找回：匹配结果已确认，跳过扩展名 / 屏蔽词筛选直接进入发送列表 */
  autoReady?: boolean;
}>();
const emit = defineEmits<{ (event: 'update:show', value: boolean): void }>();

const router = useRouter();
const message = useMessage();
const ui = useUiStore();

type LinkMode = 'direct' | 'proxy';
type RecordStage = 'scanning' | 'filter' | 'resolving' | 'ready';
type SendState = 'queued' | 'resolving' | 'waiting' | 'downloading' | 'done' | 'error';

interface BatchEntry {
  id: string;
  name: string;
  path: string;
  /** 小写扩展名；空串表示无后缀 */
  ext: string;
  size: number;
  file: PikPakFile;
  link: string;
  /** 选中的 medias 画质/编码器说明（如 Original · 1080p · H.264）；非 medias 时为空 */
  mediaLabel: string;
  state: 'ok' | 'error';
  error: string;
  sendState?: SendState;
  sendError?: string;
  /** 下载器返回的 gid / Gopeed 任务 id（轮询用） */
  gid?: string;
  /** 下载进度 0-100 与速度（字节/秒） */
  percent: number;
  speed: number;
  /** 交给下载器的时刻：轮询暂时查不到任务时的宽限期 */
  sentAt?: number;
}

const RESOLVE_CONCURRENCY = 4;
const SCAN_CONCURRENCY = 3;
const POLL_INTERVAL = 2000;
const POLL_RETRY_LIMIT = 3;
const POLL_GRACE_MS = 6000;

const CFG_KEYS: DownloaderKey[] = ['gopeed', 'aria2', 'motrix'];
const NAME_FILTER_KEY = 'pikpak-edge.name-filter.v1';
/** v2：默认词新增「有趣的小视频」；旧版 localStorage 词表首次加载时自动补上 */
const NAME_FILTER_VERSION = 2;
const NAME_FILTER_NEW_TERM = '有趣的小视频';
const SEND_QUEUE_KEY = 'pikpak-edge.send-queue.v1';

interface NameFilterPrefs {
  enabled: boolean;
  text: string;
  termsVersion?: number;
}

function loadNameFilterPrefs(): NameFilterPrefs {
  const fallback: NameFilterPrefs = { enabled: true, text: DEFAULT_FILENAME_BLOCK_TERMS_TEXT };
  try {
    const raw = localStorage.getItem(NAME_FILTER_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<NameFilterPrefs>;
    let text = typeof parsed.text === 'string' ? parsed.text : fallback.text;
    if ((parsed.termsVersion || 1) < NAME_FILTER_VERSION && !text.includes(NAME_FILTER_NEW_TERM)) {
      const trimmed = text.replace(/\s+$/u, '');
      text = trimmed ? trimmed + '\n' + NAME_FILTER_NEW_TERM : NAME_FILTER_NEW_TERM;
    }
    return {
      enabled: parsed.enabled !== false,
      text,
    };
  } catch {
    return fallback;
  }
}

const savedNameFilter = loadNameFilterPrefs();

function loadSendQueuePref(): boolean {
  try {
    return parseSendQueuePref(localStorage.getItem(SEND_QUEUE_KEY));
  } catch {
    return true;
  }
}

/** 发送队列开关：默认开；关闭 = 一口气直接发送全部（由下载器自己排队） */
const sendQueueEnabled = ref(loadSendQueuePref());
/** 当前 / 上一轮发送采用的模式：queue = 队列补位，direct = 直接发送 */
const runMode = ref<'queue' | 'direct'>(sendQueueEnabled.value ? 'queue' : 'direct');

const stage = ref<RecordStage>('scanning');
/** 扫描得到的全部文件（扩展名筛选的来源） */
const allEntries = ref<BatchEntry[]>([]);
/** 当前实际要解析 / 已解析的文件（按扩展名筛选后的子集） */
const entries = ref<BatchEntry[]>([]);
const selectedExts = ref<string[]>([]);
/** 文件名屏蔽词：默认启用，可在筛选页编辑并保存在本机浏览器 */
const nameFilterEnabled = ref(savedNameFilter.enabled);
const nameFilterText = ref(savedNameFilter.text);
const preservePath = ref(true);
const topError = ref('');
const scanText = ref('');
const resolvedCount = ref(0);
const totalToResolve = ref(0);
const sourceMode = ref<LinkMode>('direct');
const sending = ref(false);
const activeTarget = ref<DownloaderKey | null>(null);
const sendSummary = ref('');
const queueNotice = ref('');
const queueMax = ref(0);
/** 探测到的下载器原始并发上限（队列上限封顶 5，用它提示封顶） */
const queueDetectedMax = ref(0);
const dlActiveCount = ref(0);
const dlWaitingCount = ref(0);
const queueEndedByStop = ref(false);
/** 用户请求停止当前队列（已交给下载器的任务继续在下载器中下载） */
let queueStop = false;

/** 对话框内的下载器配置面板 */
const showConfig = ref(false);
const cfgTarget = ref<DownloaderKey>('gopeed');
const cfgTestLoading = ref(false);
const cfgTestOk = ref(false);
const cfgTestMsg = ref('');
const siteUa = ref('');

/** 每次打开/关闭都会自增，异步流程发现序号变了就静默退出 */
let runSeq = 0;

const busy = computed(() => stage.value === 'scanning' || stage.value === 'resolving');
const readyEntries = computed(() => (stage.value === 'ready' ? entries.value : []));
const linkOkCount = computed(() => entries.value.filter((entry) => Boolean(entry.link)).length);
const linkFailCount = computed(() => entries.value.filter((entry) => entry.state === 'error').length);
const hasQueueState = computed(() => entries.value.some((entry) => entry.sendState !== undefined));

const queueStats = computed(() => {
  let queued = 0;
  let resolving = 0;
  let waiting = 0;
  let downloading = 0;
  let done = 0;
  let failed = 0;
  for (const entry of entries.value) {
    if (entry.sendState === 'queued') queued++;
    else if (entry.sendState === 'resolving') resolving++;
    else if (entry.sendState === 'waiting') waiting++;
    else if (entry.sendState === 'downloading') downloading++;
    else if (entry.sendState === 'done') done++;
    else if (entry.sendState === 'error') failed++;
  }
  return { queued, resolving, waiting, downloading, done, failed };
});

const queueProgress = computed(() => {
  if (!entries.value.length) return 0;
  let sum = 0;
  for (const entry of entries.value) {
    if (!entry.sendState) continue;
    sum += entry.sendState === 'done' ? 100 : entry.percent;
  }
  return Math.round(sum / entries.value.length);
});
const targetLabel = computed(() => (activeTarget.value ? DOWNLOADER_LABELS[activeTarget.value] : ''));
const isDirectRun = computed(() => runMode.value === 'direct');
const runModeLabel = computed(() => (isDirectRun.value ? '直接发送' : '队列'));
const queueStatusTitle = computed(() => {
  if (sending.value) return runModeLabel.value + (isDirectRun.value ? '中' : '运行中') + ' · 请保持本页面打开';
  if (queueEndedByStop.value) return runModeLabel.value + '已停止 · 已发送任务继续在下载器下载';
  return runModeLabel.value + '已结束';
});

interface ExtOption {
  ext: string;
  label: string;
  count: number;
}

const extOptions = computed<ExtOption[]>(() => {
  const counts = new Map<string, number>();
  for (const entry of allEntries.value) counts.set(entry.ext, (counts.get(entry.ext) || 0) + 1);
  return Array.from(counts.entries())
    .sort((a, b) => b[1] - a[1] || a[0].localeCompare(b[0]))
    .map(([ext, count]) => ({ ext, label: ext ? '.' + ext : '无后缀', count }));
});

const activeBlockTerms = computed(() => parseBlockTerms(nameFilterText.value));

const blockedNameMatches = computed<{ entry: BatchEntry; term: string }[]>(() => {
  const terms = activeBlockTerms.value;
  const matched: { entry: BatchEntry; term: string }[] = [];
  if (!nameFilterEnabled.value) return matched;
  for (const entry of allEntries.value) {
    const term = matchBlockedName(entry.name, terms);
    if (term) matched.push({ entry, term });
  }
  return matched;
});

const blockedNameIdSet = computed(() => new Set(blockedNameMatches.value.map((item) => item.entry.id)));
const blockedByNameCount = computed(() => blockedNameMatches.value.length);

const filteredCount = computed(() =>
  allEntries.value.filter(
    (entry) => selectedExts.value.includes(entry.ext) && !blockedNameIdSet.value.has(entry.id),
  ).length,
);

function extOf(name: string): string {
  const i = name.lastIndexOf('.');
  if (i <= 0 || i === name.length - 1) return '';
  return name.slice(i + 1).toLowerCase();
}

function extLabel(ext: string): string {
  return ext ? '.' + ext : '无后缀';
}

const percentage = computed(() => {
  if (stage.value === 'ready') return 100;
  if (stage.value !== 'resolving' || !totalToResolve.value) return 0;
  return Math.round((resolvedCount.value / totalToResolve.value) * 100);
});

const stageVerb = computed(() => {
  if (stage.value === 'scanning') return '正在展开文件夹…';
  if (stage.value === 'resolving') return '正在获取下载链接…';
  return '';
});

const busyDetail = computed(() => {
  if (stage.value === 'scanning') return scanText.value || '正在读取选中的项目…';
  if (stage.value === 'resolving') return '已解析 ' + resolvedCount.value + ' / ' + totalToResolve.value + ' 个文件';
  return '';
});

function makeEntry(file: PikPakFile, path: string): BatchEntry {
  const name = stripLtxSuffix(file.name);
  return {
    id: file.id,
    name,
    path: stripLtxSuffixFromPath(path),
    ext: extOf(name),
    size: Number(file.size || 0),
    file,
    link: '',
    mediaLabel: '',
    state: 'ok',
    error: '',
    percent: 0,
    speed: 0,
  };
}

async function scanSelection(seq: number): Promise<BatchEntry[]> {
  const files: BatchEntry[] = [];
  const pending: Array<{ file: PikPakFile; path: string }> = [];
  for (const file of props.files) {
    if (isFolder(file)) pending.push({ file, path: file.name });
    else files.push(makeEntry(file, props.paths?.[file.id] || file.name));
  }
  let folderCount = 0;

  const scanFolder = async (current: { file: PikPakFile; path: string }): Promise<void> => {
    folderCount++;
    let pageToken = '';
    let pages = 0;
    do {
      const result = await api.listFiles({
        parent_id: current.file.id,
        page_size: 200,
        page_token: pageToken || undefined,
      });
      if (seq !== runSeq) return;
      for (const child of result.files) {
        const childPath = current.path + '/' + child.name;
        if (isFolder(child)) {
          pending.push({ file: child, path: childPath });
        } else {
          files.push(makeEntry(child, childPath));
        }
      }
      pageToken = result.next_page_token || '';
      pages++;
    } while (pageToken && pages < 30);

    scanText.value = '已展开 ' + folderCount + ' 个文件夹，找到 ' + files.length + ' 个文件…';
  };

  while (pending.length) {
    if (seq !== runSeq) return files;
    const batch = pending.splice(0, SCAN_CONCURRENCY);
    const settled = await Promise.allSettled(batch.map((item) => scanFolder(item)));
    if (seq !== runSeq) return files;
    for (const item of settled) {
      if (item.status === 'rejected') throw item.reason;
    }
  }
  return files;
}

/** 取某一个文件此刻的最新直链：每次调用 file.detail，扫描时列表里带的旧链接只在详情失败时兜底 */
async function resolveEntryLink(entry: BatchEntry): Promise<void> {
  let detail: PikPakFile | null = null;
  let detailError: unknown = null;
  try {
    detail = await api.fileDetail(entry.id);
  } catch (err) {
    detailError = err;
  }
  // medias 优先（原画 → 分辨率 → 编码器 → 码率），没有时退回 links / web_content_link。
  const picked = (detail ? pickDownloadLink(detail) : null) || pickDownloadLink(entry.file);
  const link = picked?.url || pickLink(entry.file);
  if (!link) {
    if (detailError) throw detailError instanceof Error ? detailError : new Error(String(detailError));
    throw new Error('未拿到可用直链（可能已过期）');
  }
  entry.link = absoluteLink(link);
  entry.mediaLabel = picked?.source === 'medias' ? picked.label : '';
  entry.state = 'ok';
  entry.error = '';
}

/** 只用于复制链接 / 导出 IDM：显式把全部直链重新取一遍 */
async function resolveLinks(seq: number): Promise<void> {
  let cursor = 0;
  totalToResolve.value = entries.value.length;
  resolvedCount.value = 0;
  const worker = async () => {
    while (cursor < entries.value.length) {
      if (seq !== runSeq) return;
      const entry = entries.value[cursor++];
      try {
        await resolveEntryLink(entry);
      } catch (err) {
        entry.link = '';
        entry.mediaLabel = '';
        entry.state = 'error';
        entry.error = err instanceof Error ? err.message : String(err);
      }
      resolvedCount.value++;
    }
  };
  const workers = Array.from({ length: Math.min(RESOLVE_CONCURRENCY, entries.value.length) }, () => worker());
  await Promise.all(workers);
}

/** 在准备复制 / 导出前，把整份列表的直链重新解析一遍 */
async function resolveAllLinks(): Promise<boolean> {
  if (sending.value || busy.value || !entries.value.length) return false;
  const seq = runSeq;
  topError.value = '';
  for (const entry of entries.value) {
    entry.link = '';
    entry.mediaLabel = '';
    entry.state = 'ok';
    entry.error = '';
  }
  stage.value = 'resolving';
  try {
    await resolveLinks(seq);
  } catch (err) {
    if (seq === runSeq) topError.value = err instanceof Error ? err.message : String(err);
  }
  if (seq !== runSeq) return false;
  stage.value = 'ready';
  return true;
}

function resetExtFilter() {
  selectedExts.value = extOptions.value.map((option) => option.ext);
}

function resetNameFilterDefault() {
  nameFilterEnabled.value = true;
  nameFilterText.value = DEFAULT_FILENAME_BLOCK_TERMS_TEXT;
}

function setExtChecked(ext: string, checked: boolean) {
  if (checked) {
    if (!selectedExts.value.includes(ext)) selectedExts.value = selectedExts.value.concat(ext);
  } else {
    selectedExts.value = selectedExts.value.filter((value) => value !== ext);
  }
}

function selectAllExts() {
  selectedExts.value = extOptions.value.map((option) => option.ext);
}

function clearExts() {
  selectedExts.value = [];
}

function prepareEntries(list: BatchEntry[]) {
  entries.value = list;
  for (const entry of list) {
    entry.state = 'ok';
    entry.error = '';
    entry.link = '';
    entry.mediaLabel = '';
    entry.sendState = undefined;
    entry.sendError = undefined;
    entry.gid = undefined;
    entry.percent = 0;
    entry.speed = 0;
    entry.sentAt = undefined;
  }
  totalToResolve.value = list.length;
  resolvedCount.value = 0;
  sendSummary.value = '';
  activeTarget.value = null;
  queueNotice.value = '';
  queueMax.value = 0;
  queueDetectedMax.value = 0;
  runMode.value = sendQueueEnabled.value ? 'queue' : 'direct';
  dlActiveCount.value = 0;
  dlWaitingCount.value = 0;
}

/** 从筛选步骤进入发送列表：不提前取链，发送/导出时按需取 */
function goReady() {
  if (stage.value !== 'filter') return;
  const picked = allEntries.value.filter(
    (entry) => selectedExts.value.includes(entry.ext) && !blockedNameIdSet.value.has(entry.id),
  );
  if (!picked.length) return;
  prepareEntries(picked.slice());
  stage.value = 'ready';
}

function backToFilter() {
  if (sending.value) return;
  stage.value = 'filter';
  entries.value = [];
  sendSummary.value = '';
  activeTarget.value = null;
  queueNotice.value = '';
}

async function start() {
  const seq = ++runSeq;
  stage.value = 'scanning';
  topError.value = '';
  scanText.value = '';
  allEntries.value = [];
  entries.value = [];
  selectedExts.value = [];
  resolvedCount.value = 0;
  totalToResolve.value = 0;
  sendSummary.value = '';
  activeTarget.value = null;
  queueNotice.value = '';
  queueMax.value = 0;
  queueDetectedMax.value = 0;
  dlActiveCount.value = 0;
  dlWaitingCount.value = 0;
  cfgTestMsg.value = '';
  sourceMode.value = ui.downloadSource === 'proxy' && ui.proxyDownload ? 'proxy' : 'direct';
  void loadSiteUa();

  if (!props.files.length) {
    topError.value = '没有选中任何项目';
    stage.value = 'ready';
    return;
  }

  try {
    const scanned = await scanSelection(seq);
    if (seq !== runSeq) return;
    allEntries.value = scanned;
    if (!allEntries.value.length) {
      topError.value = '没有找到可获取链接的文件（空文件夹或不支持的项目）';
      stage.value = 'ready';
      return;
    }
    resetExtFilter();
    // 按清单找回时已由找回对话框确认过文件清单，跳过筛选直接发送。
    // 单个文件没有必要先选扩展名；文件夹 / 多选先展示筛选步骤。
    if (
      props.autoReady ||
      (scanned.length === 1 &&
        !props.files.some((file) => isFolder(file)) &&
        !blockedNameIdSet.value.has(scanned[0].id))
    ) {
      prepareEntries(scanned.slice());
      stage.value = 'ready';
    } else {
      stage.value = 'filter';
    }
  } catch (err) {
    if (seq !== runSeq) return;
    topError.value = err instanceof Error ? err.message : String(err);
    stage.value = 'ready';
  }
}

watch(
  () => props.show,
  (value) => {
    if (value) void start();
    else runSeq++;
  },
  { immediate: true },
);

watch([nameFilterEnabled, nameFilterText], () => {
  try {
    localStorage.setItem(
      NAME_FILTER_KEY,
      JSON.stringify({
        enabled: nameFilterEnabled.value,
        text: nameFilterText.value,
        termsVersion: NAME_FILTER_VERSION,
      }),
    );
  } catch {
    // localStorage 不可用时只对当前页面生效
  }
});

watch(sendQueueEnabled, (value) => {
  try {
    localStorage.setItem(SEND_QUEUE_KEY, serializeSendQueuePref(value));
  } catch {
    // localStorage 不可用时只对当前页面生效
  }
});

function onBeforeUnload(event: BeforeUnloadEvent) {
  if (!sending.value) return;
  event.preventDefault();
  event.returnValue = '';
}

onMounted(() => window.addEventListener('beforeunload', onBeforeUnload));
onBeforeUnmount(() => window.removeEventListener('beforeunload', onBeforeUnload));

function urlFor(entry: BatchEntry): string {
  if (!entry.link) return '';
  if (sourceMode.value === 'proxy') return absoluteLink(streamUrl(entry.link, entry.name));
  return absoluteLink(entry.link);
}

function tasksOf(list: BatchEntry[]): DownloaderTask[] {
  return list
    .map((entry) => ({
      url: urlFor(entry),
      name: entry.name,
      path: preservePath.value ? entry.path : entry.name,
    }))
    .filter((task) => Boolean(task.url));
}

function configFor(key: DownloaderKey): DownloaderConfig {
  const common = {
    userAgent: ui.downloaders.userAgent.trim(),
    threads: threadCountOf(ui.downloaders.threads),
  };
  if (key === 'gopeed') {
    return { ...common, url: ui.downloaders.gopeedUrl, token: ui.downloaders.gopeedToken, dir: ui.downloaders.gopeedDir.trim() };
  }
  if (key === 'aria2') {
    return { ...common, url: ui.downloaders.aria2Url, token: ui.downloaders.aria2Secret, dir: ui.downloaders.aria2Dir.trim() };
  }
  return { ...common, url: ui.downloaders.motrixUrl, token: ui.downloaders.motrixSecret, dir: ui.downloaders.motrixDir.trim() };
}

async function loadSiteUa() {
  if (siteUa.value) return;
  siteUa.value = await fetchPikPakUserAgent();
}

function onThreads(value: number | null) {
  ui.downloaders.threads = threadCountOf(value);
}

function onUserAgent(value: string) {
  ui.downloaders.userAgent = value;
}

/** 对话框内配置面板的读取 / 写入（直接改 ui store，自动持久化） */
const cfgCurrent = computed(() => configFor(cfgTarget.value));

function setCfgField(field: 'url' | 'token' | 'dir', value: string) {
  const d = ui.downloaders;
  if (cfgTarget.value === 'gopeed') {
    if (field === 'url') d.gopeedUrl = value;
    else if (field === 'token') d.gopeedToken = value;
    else d.gopeedDir = value;
  } else if (cfgTarget.value === 'aria2') {
    if (field === 'url') d.aria2Url = value;
    else if (field === 'token') d.aria2Secret = value;
    else d.aria2Dir = value;
  } else {
    if (field === 'url') d.motrixUrl = value;
    else if (field === 'token') d.motrixSecret = value;
    else d.motrixDir = value;
  }
  cfgTestMsg.value = '';
}

function onCfgUrl(value: string) {
  setCfgField('url', value);
}
function onCfgToken(value: string) {
  setCfgField('token', value);
}
function onCfgDir(value: string) {
  setCfgField('dir', value);
}

const cfgUrlPlaceholder = computed(() => {
  if (cfgTarget.value === 'gopeed') return 'http://127.0.0.1:9999';
  if (cfgTarget.value === 'aria2') return 'http://127.0.0.1:6800/jsonrpc';
  return 'http://127.0.0.1:16800/jsonrpc';
});

const cfgTokenLabel = computed(() =>
  cfgTarget.value === 'gopeed' ? 'Token（可留空）' : 'RPC 密钥（可留空）',
);

const cfgDirPlaceholder = computed(() =>
  cfgTarget.value === 'gopeed'
    ? '留空则自动读取 Gopeed 默认下载目录'
    : '留空则用下载器的默认下载目录',
);

const cfgHint = computed(() => {
  if (cfgTarget.value === 'gopeed') {
    return 'Gopeed v2：设置 → 高级 → API 开启；填写 API Token。保留目录结构时会用 Gopeed 的下载目录（或这里填的保存根目录）拼出子路径。';
  }
  if (cfgTarget.value === 'aria2') {
    return 'aria2：启动需带 --enable-rpc --rpc-allow-origin-all=true；若设了 --rpc-secret，把它填到 RPC 密钥。';
  }
  return 'Motrix：设置 → 高级设置 → RPC 查看端口和 RPC 密钥；默认端口 16800。';
});

function hostOf(raw: string): string {
  let value = raw.trim();
  if (!value) return '未配置';
  if (!/^https?:\/\//i.test(value)) value = 'http://' + value;
  try {
    return new URL(value).host;
  } catch {
    return value;
  }
}

const configSummary = computed(() =>
  CFG_KEYS.map((key) => DOWNLOADER_LABELS[key] + ' ' + hostOf(configFor(key).url)).join(' · '),
);

function selectCfgTarget(key: DownloaderKey) {
  cfgTarget.value = key;
  cfgTestMsg.value = '';
}

async function testCfg() {
  cfgTestLoading.value = true;
  cfgTestMsg.value = '';
  try {
    cfgTestOk.value = true;
    cfgTestMsg.value = await testDownloader(cfgTarget.value, configFor(cfgTarget.value));
  } catch (err) {
    cfgTestOk.value = false;
    cfgTestMsg.value = err instanceof Error ? err.message : String(err);
  } finally {
    cfgTestLoading.value = false;
  }
}

async function copyAll() {
  if (sending.value || busy.value || !entries.value.length) return;
  if (!(await resolveAllLinks())) return;
  const items = entries.value.filter((entry) => entry.link);
  if (!items.length) {
    message.error('没有可复制的链接');
    return;
  }
  const ok = await copyText(buildLinkList(tasksOf(items)));
  if (ok) message.success('已复制 ' + items.length + ' 条链接');
  else message.error('复制失败，请检查浏览器剪贴板权限');
  const missing = entries.value.length - items.length;
  if (missing > 0) message.warning('有 ' + missing + ' 个文件未取到链接');
}

async function exportIdm() {
  if (sending.value || busy.value || !entries.value.length) return;
  if (!(await resolveAllLinks())) return;
  const items = entries.value.filter((entry) => entry.link);
  if (!items.length) {
    message.error('没有可导出的链接');
    return;
  }
  downloadTextFile('idm-links.txt', buildLinkList(tasksOf(items)));
  message.success('已导出 ' + items.length + ' 条链接（IDM 从文本文件导入）');
  const missing = entries.value.length - items.length;
  if (missing > 0) message.warning('有 ' + missing + ' 个文件未取到链接');
}

function progressText(entry: BatchEntry): string {
  const head = entry.percent > 0 ? entry.percent.toFixed(0) + '%' : '下载中';
  return entry.speed > 0 ? head + ' · ' + formatBytes(entry.speed) + '/s' : head;
}

function sendLine(entry: BatchEntry): string {
  if (entry.sendState === 'queued') return '等待发送（轮到时再取最新链接）';
  if (entry.sendState === 'resolving') return '正在获取最新直链…';
  if (entry.sendState === 'waiting') return isDirectRun.value ? '已交给下载器，排队等待下载…' : '等待下载器槽位…';
  if (entry.sendState === 'downloading') return progressText(entry);
  if (entry.sendState === 'done') return '下载完成';
  if (entry.sendState === 'error') return entry.sendError || '发送失败';
  if (entry.state === 'error') return entry.error;
  if (entry.link) return '已解析链接';
  return '';
}

function entryBadge(entry: BatchEntry): { text: string; cls: string } {
  if (entry.sendState === 'queued') return { text: '排队中', cls: 'wait' };
  if (entry.sendState === 'resolving') return { text: '取链中', cls: 'wait' };
  if (entry.sendState === 'waiting') return { text: isDirectRun.value ? '下载器排队' : '等待中', cls: 'wait' };
  if (entry.sendState === 'downloading') {
    return { text: entry.percent > 0 ? Math.floor(entry.percent) + '%' : '下载中', cls: 'run' };
  }
  if (entry.sendState === 'done') return { text: '已完成', cls: 'ok' };
  if (entry.sendState === 'error') return { text: '失败', cls: 'bad' };
  if (entry.state === 'error') return { text: '失败', cls: 'bad' };
  if (entry.link) return { text: '已解析', cls: 'ok' };
  return { text: '待发送', cls: 'wait' };
}

function sleep(ms: number): Promise<void> {
  return new Promise((resolve) => window.setTimeout(resolve, ms));
}

function errorMessageOf(err: unknown): string {
  return err instanceof Error ? err.message : String(err);
}

function stopQueue() {
  if (!sending.value) return;
  queueStop = true;
  queueEndedByStop.value = true;
  queueNotice.value = '正在停止' + (isDirectRun.value ? '直接发送' : '队列') + '（已交给下载器的任务会继续下载）…';
}

function applyDownloaderPoll(snapshot: DownloaderPoll): void {
  const now = Date.now();
  for (const entry of entries.value) {
    if (!entry.gid) continue;
    const task = snapshot.tasks[entry.gid];
    if (!task) continue;
    if (task.phase === 'done') {
      entry.sendState = 'done';
      entry.percent = 100;
      entry.speed = 0;
      entry.sendError = '';
    } else if (task.phase === 'error') {
      entry.sendState = 'error';
      entry.speed = 0;
      entry.sendError = task.error || '下载器报告下载失败';
    } else if (task.phase === 'paused') {
      entry.sendState = 'error';
      entry.speed = 0;
      entry.sendError = task.error || '任务已暂停';
    } else if (task.phase === 'active') {
      entry.sendState = 'downloading';
      entry.percent = task.percent;
      entry.speed = task.speed;
    } else if (task.phase === 'waiting') {
      entry.sendState = 'waiting';
      entry.percent = task.percent;
      entry.speed = 0;
    } else if (task.phase === 'unknown') {
      if (entry.sentAt && now - entry.sentAt < POLL_GRACE_MS) continue;
      entry.sendState = 'error';
      entry.speed = 0;
      entry.sendError = task.error || '下载器里找不到该任务（可能被移除）';
    }
  }
}

function trackedGids(): string[] {
  // 只追踪还没结束的 gid：已经 done/error 的不要再每轮 tellStatus，否则 600 个文件会滚雪球。
  const gids: string[] = [];
  for (const entry of entries.value) {
    if (entry.gid && (entry.sendState === 'downloading' || entry.sendState === 'waiting')) gids.push(entry.gid);
  }
  return gids;
}

/**
 * 批量发送：由「发送队列」开关决定模式。
 * - 队列（开）：按下载器并发上限（封顶 5）与活跃/等待任务数只填满空闲槽位；
 *   每个文件轮到自己时才 file.detail 取最新直链并推送，有任务结束才补下一个，避免批量取链后过期。
 * - 直接发送（关）：不等空槽位，把当前待发送条目逐个取最新直链后全部交给下载器，由下载器自己排队；
 *   之后仍轮询进度 / 状态，停止只停尚未发送的条目。
 */
async function sendTo(key: DownloaderKey) {
  if (sending.value || busy.value) return;
  const seq = runSeq;
  const ready = readyEntries.value.slice();
  if (!ready.length) {
    message.warning('没有可发送的文件');
    return;
  }
  if (ready.every((entry) => entry.sendState === 'done')) {
    message.info('本轮发送已全部完成；如需重新下载，请点「重新筛选」后再进入列表');
    return;
  }

  // 锁定本轮模式：发送中开关已禁用，这里再快照一次避免异步期间变化。
  const directSend = !sendQueueEnabled.value;
  runMode.value = directSend ? 'direct' : 'queue';

  // 同一目标再次点击（例如停止后继续、或重试失败 / 未发送项）：保留已完成和仍在下载器里的任务，不重复推送。
  // 切换下载器或重新筛选后则整批重来。
  const resumeSameTarget = activeTarget.value === key && ready.some((entry) => entry.sendState !== undefined);

  activeTarget.value = key;
  sending.value = true;
  queueStop = false;
  queueEndedByStop.value = false;
  queueNotice.value = '';
  sendSummary.value = '';
  queueMax.value = 0;
  queueDetectedMax.value = 0;
  dlActiveCount.value = 0;
  dlWaitingCount.value = 0;

  const label = DOWNLOADER_LABELS[key];
  let config = configFor(key);

  // 请求 PikPak 直链时带上网站请求 PikPak API 的 UA（留空则自动读取 /api/health 的 user_agent）。
  if (!config.userAgent) {
    const autoUa = await fetchPikPakUserAgent();
    if (autoUa) config = { ...config, userAgent: autoUa };
  }

  // 发送前先探测下载器当前支持的参数 + 并发上限：
  // aria2/Motrix → max-concurrent-downloads + 默认 dir；Gopeed → maxRunning + protocolConfig.http 字段名。
  let maxConcurrent = 0;
  let detectedMaxConcurrent = 0;
  try {
    const probe = await probeDownloader(key, config);
    if (probe.optionNames) config = { ...config, supportedOptions: probe.optionNames };
    // 保留目录结构时：aria2/Motrix 的 out 只能是单个普通文件名，子目录要用绝对 dir 承载。
    // 没填保存根目录就用探测到的默认下载目录。
    if (preservePath.value && !config.dir && ready.some((entry) => entry.path.includes('/'))) {
      if (!probe.defaultDir) {
        throw new Error(label + ' 未返回默认下载目录，请在下载器配置里填写「保存根目录」');
      }
      config = { ...config, dir: probe.defaultDir };
    }
    detectedMaxConcurrent = probe.maxConcurrent;
    // 下载器设 3 就用 3；设 5 及以上前端队列最多用 5 个槽位（直接发送模式不使用槽位）。
    maxConcurrent = queueConcurrencyCap(probe.maxConcurrent);
  } catch (err) {
    const msg = errorMessageOf(err);
    sending.value = false;
    showConfig.value = true;
    sendSummary.value = '读取 ' + label + ' 配置失败：' + msg;
    message.error('读取 ' + label + ' 配置失败：' + msg);
    return;
  }
  if (runSeq !== seq) {
    sending.value = false;
    return;
  }
  queueMax.value = maxConcurrent;
  queueDetectedMax.value = detectedMaxConcurrent;

  // 探测成功后才改动队列状态：探测失败时保留上一轮状态，方便直接重试。
  for (const entry of ready) {
    if (resumeSameTarget && isSendSettledOrInFlight(entry)) continue;
    entry.sendState = 'queued';
    entry.sendError = undefined;
    entry.gid = undefined;
    entry.percent = 0;
    entry.speed = 0;
    entry.sentAt = undefined;
    entry.link = '';
    entry.mediaLabel = '';
    entry.state = 'ok';
    entry.error = '';
  }

  /** 为单个条目解析最新直链并推送给下载器；失败只标记该条目，不影响其余条目 */
  const dispatchEntry = async (entry: BatchEntry): Promise<void> => {
    entry.sendState = 'resolving';
    try {
      await resolveEntryLink(entry);
    } catch (err) {
      entry.sendState = 'error';
      entry.sendError = errorMessageOf(err);
      return;
    }
    if (queueStop || runSeq !== seq) return;
    try {
      entry.sendState = 'downloading';
      entry.percent = 0;
      entry.speed = 0;
      entry.sentAt = Date.now();
      const gid = await sendTaskToDownloader(key, config, {
        url: urlFor(entry),
        name: entry.name,
        path: preservePath.value ? entry.path : entry.name,
      });
      if (!gid) {
        entry.sendState = 'error';
        entry.sendError = label + ' 未返回任务 ID，无法跟踪下载进度';
      } else {
        entry.gid = gid;
        // 队列模式先乐观加一，下一轮 poll 会校正；直接发送不受槽位限制，不在这里计数。
        if (!directSend) dlActiveCount.value = Math.min(queueMax.value || maxConcurrent, dlActiveCount.value + 1);
      }
    } catch (err) {
      entry.sendState = 'error';
      entry.sendError = errorMessageOf(err);
    }
  };

  let pollFailures = 0;
  let fatal = '';
  try {
    while (!queueStop && runSeq === seq) {
      let snapshot: DownloaderPoll;
      try {
        snapshot = await pollDownloader(key, config, trackedGids(), maxConcurrent);
        pollFailures = 0;
        queueNotice.value = '';
      } catch (err) {
        pollFailures++;
        const reason = errorMessageOf(err);
        if (pollFailures >= POLL_RETRY_LIMIT) {
          fatal = reason;
          break;
        }
        queueNotice.value = '读取 ' + label + ' 状态失败，正在重试（' + pollFailures + '/' + POLL_RETRY_LIMIT + '）：' + reason;
        await sleep(POLL_INTERVAL);
        continue;
      }

      dlActiveCount.value = snapshot.activeCount;
      dlWaitingCount.value = snapshot.waitingCount;
      queueMax.value = snapshot.maxConcurrent;
      applyDownloaderPoll(snapshot);
      if (queueStop || runSeq !== seq) break;

      if (directSend) {
        // 直接发送：不等下载器空槽位，把本轮待发送的条目逐个解析最新直链后一次性全部交给下载器排队。
        const pending = selectSendableEntries(entries.value);
        for (const entry of pending) {
          if (queueStop || runSeq !== seq) break;
          await dispatchEntry(entry);
        }
      } else {
        // 队列模式：只占用真实空闲槽位（已按下载器 maxConcurrent、封顶 5 计算，其他来源的运行 / 等待任务也占位）。
        const free = snapshot.freeSlots;
        if (free > 0) {
          const startable = selectSendableEntries(entries.value).slice(0, free);
          for (const entry of startable) {
            if (queueStop || runSeq !== seq) break;
            await dispatchEntry(entry);
          }
        }
      }
      if (queueStop || runSeq !== seq) break;

      const stillWorking = entries.value.some(
        (entry) =>
          entry.sendState === 'queued' ||
          entry.sendState === 'resolving' ||
          entry.sendState === 'waiting' ||
          entry.sendState === 'downloading',
      );
      if (!stillWorking) break;
      await sleep(POLL_INTERVAL);
    }
  } finally {
    sending.value = false;
    queueNotice.value = '';
  }

  if (runSeq !== seq) return;

  // 队列中止 / 用户停止：未开始的还原为「待发送」；已交给下载器的任务继续在下载器里下载。
  if (queueStop || fatal) {
    for (const entry of entries.value) {
      if (entry.sendState === 'queued' || entry.sendState === 'resolving') {
        entry.sendState = undefined;
        entry.sendError = undefined;
      }
    }
  }

  const stats = queueStats.value;
  const unstarted = entries.value.filter((entry) => !entry.sendState).length;
  const continuing = stats.waiting + stats.downloading;
  const modeWord = directSend ? '直接发送' : '队列';
  if (fatal) {
    sendSummary.value =
      label + ' ' + modeWord + '已暂停：' + fatal + '（已完成 ' + stats.done + '，失败 ' + stats.failed +
      '，未开始 ' + unstarted + (continuing ? '，仍在下载 ' + continuing : '') + '；已发送任务仍在下载器中继续）';
    message.error(label + ' ' + modeWord + '已暂停：' + fatal);
    if (/连不上|HTTP|密钥|接口|地址/.test(fatal)) showConfig.value = true;
  } else if (queueStop) {
    sendSummary.value =
      label + ' ' + modeWord + '已停止：已完成 ' + stats.done + (stats.failed ? '，失败 ' + stats.failed : '') +
      (continuing ? '，停止时仍有 ' + continuing + ' 个在下载器里继续' : '') + '，未开始 ' + unstarted;
    message.warning('已停止 ' + label + ' ' + modeWord);
  } else if (stats.failed === 0) {
    sendSummary.value = label + ' ' + modeWord + '完成：成功 ' + stats.done + ' 个';
    message.success(directSend ? '直接发送完成：' + stats.done + ' 个已下载完成' : '已全部发送并下载完成：' + stats.done + ' 个');
  } else if (stats.done === 0) {
    sendSummary.value = label + ' ' + modeWord + '结束：成功 0 个，失败 ' + stats.failed + ' 个';
    message.error(label + ' ' + modeWord + '失败：' + (entries.value.find((entry) => entry.sendState === 'error')?.sendError || '未知错误'));
  } else {
    sendSummary.value = label + ' ' + modeWord + '结束：成功 ' + stats.done + ' 个，失败 ' + stats.failed + ' 个';
    message.warning(label + '：成功 ' + stats.done + ' 个，失败 ' + stats.failed + ' 个');
  }
}

function goSettings() {
  if (sending.value) return;
  emit('update:show', false);
  void router.push({ name: 'settings', query: { focus: 'downloaders' } });
}
</script>

<template>
  <n-modal
    :show="show"
    preset="card"
    :bordered="false"
    class="bt-modal"
    :style="{ width: 'min(760px, 96vw)' }"
    :mask-closable="!sending"
    :closable="!sending"
    :close-on-esc="!sending"
    @update:show="emit('update:show', $event)"
  >
    <template #header>
      <div class="bt-head">
        <span class="bt-head-title">批量获取与发送</span>
        <span class="bt-head-sub">已选 {{ files.length }} 项</span>
      </div>
    </template>

    <div class="bt-body">
      <div class="bt-topbar">
        <n-button size="tiny" secondary @click="showConfig = !showConfig">
          {{ showConfig ? '收起下载器配置' : '下载器配置（地址 / Token / 保存目录）' }}
        </n-button>
        <span class="bt-topbar-summary" :title="configSummary">{{ configSummary }}</span>
      </div>

      <div v-if="showConfig" class="bt-config">
        <div class="bt-cfg-tabs">
          <button
            v-for="key in CFG_KEYS"
            :key="key"
            type="button"
            class="bt-cfg-tab"
            :class="{ 'bt-cfg-tab--active': cfgTarget === key }"
            @click="selectCfgTarget(key)"
          >
            {{ DOWNLOADER_LABELS[key] }}
          </button>
        </div>
        <div class="bt-cfg-grid">
          <label class="bt-cfg-field">
            <span>接口地址</span>
            <n-input
              size="small"
              :value="cfgCurrent.url"
              :placeholder="cfgUrlPlaceholder"
              @update:value="onCfgUrl"
            />
          </label>
          <label class="bt-cfg-field">
            <span>{{ cfgTokenLabel }}</span>
            <n-input
              size="small"
              type="password"
              show-password-on="click"
              :value="cfgCurrent.token"
              placeholder="没有可留空"
              @update:value="onCfgToken"
            />
          </label>
          <label class="bt-cfg-field">
            <span>保存根目录（可选）</span>
            <n-input
              size="small"
              :value="cfgCurrent.dir"
              :placeholder="cfgDirPlaceholder"
              @update:value="onCfgDir"
            />
          </label>
          <label class="bt-cfg-field">
            <span>下载线程数（默认 64）</span>
            <n-input-number
              size="small"
              :value="ui.downloaders.threads"
              :min="1"
              :max="256"
              :step="1"
              @update:value="onThreads"
            />
          </label>
          <label class="bt-cfg-field">
            <span>下载 User-Agent（留空 = 自动用本站 PikPak UA）</span>
            <n-input
              size="small"
              :value="ui.downloaders.userAgent"
              :placeholder="siteUa ? '自动：' + siteUa : '留空自动读取本站 UA'"
              @update:value="onUserAgent"
            />
          </label>
        </div>
        <div class="bt-cfg-actions">
          <n-button size="small" :loading="cfgTestLoading" @click="testCfg">测试连接</n-button>
          <span v-if="cfgTestMsg" class="bt-cfg-msg" :class="cfgTestOk ? 'bt-cfg-msg--ok' : 'bt-cfg-msg--bad'">{{ cfgTestMsg }}</span>
          <span class="grow" />
          <span class="bt-cfg-save">修改自动保存在本浏览器</span>
        </div>
        <p class="bt-cfg-hint">{{ cfgHint }}</p>
        <p class="bt-cfg-hint">当前站点 PikPak API UA：{{ siteUa || '读取中…' }}。下载 UA 留空时，发送会自动带上这个 UA（Gopeed 写 req.extra.header，aria2/Motrix 写 user-agent）。下载线程数会写进 Gopeed connections、aria2/Motrix split + max-connection-per-server。发送前会先探测下载器支持的参数（aria2/Motrix：aria2.getGlobalOption；Gopeed：/api/v1/config 的 protocolConfig.http），不支持或已失效的选项会自动跳过。</p>
        <p class="bt-cfg-hint">地址不限于本机：可填局域网或公网地址（由当前浏览器直接访问；HTTPS 页面访问公网 http 地址会被浏览器拦截）。</p>
      </div>

      <div v-if="busy" class="bt-busy">
        <n-spin size="small" />
        <div class="bt-busy-main">
          <div class="bt-busy-text">{{ stageVerb }}</div>
          <div v-if="stage === 'resolving'" class="bt-progress"><i :style="{ width: percentage + '%' }" /></div>
          <div class="bt-busy-sub">{{ busyDetail }}</div>
        </div>
      </div>

      <n-alert v-if="topError" type="warning" :bordered="false">{{ topError }}</n-alert>

      <template v-if="stage === 'filter'">
        <div class="bt-filter">
          <div class="bt-filter-title">
            共找到 <b>{{ allEntries.length }}</b> 个文件。勾选要处理的文件类型：
          </div>
          <div class="bt-exts">
            <n-checkbox
              v-for="option in extOptions"
              :key="option.ext || 'none'"
              :checked="selectedExts.includes(option.ext)"
              @update:checked="(checked: boolean) => setExtChecked(option.ext, checked)"
            >
              {{ option.label }}<span class="bt-ext-count">{{ option.count }}</span>
            </n-checkbox>
          </div>
          <div class="bt-name-filter">
            <div class="bt-name-filter-head">
              <n-checkbox v-model:checked="nameFilterEnabled">按文件名屏蔽词剔除</n-checkbox>
              <span class="bt-name-filter-count">
                <template v-if="nameFilterEnabled">已剔除 <b>{{ blockedByNameCount }}</b> 个</template>
                <template v-else>已关闭（不过滤）</template>
              </span>
              <span class="grow" />
              <n-button size="tiny" quaternary type="primary" @click="resetNameFilterDefault">恢复示例词</n-button>
            </div>
            <n-input
              v-if="nameFilterEnabled"
              v-model:value="nameFilterText"
              type="textarea"
              size="small"
              :autosize="{ minRows: 3, maxRows: 6 }"
              placeholder="每行一个屏蔽词，例如：社区最新情报"
            />
            <p class="bt-filter-hint">
              匹配忽略空格、标点、数字和夹在中文里的字母，并把常见繁体折算为简体：所以「社 區 最 新 情 報」也能命中「社区最新情报」。文件名里夹带的域名也会自动识别并剔除（如「x u u 6 2 . c o m.mp4」「…uuc82.com_2.mp4」）。仅从本次发送 / 复制 / 导出列表中剔除，不会删除 PikPak 网盘文件。
            </p>
            <details v-if="nameFilterEnabled && blockedNameMatches.length" class="bt-blocked">
              <summary>已按文件名剔除 {{ blockedNameMatches.length }} 个（点开查看）</summary>
              <ul class="bt-blocked-list">
                <li v-for="item in blockedNameMatches" :key="item.entry.id">
                  <span class="bt-blocked-name">{{ item.entry.path }}</span>
                  <span class="bt-blocked-term">命中：{{ item.term }}</span>
                </li>
              </ul>
            </details>
          </div>
          <div class="bt-filter-actions">
            <n-button size="tiny" quaternary type="primary" @click="selectAllExts">全选</n-button>
            <n-button size="tiny" quaternary @click="clearExts">清空</n-button>
            <span class="grow" />
            <span class="bt-filter-count">将处理 <b>{{ filteredCount }}</b> 个文件</span>
            <n-button size="small" type="primary" :disabled="!filteredCount" @click="goReady">下一步：进入列表</n-button>
          </div>
          <p class="bt-filter-hint">进入列表时不会马上取全部直链：发送时按所选模式逐个获取最新链接（队列＝按下载器并发补位；直接发送＝逐个取链后一次性交给下载器排队）；只有点「复制链接 / 导出 IDM 列表」时才批量解析。</p>
        </div>
      </template>

      <template v-if="stage === 'ready' && entries.length">
        <div class="bt-summary">
          <span>共 <b>{{ entries.length }}</b> 个文件</span>
          <span class="bt-summary-ok" v-if="linkOkCount">已解析 {{ linkOkCount }}</span>
          <span v-if="linkFailCount" class="bt-summary-bad">解析失败 {{ linkFailCount }}</span>
          <span v-if="allEntries.length !== entries.length" class="bt-summary-filter">已筛选（共 {{ allEntries.length }} 个<template v-if="blockedByNameCount">，文件名剔除 {{ blockedByNameCount }} 个</template>）</span>
          <span class="grow" />
          <n-button size="tiny" quaternary type="primary" :disabled="sending" @click="backToFilter">重新筛选</n-button>
          <span class="bt-source-label">链接形式</span>
          <n-radio-group v-model:value="sourceMode" size="small" :disabled="sending">
            <n-radio-button value="direct">域名直链</n-radio-button>
            <n-radio-button value="proxy" :disabled="!ui.proxyDownload">本站代理</n-radio-button>
          </n-radio-group>
        </div>

        <div class="bt-path-row">
          <n-checkbox v-model:checked="preservePath" :disabled="sending">发送时保留目录结构</n-checkbox>
          <span class="bt-path-hint">
            按所选目录的相对路径保存，例如 电影/子目录/影片.mp4；关闭则全部平铺为文件名。只影响下载器发送，不影响复制链接 / IDM 导出。
          </span>
        </div>

        <div class="bt-mode-row">
          <span class="bt-mode-label">发送队列</span>
          <n-switch
            v-model:value="sendQueueEnabled"
            size="small"
            :disabled="sending"
            aria-label="发送队列开关"
          />
          <span class="bt-mode-state">
            {{ sendQueueEnabled ? '开 · 队列补位' : '关 · 直接发送全部' }}
          </span>
          <span class="bt-mode-hint">
            <template v-if="sendQueueEnabled">
              按下载器并发上限（最多 5 个槽位）逐个补位：每完成一个，才为下一个文件取最新直链并推送。
            </template>
            <template v-else>
              不等空槽位：逐个取最新直链后把当前待发送的全部交给下载器，由下载器按自己的同时下载任务数排队。
            </template>
            发送中不可切换，选择保存在本浏览器。
          </span>
        </div>

        <div v-if="sending || hasQueueState" class="bt-queue">
          <div class="bt-queue-main">
            <div class="bt-queue-head">
              <span class="bt-queue-title">{{ targetLabel ? targetLabel + ' ' : '' }}{{ queueStatusTitle }}</span>
              <span v-if="isDirectRun" class="bt-queue-dl">
                下载器：运行 {{ dlActiveCount }}<template v-if="dlWaitingCount"> · 排队 {{ dlWaitingCount }}</template>（直接发送，不受 5 个槽位限制）
              </span>
              <span v-else class="bt-queue-dl">
                下载器：运行 {{ dlActiveCount }} / 队列上限 {{ queueMax || '—' }}<template v-if="queueMax && queueDetectedMax > queueMax">（下载器设置 {{ queueDetectedMax }}，封顶 5）</template><template v-if="dlWaitingCount"> · 等待 {{ dlWaitingCount }}</template>
              </span>
            </div>
            <div class="bt-queue-stats">
              <span>已完成 <b>{{ queueStats.done }}</b></span>
              <span>下载中 <b>{{ queueStats.downloading }}</b></span>
              <span v-if="queueStats.waiting">{{ isDirectRun ? '下载器排队' : '等待槽位' }} <b>{{ queueStats.waiting }}</b></span>
              <span>{{ isDirectRun ? '待发送' : '排队' }} <b>{{ queueStats.queued + queueStats.resolving }}</b></span>
              <span v-if="queueStats.failed" class="bt-queue-failed">失败 <b>{{ queueStats.failed }}</b></span>
              <span>总进度 <b>{{ queueProgress }}%</b></span>
            </div>
            <div class="bt-progress bt-queue-progress"><i :style="{ width: queueProgress + '%' }" /></div>
            <div v-if="sending && isDirectRun" class="bt-queue-hint bt-queue-hint--info">
              直接发送：{{ dlWaitingCount ? '已交给下载器的任务由下载器自行排队（当前排队 ' + dlWaitingCount + ' 个）' : '已交给下载器的任务由下载器自行排队' }}；本页只轮询进度，不再等空槽位。停止只停尚未发送的条目，已交给下载器的任务会继续下载。
            </div>
            <div v-else-if="sending && dlWaitingCount" class="bt-queue-hint">
              下载器里已有 {{ dlWaitingCount }} 个等待任务占用并发；老版本批量推送残留的排队任务会先占位，建议先在下载器里清理旧任务。
            </div>
          </div>
          <n-button v-if="sending" size="tiny" secondary @click="stopQueue">停止{{ isDirectRun ? '直接发送' : '队列' }}</n-button>
        </div>
        <n-alert v-if="queueNotice" type="warning" :bordered="false">{{ queueNotice }}</n-alert>

        <div class="bt-list">
          <div
            v-for="entry in entries"
            :key="entry.id"
            class="bt-row"
            :class="{ 'bt-row--bad': entry.state === 'error' || entry.sendState === 'error' }"
          >
            <div class="bt-row-main">
              <div class="bt-row-name" :title="entry.path">{{ entry.path }}</div>
              <div class="bt-row-meta">
                <span class="mono">{{ formatBytes(entry.size) }}</span>
                <span v-if="entry.mediaLabel" class="bt-media" :title="'已选媒体：' + entry.mediaLabel">{{ entry.mediaLabel }}</span>
                <span v-if="entry.state === 'error'" class="bt-err" :title="entry.error">{{ entry.error }}</span>
                <span v-else-if="entry.sendState === 'error'" class="bt-err" :title="entry.sendError || ''">
                  {{ entry.sendError || '发送失败' }}
                </span>
                <span
                  v-else-if="entry.sendState"
                  class="bt-send"
                  :class="'bt-send--' + entry.sendState"
                >
                  {{ sendLine(entry) }}
                </span>
              </div>
              <div v-if="entry.sendState === 'downloading'" class="bt-row-progress">
                <i :style="{ width: entry.percent + '%' }" />
              </div>
            </div>
            <span class="bt-badge" :class="'bt-badge--' + entryBadge(entry).cls">{{ entryBadge(entry).text }}</span>
          </div>
        </div>

        <div v-if="sendSummary" class="bt-send-summary">{{ sendSummary }}</div>

        <div class="bt-help">
          <p>
            <b>IDM：</b>点「导出 IDM 列表」得到 idm-links.txt 后，在 IDM 打开 任务 → 导入 → 从文本文件导入…，
            选择该文件即可；也可以「复制链接」后用 任务 → 从剪贴板中添加批量下载。这两个按钮会先重新解析全部直链（列表上方有进度）再复制 / 导出。
          </p>
          <p>
            <b>发送队列（开关默认开，选择保存在本浏览器，发送中不可切换）：</b>
            开＝前端队列按下载器并发补位——发送前读取下载器并发上限（aria2/Motrix：max-concurrent-downloads；Gopeed：maxRunning）和当前运行 / 等待任务数，队列并发取 min(下载器上限, 5) 且至少 1：下载器设 3 就用 3，设 5 及以上最多用 5。只填满空闲槽位，每完成一个才会为下一个文件重新取最新直链并推送，不会提前把整批链接塞进下载器排队；下载器里已有的运行 / 等待任务（含旧版残留）仍会占住并发，请先在下载器里清理。
          </p>
          <p>
            <b>直接发送（关闭「发送队列」）：</b>不再等下载器空槽位，把当前待发送的条目逐个解析最新直链后一次性全部交给下载器，由下载器按它自己的「同时下载任务数」排队；直接发送不受前端 5 个槽位限制。本页仍会轮询更新进度 / 状态，停止只会停掉尚未发送的条目，已交给下载器的任务继续下载；已完成或已在下载的 gid 不会重复发送。请保持本页面打开（关闭 / 刷新会停止取链与补位，已交给下载器的任务继续下载）。
          </p>
          <p>
            <b>选链：</b>每次取链都会读取 file.detail，优先使用 medias 里最优的媒体链接（原画优先，其次分辨率 / 码率，编码器偏好 H.264 → HEVC → AV1 → VP9）；没有 medias 时退回 links / web_content_link。
          </p>
          <p>
            <b>Gopeed / aria2 / Motrix：</b>点上方「下载器配置」即可填接口地址 / Token / 保存根目录（也可去
            <a class="bt-link" @click="goSettings">设置 → 下载器</a>）；地址可以是本机、局域网或公网，改完可点「测试连接」。
            Chrome 首次发送会询问「允许访问本地网络」，请点允许。
          </p>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="bt-footer">
        <div class="bt-footer-group">
          <span class="bt-footer-label">IDM / 链接</span>
          <n-button size="small" :disabled="!readyEntries.length || busy || sending" @click="copyAll">复制链接</n-button>
          <n-button size="small" :disabled="!readyEntries.length || busy || sending" @click="exportIdm">导出 IDM 列表</n-button>
        </div>
        <div class="bt-footer-group">
          <span class="bt-footer-label">发送到</span>
          <n-button
            size="small"
            type="primary"
            :secondary="activeTarget !== 'gopeed'"
            :loading="sending && activeTarget === 'gopeed'"
            :disabled="!readyEntries.length || busy || sending"
            @click="sendTo('gopeed')"
          >
            Gopeed
          </n-button>
          <n-button
            size="small"
            type="primary"
            :secondary="activeTarget !== 'aria2'"
            :loading="sending && activeTarget === 'aria2'"
            :disabled="!readyEntries.length || busy || sending"
            @click="sendTo('aria2')"
          >
            aria2
          </n-button>
          <n-button
            size="small"
            type="primary"
            :secondary="activeTarget !== 'motrix'"
            :loading="sending && activeTarget === 'motrix'"
            :disabled="!readyEntries.length || busy || sending"
            @click="sendTo('motrix')"
          >
            Motrix
          </n-button>
        </div>
      </div>
    </template>
  </n-modal>
</template>

<style scoped lang="scss">
.bt-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.bt-head-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--app-text);
}

.bt-head-sub {
  font-size: 11.5px;
  color: var(--app-text-3);
}

.bt-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
  min-height: 180px;
}

.bt-busy {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 22px 4px;
}

.bt-busy-main {
  flex: 1 1 auto;
  min-width: 0;
}

.bt-busy-text {
  font-size: 13px;
  color: var(--app-text);
}

.bt-busy-sub {
  margin-top: 5px;
  font-size: 11.5px;
  color: var(--app-text-3);
}

.bt-progress {
  height: 4px;
  margin-top: 8px;
  border-radius: 999px;
  background: var(--app-hover);
  overflow: hidden;
}

.bt-progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--app-brand);
  transition: width 0.18s ease;
}

.bt-summary {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 12px;
  font-size: 12px;
  color: var(--app-text-2);
}

.bt-summary b {
  font-weight: 600;
  color: var(--app-text);
}

.bt-summary-ok {
  color: var(--app-success, #18a058);
}

.bt-summary-bad {
  color: var(--app-error, #d03050);
}

.bt-source-label {
  color: var(--app-text-3);
  font-size: 11.5px;
}

.bt-topbar {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px 10px;
}

.bt-topbar-summary {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 11.5px;
  color: var(--app-text-3);
}

.bt-config {
  display: flex;
  flex-direction: column;
  gap: 8px;
  padding: 10px 12px;
  border: 1px solid var(--app-border);
  border-radius: 8px;
  background: var(--app-surface-muted);
}

.bt-cfg-tabs {
  display: flex;
  gap: 4px;
}

.bt-cfg-tab {
  padding: 3px 12px;
  border: 1px solid var(--app-border);
  border-radius: 999px;
  background: transparent;
  color: var(--app-text-2);
  font-size: 12px;
  cursor: pointer;
}

.bt-cfg-tab--active {
  border-color: var(--app-brand);
  background: var(--app-brand);
  color: #fff;
}

.bt-cfg-grid {
  display: grid;
  grid-template-columns: 1fr 1fr;
  gap: 8px 12px;
}

.bt-cfg-field {
  display: flex;
  flex-direction: column;
  gap: 3px;
  font-size: 11.5px;
  color: var(--app-text-3);
}

.bt-cfg-field:first-child {
  grid-column: 1 / -1;
}

.bt-cfg-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.bt-cfg-msg {
  font-size: 11.5px;
}

.bt-cfg-msg--ok {
  color: var(--app-success, #18a058);
}

.bt-cfg-msg--bad {
  color: var(--app-error, #d03050);
}

.bt-cfg-save {
  font-size: 11px;
  color: var(--app-text-3);
}

.bt-cfg-hint {
  margin: 0;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--app-text-2);
}

.bt-filter {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 2px 0;
}

.bt-filter-title {
  font-size: 12.5px;
  line-height: 1.6;
  color: var(--app-text-2);
}

.bt-filter-title b {
  color: var(--app-text);
}

.bt-exts {
  display: flex;
  flex-wrap: wrap;
  gap: 4px 14px;
  max-height: 150px;
  overflow: auto;
  padding: 8px 10px;
  border: 1px solid var(--app-border);
  border-radius: 8px;
  background: var(--app-surface-muted);
}

.bt-ext-count {
  margin-left: 5px;
  font-size: 11px;
  color: var(--app-text-3);
}

.bt-filter-actions {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.bt-filter-count {
  font-size: 12px;
  color: var(--app-text-2);
}

.bt-filter-count b {
  color: var(--app-text);
}

.bt-filter-hint {
  margin: 0;
  font-size: 11.5px;
  color: var(--app-text-3);
}

.bt-name-filter {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 8px 10px;
  border: 1px solid var(--app-border);
  border-radius: 8px;
  background: var(--app-surface-muted);
}

.bt-name-filter-head {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px 10px;
}

.bt-name-filter-count {
  font-size: 11.5px;
  color: var(--app-text-3);
}

.bt-name-filter-count b {
  color: var(--app-text);
}

.bt-blocked {
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--app-text-2);
}

.bt-blocked summary {
  cursor: pointer;
  color: var(--app-text-2);
  user-select: none;
}

.bt-blocked-list {
  margin: 6px 0 0;
  padding: 0 0 0 16px;
  max-height: 120px;
  overflow: auto;
}

.bt-blocked-name {
  word-break: break-all;
}

.bt-blocked-term {
  margin-left: 6px;
  color: var(--app-text-3);
  white-space: nowrap;
}

.bt-summary-filter {
  font-size: 11px;
  color: var(--app-text-3);
}

.bt-path-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 12px;
  color: var(--app-text-2);
}

.bt-path-hint {
  flex: 1 1 240px;
  min-width: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--app-text-3);
}

.bt-mode-row {
  display: flex;
  flex-wrap: wrap;
  align-items: center;
  gap: 4px 10px;
  padding: 7px 10px;
  border: 1px solid var(--app-border);
  border-radius: 8px;
  background: var(--app-surface-muted);
  color: var(--app-text-2);
}

.bt-mode-label {
  font-size: 12px;
  font-weight: 600;
  color: var(--app-text);
}

.bt-mode-state {
  font-size: 11.5px;
  font-weight: 600;
  color: var(--app-brand);
  white-space: nowrap;
}

.bt-mode-hint {
  flex: 1 1 300px;
  min-width: 0;
  font-size: 11.5px;
  line-height: 1.5;
  color: var(--app-text-3);
}

.bt-list {
  max-height: 290px;
  overflow-y: auto;
  border: 1px solid var(--app-border);
  border-radius: 8px;
  background: var(--app-surface-muted);
}

.bt-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 7px 10px;
  border-bottom: 1px solid var(--app-border-soft);
}

.bt-row:last-child {
  border-bottom: 0;
}

.bt-row--bad {
  background: color-mix(in srgb, var(--app-error, #d03050) 5%, transparent);
}

.bt-row-main {
  flex: 1 1 auto;
  min-width: 0;
}

.bt-row-name {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
  color: var(--app-text);
}

.bt-row-meta {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
  margin-top: 2px;
  font-size: 11px;
  color: var(--app-text-3);
}

.bt-row-meta .mono {
  flex: none;
}

.bt-media {
  flex: none;
  padding: 0 6px;
  border-radius: 4px;
  background: var(--app-hover);
  color: var(--app-text-2);
  line-height: 1.6;
  white-space: nowrap;
}

.bt-row-progress {
  height: 3px;
  margin-top: 5px;
  border-radius: 999px;
  background: var(--app-hover);
  overflow: hidden;
}

.bt-row-progress i {
  display: block;
  height: 100%;
  border-radius: inherit;
  background: var(--app-brand);
  transition: width 0.25s ease;
}

.bt-err {
  color: var(--app-error, #d03050);
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bt-send {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.bt-send--queued,
.bt-send--resolving,
.bt-send--waiting {
  color: var(--app-text-2);
}

.bt-send--downloading {
  color: var(--app-brand);
}

.bt-send--done {
  color: var(--app-success, #18a058);
}

.bt-send--error {
  color: var(--app-error, #d03050);
}

.bt-badge {
  flex: none;
  padding: 1px 7px;
  border-radius: 999px;
  font-size: 10.5px;
  line-height: 1.6;
}

.bt-badge--ok {
  color: var(--app-success, #18a058);
  background: color-mix(in srgb, var(--app-success, #18a058) 12%, transparent);
}

.bt-badge--bad {
  color: var(--app-error, #d03050);
  background: color-mix(in srgb, var(--app-error, #d03050) 12%, transparent);
}

.bt-badge--wait {
  color: var(--app-text-2);
  background: var(--app-hover);
}

.bt-badge--run {
  color: var(--app-brand);
  background: color-mix(in srgb, var(--app-brand) 12%, transparent);
}

.bt-queue {
  display: flex;
  align-items: flex-start;
  gap: 10px;
  padding: 9px 11px;
  border: 1px solid var(--app-border);
  border-radius: 8px;
  background: var(--app-surface-muted);
}

.bt-queue-main {
  flex: 1 1 auto;
  min-width: 0;
}

.bt-queue-head {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 3px 10px;
  font-size: 12px;
}

.bt-queue-title {
  font-weight: 600;
  color: var(--app-text);
}

.bt-queue-dl {
  font-size: 11.5px;
  color: var(--app-text-2);
}

.bt-queue-hint {
  margin-top: 5px;
  font-size: 11px;
  line-height: 1.5;
  color: var(--app-warning, #d98a00);
}

.bt-queue-hint--info {
  color: var(--app-text-2);
}

.bt-queue-stats {
  display: flex;
  flex-wrap: wrap;
  gap: 2px 12px;
  margin-top: 4px;
  font-size: 11.5px;
  color: var(--app-text-2);
}

.bt-queue-stats b {
  font-weight: 600;
  color: var(--app-text);
}

.bt-queue-failed,
.bt-queue-failed b {
  color: var(--app-error, #d03050);
}

.bt-queue-progress {
  margin-top: 6px;
}

.bt-send-summary {
  font-size: 12px;
  color: var(--app-text-2);
}

.bt-help {
  padding: 8px 10px;
  border-radius: 8px;
  background: var(--app-hover);
  color: var(--app-text-2);
  font-size: 11.5px;
  line-height: 1.75;
}

.bt-help p {
  margin: 0;
}

.bt-help p + p {
  margin-top: 4px;
}

.bt-link {
  color: var(--app-brand);
  cursor: pointer;
}

.bt-footer {
  display: flex;
  align-items: center;
  justify-content: space-between;
  flex-wrap: wrap;
  gap: 8px 14px;
}

.bt-footer-group {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 6px;
}

.bt-footer-label {
  color: var(--app-text-3);
  font-size: 11.5px;
}

@media (max-width: 720px) {
  .bt-cfg-grid {
    grid-template-columns: 1fr;
  }

  .bt-cfg-field:first-child {
    grid-column: auto;
  }

  .bt-cfg-tabs {
    flex-wrap: wrap;
  }

  .bt-list {
    max-height: 38vh;
  }

  .bt-summary {
    gap: 6px 8px;
  }

  .bt-footer {
    flex-direction: column;
    align-items: flex-start;
  }
}
</style>
