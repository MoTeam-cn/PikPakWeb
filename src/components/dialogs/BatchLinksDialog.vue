<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { useRouter } from 'vue-router';
import { NAlert, NButton, NModal, NRadioButton, NRadioGroup, NSpin, useMessage } from 'naive-ui';
import { api, streamUrl } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { useUiStore, type DownloaderKey } from '@/stores/ui';
import { pickLink } from '@/utils/links';
import { formatBytes, isFolder } from '@/utils/format';
import { absoluteLink } from '@/utils/preview';
import { copyText } from '@/utils/download';
import {
  DOWNLOADER_LABELS,
  buildLinkList,
  downloadTextFile,
  sendTaskToDownloader,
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
type RecordStage = 'scanning' | 'resolving' | 'ready';
type SendState = 'pending' | 'ok' | 'error';

interface BatchEntry {
  id: string;
  name: string;
  path: string;
  size: number;
  file: PikPakFile;
  link: string;
  state: 'ok' | 'error';
  error: string;
  sendState?: SendState;
  sendError?: string;
}

const MAX_FILES = 1000;
const RESOLVE_CONCURRENCY = 4;
const SEND_CONCURRENCY = 3;

const stage = ref<RecordStage>('scanning');
const entries = ref<BatchEntry[]>([]);
const topError = ref('');
const scanText = ref('');
const resolvedCount = ref(0);
const totalToResolve = ref(0);
const truncated = ref(false);
const sourceMode = ref<LinkMode>('direct');
const sending = ref(false);
const activeTarget = ref<DownloaderKey | null>(null);
const sendSummary = ref('');

/** 每次打开/关闭都会自增，异步流程发现序号变了就静默退出 */
let runSeq = 0;

const busy = computed(() => stage.value !== 'ready');
const readyEntries = computed(() => entries.value.filter((entry) => entry.state === 'ok' && entry.link));
const okCount = computed(() => entries.value.filter((entry) => entry.state === 'ok').length);
const failedCount = computed(() => entries.value.length - okCount.value);
const targetLabel = computed(() => (activeTarget.value ? DOWNLOADER_LABELS[activeTarget.value] : ''));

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
    size: Number(file.size || 0),
    file,
    link: '',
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
        let link = pickLink(entry.file);
        if (!link) {
          const detail = await api.fileDetail(entry.id);
          link = pickLink(detail);
        }
        if (link) {
          entry.link = absoluteLink(link);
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

async function start() {
  const seq = ++runSeq;
  stage.value = 'scanning';
  topError.value = '';
  scanText.value = '';
  entries.value = [];
  resolvedCount.value = 0;
  totalToResolve.value = 0;
  truncated.value = false;
  sendSummary.value = '';
  activeTarget.value = null;
  sourceMode.value = ui.downloadSource === 'proxy' && ui.proxyDownload ? 'proxy' : 'direct';

  if (!props.files.length) {
    topError.value = '没有选中任何项目';
    stage.value = 'ready';
    return;
  }

  try {
    const scanned = await scanSelection(seq);
    if (seq !== runSeq) return;
    truncated.value = scanned.truncated;
    entries.value = scanned.files;
    if (!entries.value.length) {
      topError.value = '没有找到可获取链接的文件（空文件夹或不支持的项目）';
      stage.value = 'ready';
      return;
    }
    totalToResolve.value = entries.value.length;
    stage.value = 'resolving';
    await resolveLinks(seq);
    if (seq !== runSeq) return;
    stage.value = 'ready';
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
  return list.map((entry) => ({ url: urlFor(entry), name: entry.name })).filter((task) => Boolean(task.url));
}

function configFor(key: DownloaderKey): DownloaderConfig {
  if (key === 'gopeed') return { url: ui.downloaders.gopeedUrl, token: ui.downloaders.gopeedToken };
  if (key === 'aria2') return { url: ui.downloaders.aria2Url, token: ui.downloaders.aria2Secret };
  return { url: ui.downloaders.motrixUrl, token: ui.downloaders.motrixSecret };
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

  const config = configFor(key);
  let success = 0;
  let failed = 0;
  let cursor = 0;
  const worker = async () => {
    while (cursor < ready.length) {
      const entry = ready[cursor++];
      try {
        await sendTaskToDownloader(key, config, { url: urlFor(entry), name: entry.name });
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
  if (failed === 0) message.success('已发送 ' + success + ' 个链接到 ' + label);
  else if (success === 0) message.error('发送到 ' + label + ' 失败：' + (ready[0].sendError || '未知错误'));
  else message.warning(label + '：成功 ' + success + ' 个，失败 ' + failed + ' 个');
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

      <template v-if="!busy && entries.length">
        <div class="bt-summary">
          <span>共 <b>{{ entries.length }}</b> 个文件</span>
          <span class="bt-summary-ok">已获取 {{ okCount }}</span>
          <span v-if="failedCount" class="bt-summary-bad">失败 {{ failedCount }}</span>
          <span class="grow" />
          <span class="bt-source-label">链接形式</span>
          <n-radio-group v-model:value="sourceMode" size="small">
            <n-radio-button value="direct">域名直链</n-radio-button>
            <n-radio-button value="proxy" :disabled="!ui.proxyDownload">本站代理</n-radio-button>
          </n-radio-group>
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
            <b>Gopeed / aria2 / Motrix：</b>先到 <a class="bt-link" @click="goSettings">设置 → 下载器</a>
            填好接口地址并测试连接。Chrome 首次发送会询问「允许访问本地网络」，请点允许。PikPak 直链有时效，发送失败时可回本页重新获取。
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
