<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { NAlert, NButton, NCheckbox, NInput, NInputNumber, NModal, NRadioButton, NRadioGroup, NSpin, useMessage } from 'naive-ui';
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
  probeDownloader,
  sendTaskToDownloader,
  testDownloader,
  threadCountOf,
  type DownloaderConfig,
  type DownloaderTask,
} from '@/utils/downloaders';

/**
 * 批量获取 / 批量发送：
 * 1) 选中的文件直接取直链；选中的文件夹递归展开成文件；
 * 2) 没有现成直链的用 file.detail 逐条补充（并发 4）；
 * 3) 结果可复制成 IDM 文本列表、导出 .txt，也可直接发送给 Gopeed / aria2 / Motrix。
 */
const props = defineProps<{ show: boolean; files: PikPakFile[] }>();
const emit = defineEmits<{ (event: 'update:show', value: boolean): void }>();

const router = useRouter();
const message = useMessage();
const ui = useUiStore();

type LinkMode = 'direct' | 'proxy';
type RecordStage = 'scanning' | 'filter' | 'resolving' | 'ready';
type SendState = 'pending' | 'ok' | 'error';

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
}

const MAX_FILES = 1000;
const RESOLVE_CONCURRENCY = 4;
const SEND_CONCURRENCY = 3;

const CFG_KEYS: DownloaderKey[] = ['gopeed', 'aria2', 'motrix'];

const stage = ref<RecordStage>('scanning');
/** 扫描得到的全部文件（扩展名筛选的来源） */
const allEntries = ref<BatchEntry[]>([]);
/** 当前实际要解析 / 已解析的文件（按扩展名筛选后的子集） */
const entries = ref<BatchEntry[]>([]);
const selectedExts = ref<string[]>([]);
const preservePath = ref(true);
const topError = ref('');
const scanText = ref('');
const resolvedCount = ref(0);
const totalToResolve = ref(0);
const truncated = ref(false);
const sourceMode = ref<LinkMode>('direct');
const sending = ref(false);
const activeTarget = ref<DownloaderKey | null>(null);
const sendSummary = ref('');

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
const readyEntries = computed(() =>
  stage.value === 'ready' ? entries.value.filter((entry) => entry.state === 'ok' && entry.link) : [],
);
const okCount = computed(() => entries.value.filter((entry) => entry.state === 'ok').length);
const failedCount = computed(() => entries.value.length - okCount.value);
const targetLabel = computed(() => (activeTarget.value ? DOWNLOADER_LABELS[activeTarget.value] : ''));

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

const filteredCount = computed(() =>
  allEntries.value.filter((entry) => selectedExts.value.includes(entry.ext)).length,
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
  return {
    id: file.id,
    name: file.name,
    path,
    ext: extOf(file.name),
    size: Number(file.size || 0),
    file,
    link: '',
    mediaLabel: '',
    state: 'ok',
    error: '',
  };
}

async function scanSelection(seq: number): Promise<{ files: BatchEntry[]; truncated: boolean }> {
  const files: BatchEntry[] = [];
  const queue: Array<{ file: PikPakFile; path: string }> = props.files.map((file) => ({ file, path: file.name }));
  let wasTruncated = false;
  let folderCount = 0;
  let cursor = 0;

  while (cursor < queue.length) {
    if (seq !== runSeq) return { files, truncated: wasTruncated };
    const current = queue[cursor++];
    if (!isFolder(current.file)) {
      if (files.length < MAX_FILES) files.push(makeEntry(current.file, current.path));
      else wasTruncated = true;
      continue;
    }

    folderCount++;
    let pageToken = '';
    let pages = 0;
    do {
      const result = await api.listFiles({
        parent_id: current.file.id,
        page_size: 200,
        page_token: pageToken || undefined,
      });
      if (seq !== runSeq) return { files, truncated: wasTruncated };
      for (const child of result.files) {
        const childPath = current.path + '/' + child.name;
        if (isFolder(child)) {
          queue.push({ file: child, path: childPath });
        } else if (files.length < MAX_FILES) {
          files.push(makeEntry(child, childPath));
        } else {
          wasTruncated = true;
        }
      }
      pageToken = result.next_page_token || '';
      pages++;
    } while (pageToken && pages < 30);

    scanText.value = '已展开 ' + folderCount + ' 个文件夹，找到 ' + files.length + ' 个文件…';
  }
  return { files, truncated: wasTruncated };
}

async function resolveLinks(seq: number): Promise<void> {
  let cursor = 0;
  resolvedCount.value = 0;
  const worker = async () => {
    while (cursor < entries.value.length) {
      if (seq !== runSeq) return;
      const entry = entries.value[cursor++];
      try {
        // 发送/下载优先用 file.detail 的 medias：原画优先，再按画质与编码器挑最优版本。
        // web_content_link 可能是限速的预览链，只在没有 medias / links 时兜底。
        let picked = pickDownloadLink(entry.file);
        if (!picked || picked.source !== 'medias') {
          try {
            const detail = await api.fileDetail(entry.id);
            picked = pickDownloadLink(detail) || picked;
          } catch (err) {
            // 详情失败时退回列表里已有的链接，不把整条判失败
            if (!picked) throw err;
          }
        }
        const link = picked?.url || pickLink(entry.file);
        if (link) {
          entry.link = absoluteLink(link);
          entry.mediaLabel = picked?.source === 'medias' ? picked.label : '';
          entry.state = 'ok';
          entry.error = '';
        } else {
          entry.state = 'error';
          entry.error = '未拿到可用直链（可能已过期）';
        }
      } catch (err) {
        entry.state = 'error';
        entry.error = err instanceof Error ? err.message : String(err);
      }
      resolvedCount.value++;
    }
  };
  const workers = Array.from({ length: Math.min(RESOLVE_CONCURRENCY, entries.value.length) }, () => worker());
  await Promise.all(workers);
}

function resetExtFilter() {
  selectedExts.value = extOptions.value.map((option) => option.ext);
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
  }
  totalToResolve.value = list.length;
  resolvedCount.value = 0;
  sendSummary.value = '';
  activeTarget.value = null;
}

/** 从筛选步骤进入解析（同一 runSeq 内） */
async function startResolve() {
  if (stage.value !== 'filter') return;
  const picked = allEntries.value.filter((entry) => selectedExts.value.includes(entry.ext));
  if (!picked.length) return;
  prepareEntries(picked.slice());
  stage.value = 'resolving';
  const seq = runSeq;
  try {
    await resolveLinks(seq);
    if (seq !== runSeq) return;
    stage.value = 'ready';
  } catch (err) {
    if (seq !== runSeq) return;
    topError.value = err instanceof Error ? err.message : String(err);
    stage.value = 'ready';
  }
}

function backToFilter() {
  if (sending.value) return;
  stage.value = 'filter';
  entries.value = [];
  sendSummary.value = '';
  activeTarget.value = null;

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
  truncated.value = false;
  sendSummary.value = '';
  activeTarget.value = null;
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
    truncated.value = scanned.truncated;
    allEntries.value = scanned.files;
    if (!allEntries.value.length) {
      topError.value = '没有找到可获取链接的文件（空文件夹或不支持的项目）';
      stage.value = 'ready';
      return;
    }
    resetExtFilter();
    // 单个文件没有必要先选扩展名；文件夹 / 多选先展示筛选步骤。
    if (scanned.files.length === 1 && !props.files.some((file) => isFolder(file))) {
      prepareEntries(scanned.files.slice());
      stage.value = 'resolving';
      await resolveLinks(seq);
      if (seq !== runSeq) return;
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
  const tasks = tasksOf(readyEntries.value);
  if (!tasks.length) return;
  const ok = await copyText(buildLinkList(tasks));
  if (ok) message.success('已复制 ' + tasks.length + ' 条链接');
  else message.error('复制失败，请检查浏览器剪贴板权限');
}

function exportIdm() {
  const tasks = tasksOf(readyEntries.value);
  if (!tasks.length) return;
  downloadTextFile('idm-links.txt', buildLinkList(tasks));
  message.success('已导出 ' + tasks.length + ' 条链接（IDM 从文本文件导入）');
}

function sendLine(entry: BatchEntry): string {
  const label = targetLabel.value || '下载器';
  if (entry.sendState === 'pending') return '正在发送到 ' + label + '…';
  if (entry.sendState === 'ok') return '已发送到 ' + label;
  if (entry.sendState === 'error') return label + '：' + (entry.sendError || '发送失败');
  return '';
}

async function sendTo(key: DownloaderKey) {
  if (sending.value) return;
  const ready = readyEntries.value.slice();
  if (!ready.length) {
    message.warning('没有可发送的链接');
    return;
  }

  activeTarget.value = key;
  sending.value = true;
  sendSummary.value = '';
  for (const entry of entries.value) {
    entry.sendState = undefined;
    entry.sendError = undefined;
  }
  for (const entry of ready) entry.sendState = 'pending';

  let config = configFor(key);

  // 请求 PikPak 直链时带上网站请求 PikPak API 的 UA（留空则自动读取 /api/health 的 user_agent）。
  if (!config.userAgent) {
    const autoUa = await fetchPikPakUserAgent();
    if (autoUa) config = { ...config, userAgent: autoUa };
  }

  // 发送前先探测下载器当前支持的参数，只发送它支持的选项：
  // aria2/Motrix → aria2.getGlobalOption 的键名 + 默认 dir；Gopeed → /api/v1/config 的 protocolConfig.http 字段名。
  try {
    const probe = await probeDownloader(key, config);
    if (probe.optionNames) config = { ...config, supportedOptions: probe.optionNames };
    // 保留目录结构时：aria2/Motrix 的 out 只能是单个普通文件名，子目录要用绝对 dir 承载。
    // 没填保存根目录就用探测到的默认下载目录。
    if (preservePath.value && !config.dir && ready.some((entry) => entry.path.includes('/'))) {
      if (!probe.defaultDir) {
        throw new Error(DOWNLOADER_LABELS[key] + ' 未返回默认下载目录，请在下载器配置里填写「保存根目录」');
      }
      config = { ...config, dir: probe.defaultDir };
    }
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    sending.value = false;
    showConfig.value = true;
    for (const entry of ready) entry.sendState = undefined;
    sendSummary.value = '读取 ' + DOWNLOADER_LABELS[key] + ' 配置失败：' + msg;
    message.error('读取 ' + DOWNLOADER_LABELS[key] + ' 配置失败：' + msg);
    return;
  }

  let success = 0;
  let failed = 0;
  let cursor = 0;
  const worker = async () => {
    while (cursor < ready.length) {
      const entry = ready[cursor++];
      try {
        await sendTaskToDownloader(key, config, {
          url: urlFor(entry),
          name: entry.name,
          path: preservePath.value ? entry.path : entry.name,
        });
        entry.sendState = 'ok';
        success++;
      } catch (err) {
        entry.sendState = 'error';
        entry.sendError = err instanceof Error ? err.message : String(err);
        failed++;
      }
    }
  };

  try {
    const workers = Array.from({ length: Math.min(SEND_CONCURRENCY, ready.length) }, () => worker());
    await Promise.all(workers);
  } finally {
    sending.value = false;
  }

  const label = DOWNLOADER_LABELS[key];
  sendSummary.value = label + '：成功 ' + success + ' 个' + (failed ? '，失败 ' + failed + ' 个' : '');
  if (failed === 0) {
    message.success('已发送 ' + success + ' 个链接到 ' + label);
  } else if (success === 0) {
    showConfig.value = true;
    message.error('发送到 ' + label + ' 失败：' + (ready[0].sendError || '未知错误'));
  } else {
    message.warning(label + '：成功 ' + success + ' 个，失败 ' + failed + ' 个');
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

      <n-alert v-if="truncated" type="warning" :bordered="false">
        选中的内容超过 {{ MAX_FILES }} 个文件的上限，只显示前 {{ MAX_FILES }} 个。建议分批操作。
      </n-alert>

      <template v-if="stage === 'filter'">
        <div class="bt-filter">
          <div class="bt-filter-title">
            共找到 <b>{{ allEntries.length }}</b> 个文件{{ truncated ? '（超过上限，仅取前 ' + MAX_FILES + ' 个）' : '' }}。勾选要获取下载链接的文件类型：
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
          <div class="bt-filter-actions">
            <n-button size="tiny" quaternary type="primary" @click="selectAllExts">全选</n-button>
            <n-button size="tiny" quaternary @click="clearExts">清空</n-button>
            <span class="grow" />
            <span class="bt-filter-count">将获取 <b>{{ filteredCount }}</b> 个文件的链接</span>
            <n-button size="small" type="primary" :disabled="!filteredCount" @click="startResolve">获取链接</n-button>
          </div>
          <p class="bt-filter-hint">只为勾选类型的文件请求下载链接；之后可随时点「重新筛选」修改。</p>
        </div>
      </template>

      <template v-if="stage === 'ready' && entries.length">
        <div class="bt-summary">
          <span>共 <b>{{ entries.length }}</b> 个文件</span>
          <span class="bt-summary-ok">已获取 {{ okCount }}</span>
          <span v-if="failedCount" class="bt-summary-bad">失败 {{ failedCount }}</span>
          <span v-if="allEntries.length !== entries.length" class="bt-summary-filter">已筛选（共 {{ allEntries.length }} 个）</span>
          <span class="grow" />
          <n-button size="tiny" quaternary type="primary" :disabled="sending" @click="backToFilter">重新筛选</n-button>
          <span class="bt-source-label">链接形式</span>
          <n-radio-group v-model:value="sourceMode" size="small">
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

        <div class="bt-list">
          <div
            v-for="entry in entries"
            :key="entry.id"
            class="bt-row"
            :class="{ 'bt-row--bad': entry.state === 'error' }"
          >
            <div class="bt-row-main">
              <div class="bt-row-name" :title="entry.path">{{ entry.path }}</div>
              <div class="bt-row-meta">
                <span class="mono">{{ formatBytes(entry.size) }}</span>
                <span v-if="entry.mediaLabel" class="bt-media" :title="'已选媒体：' + entry.mediaLabel">{{ entry.mediaLabel }}</span>
                <span v-if="entry.state === 'error'" class="bt-err" :title="entry.error">{{ entry.error }}</span>
                <span
                  v-else-if="entry.sendState"
                  class="bt-send"
                  :class="'bt-send--' + entry.sendState"
                  :title="entry.sendError || ''"
                >
                  {{ sendLine(entry) }}
                </span>
              </div>
            </div>
            <span class="bt-badge" :class="entry.state === 'ok' ? 'bt-badge--ok' : 'bt-badge--bad'">
              {{ entry.state === 'ok' ? '已获取' : '失败' }}
            </span>
          </div>
        </div>

        <div v-if="sendSummary" class="bt-send-summary">{{ sendSummary }}</div>

        <div class="bt-help">
          <p>
            <b>IDM：</b>点「导出 IDM 列表」得到 idm-links.txt 后，在 IDM 打开 任务 → 导入 → 从文本文件导入…，
            选择该文件即可；也可以「复制链接」后用 任务 → 从剪贴板中添加批量下载。
          </p>
          <p>
            <b>选链：</b>「获取链接」会逐个读取文件详情，优先使用 medias 里最优的媒体链接（原画优先，其次分辨率 / 码率，编码器偏好 H.264 → HEVC → AV1 → VP9）；没有 medias 时退回 links / web_content_link。
          </p>
          <p>
            <b>Gopeed / aria2 / Motrix：</b>点上方「下载器配置」即可填接口地址 / Token / 保存根目录（也可去
            <a class="bt-link" @click="goSettings">设置 → 下载器</a>）；地址可以是本机、局域网或公网，改完可点「测试连接」。
            Chrome 首次发送会询问「允许访问本地网络」，请点允许。PikPak 直链有时效，发送失败时可回本页重新获取。
          </p>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="bt-footer">
        <div class="bt-footer-group">
          <span class="bt-footer-label">IDM / 链接</span>
          <n-button size="small" :disabled="!readyEntries.length || busy" @click="copyAll">复制链接</n-button>
          <n-button size="small" :disabled="!readyEntries.length || busy" @click="exportIdm">导出 IDM 列表</n-button>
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

.bt-send--pending {
  color: var(--app-text-2);
}

.bt-send--ok {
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
