<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton, NIcon, NModal, NSpin } from 'naive-ui';
import { CheckmarkCircleOutline, CopyOutline, OpenOutline } from '@vicons/ionicons5';
import { api, streamUrl } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { useUiStore, type DownloadSource } from '@/stores/ui';
import { useFeedback } from '@/composables/useFeedback';
import { pickLink } from '@/utils/links';
import { formatBytes } from '@/utils/format';
import { absoluteLink, PREVIEW_KIND_LABELS, previewKindOf } from '@/utils/preview';
import { copyText, linkHost, resolveIpv4, withHostIp } from '@/utils/download';

/**
 * 下载对话框：先确认「已获取下载地址」，再让用户选下载源。
 * 三个来源对齐原版 PikPakWeb 的习惯 —— 域名直链、IP 直链、本站代理，
 * 选择会记进 prefs，下次默认沿用。
 */
const props = defineProps<{ show: boolean; files: PikPakFile[] }>();
const emit = defineEmits<{ (event: 'update:show', value: boolean): void }>();

const ui = useUiStore();
const feedback = useFeedback();

interface Entry {
  file: PikPakFile;
  link: string;
}

const resolving = ref(false);
const resolveError = ref('');
const entries = ref<Entry[]>([]);
const hostIps = ref<Record<string, string>>({});
const selected = ref<DownloadSource>(ui.downloadSource);

const isMulti = computed(() => props.files.length > 1);
const primary = computed<Entry | null>(() => entries.value[0] || null);
const primaryHost = computed(() => (primary.value ? linkHost(absoluteLink(primary.value.link)) : ''));
const primaryIp = computed(() => hostIps.value[primaryHost.value] || '');
const totalSize = computed(() => props.files.reduce((sum, file) => sum + Number(file.size || 0), 0));

const proxyAvailable = computed(() => ui.proxyDownload);

function ipFor(link: string): string {
  return hostIps.value[linkHost(absoluteLink(link))] || '';
}

function urlFor(entry: Entry, source: DownloadSource): string {
  if (source === 'proxy') return absoluteLink(streamUrl(entry.link, entry.file.name));
  const absolute = absoluteLink(entry.link);
  if (source === 'ip') return withHostIp(absolute, ipFor(entry.link) || primaryIp.value || '');
  return absolute;
}

const selectedUrl = computed(() => (primary.value ? urlFor(primary.value, selected.value) : ''));
const ipAvailable = computed(() => (isMulti.value ? Object.keys(hostIps.value).length > 0 : Boolean(primaryIp.value)));

interface SourceOption {
  key: DownloadSource;
  title: string;
  badge: string;
  desc: string;
  disabled: boolean;
}

const sources = computed<SourceOption[]>(() => [
  {
    key: 'proxy',
    title: '本站代理',
    badge: '推荐',
    desc: proxyAvailable.value
      ? '经本站 /api/stream 转发，保留 Range 断点续传，不受跨域和上游来源校验影响。'
      : '本站代理未开启：去「设置 → 播放与下载」打开代理后可用。',
    disabled: !proxyAvailable.value,
  },
  {
    key: 'domain',
    title: '域名直链',
    badge: '原始',
    desc: 'PikPak 返回的原始直链，可复制到任意下载工具，链接通常有有效期。',
    disabled: false,
  },
  {
    key: 'ip',
    title: 'IP 直链',
    badge: '备用',
    desc: primaryIp.value
      ? '域名解析到 ' + primaryIp.value + '，仅替换 host。证书与域名不匹配，浏览器直接打开可能失败，适合支持自定义 SNI 的下载器。'
      : '没有拿到该域名的 IPv4 地址，IP 直链不可用。',
    disabled: !ipAvailable.value,
  },
]);

const currentSource = computed(() => sources.value.find((item) => item.key === selected.value));

watch(
  () => props.show,
  (show) => {
    if (show) void open();
  },
);

async function resolveEntries() {
  const next: Entry[] = [];
  for (const file of props.files) {
    let link = pickLink(file);
    if (!link) {
      try {
        const detail = await api.fileDetail(file.id);
        link = pickLink(detail);
      } catch {
        /* 单个失败不影响其他文件 */
      }
    }
    if (link) next.push({ file, link });
  }
  return next;
}

async function resolveHosts(list: Entry[]) {
  const hosts = Array.from(
    new Set(list.map((entry) => linkHost(absoluteLink(entry.link))).filter((host) => host && !/^[0-9.]+$/.test(host))),
  );
  const pairs = await Promise.all(hosts.map(async (host) => [host, await resolveIpv4(host)] as const));
  const map: Record<string, string> = {};
  for (const [host, ip] of pairs) if (ip) map[host] = ip;
  return map;
}

async function open() {
  resolving.value = true;
  resolveError.value = '';
  entries.value = [];
  hostIps.value = {};
  selected.value = ui.downloadSource;
  try {
    const list = await resolveEntries();
    if (!list.length) {
      resolveError.value = '没有拿到可用直链，可能链接已过期，请刷新后重试。';
      return;
    }
    entries.value = list;
    hostIps.value = await resolveHosts(list);
    if (selected.value === 'proxy' && !proxyAvailable.value) selected.value = 'domain';
    if (selected.value === 'ip' && !ipAvailable.value) selected.value = 'domain';
  } finally {
    resolving.value = false;
  }
}

function choose(source: SourceOption) {
  if (source.disabled) return;
  selected.value = source.key;
  ui.setDownloadSource(source.key);
}

async function copyLink() {
  if (!selectedUrl.value) return;
  const ok = await copyText(selectedUrl.value);
  if (ok) feedback.ok('下载链接已复制');
  else feedback.fail(new Error('复制失败，请手动选中链接'));
}

function openInBrowser() {
  if (!selectedUrl.value) return;
  ui.setDownloadSource(selected.value);
  window.open(selectedUrl.value, '_blank', 'noopener');
  emit('update:show', false);
}

function startDownload() {
  if (!entries.value.length) return;
  ui.setDownloadSource(selected.value);
  entries.value.forEach((entry, index) => {
    window.setTimeout(() => window.open(urlFor(entry, selected.value), '_blank', 'noopener'), index * 500);
  });
  feedback.ok('已开始下载 ' + entries.value.length + ' 个文件，若浏览器拦截请允许弹出窗口');
  emit('update:show', false);
}
</script>

<template>
  <n-modal
    :show="show"
    preset="card"
    :bordered="false"
    class="dl-modal"
    :style="{ width: 'min(580px, 94vw)' }"
    :mask-closable="false"
    @update:show="emit('update:show', $event)"
  >
    <template #header>
      <div class="dl-head">
        <n-icon size="15" color="#4fbf8b"><checkmark-circle-outline /></n-icon>
        <span class="dl-head-title">获取成功</span>
        <span class="dl-head-sub">选择下载源</span>
      </div>
    </template>

    <div class="dl-body">
      <div v-if="resolving" class="dl-loading">
        <n-spin size="small" />
        <span>正在获取下载地址…</span>
      </div>

      <template v-else-if="resolveError">
        <p class="dl-error">{{ resolveError }}</p>
      </template>

      <template v-else>
        <div class="dl-file">
          <p class="dl-file-name" :title="primary?.file.name">{{ isMulti ? '已选择 ' + entries.length + ' 个文件' : primary?.file.name }}</p>
          <p class="dl-file-meta">
            <template v-if="isMulti">{{ formatBytes(totalSize) }} 总大小</template>
            <template v-else>{{ formatBytes(primary?.file.size) }} · {{ PREVIEW_KIND_LABELS[previewKindOf(primary!.file)] }}</template>
          </p>
        </div>

        <p class="dl-label">下载源</p>
        <div class="dl-sources">
          <button
            v-for="source in sources"
            :key="source.key"
            type="button"
            class="dl-source"
            :class="{ 'is-active': selected === source.key, 'is-disabled': source.disabled }"
            :disabled="source.disabled"
            @click="choose(source)"
          >
            <span class="dl-radio" />
            <span class="dl-source-main">
              <span class="dl-source-title">
                {{ source.title }}
                <span class="dl-badge">{{ source.badge }}</span>
                <span v-if="source.key === 'ip' && primaryIp" class="dl-badge dl-badge--mono">{{ primaryIp }}</span>
              </span>
              <span class="dl-source-desc">{{ source.desc }}</span>
            </span>
          </button>
        </div>

        <div v-if="!isMulti && selectedUrl" class="dl-url">
          <span class="dl-url-text">{{ selectedUrl }}</span>
          <button type="button" class="dl-url-copy" aria-label="复制链接" @click="copyLink">
            <n-icon size="14"><copy-outline /></n-icon>
          </button>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="dl-footer">
        <span class="dl-footer-hint">
          下载源：<span class="dl-footer-hint-value">{{ currentSource?.title || '—' }}</span>
        </span>
        <div class="dl-footer-actions">
          <n-button size="small" quaternary @click="emit('update:show', false)">取消</n-button>
          <template v-if="!resolving && !resolveError">
            <n-button v-if="!isMulti" size="small" @click="openInBrowser">
              <template #icon><n-icon><open-outline /></n-icon></template>
              打开
            </n-button>
            <n-button v-if="isMulti" size="small" type="primary" @click="startDownload">下载 {{ entries.length }} 个文件</n-button>
            <n-button v-else size="small" type="primary" @click="copyLink">复制链接</n-button>
          </template>
        </div>
      </div>
    </template>
  </n-modal>
</template>

<style scoped lang="scss">
.dl-head {
  display: flex;
  gap: 10px;
  align-items: baseline;
}

.dl-head-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--app-text);
}

.dl-head-sub {
  font-size: 11.5px;
  color: var(--app-text-3);
}

.dl-body {
  display: flex;
  flex-direction: column;
  gap: 14px;
  min-height: 120px;
}

.dl-loading {
  display: flex;
  gap: 10px;
  align-items: center;
  justify-content: center;
  padding: 36px 0;
  font-size: 12.5px;
  color: var(--app-text-2);
}

.dl-error {
  margin: 0;
  padding: 26px 4px;
  font-size: 12.5px;
  line-height: 1.7;
  color: var(--app-text-2);
  text-align: center;
}

.dl-file {
  padding: 11px 13px;
  background: var(--app-surface-muted);
  border: 1px solid var(--app-border);
  border-radius: 9px;
}

.dl-file-name {
  margin: 0;
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--app-text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dl-file-meta {
  margin: 3px 0 0;
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--app-text-3);
}

.dl-label {
  margin: 0;
  font-size: 11px;
  font-weight: 600;
  letter-spacing: 0.04em;
  color: var(--app-text-3);
  text-transform: uppercase;
}

.dl-sources {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.dl-source {
  display: flex;
  gap: 10px;
  align-items: flex-start;
  width: 100%;
  padding: 10px 12px;
  font: inherit;
  text-align: left;
  cursor: pointer;
  background: transparent;
  border: 1px solid var(--app-border);
  border-radius: 9px;
  transition: border-color 0.14s ease, background 0.14s ease;
}

.dl-source:hover:not(.is-disabled) {
  background: var(--app-surface-muted);
  border-color: var(--app-border);
}

.dl-source.is-active {
  background: rgba(76, 141, 255, 0.07);
  border-color: rgba(76, 141, 255, 0.5);
}

.dl-source.is-disabled {
  cursor: not-allowed;
  opacity: 0.5;
}

.dl-radio {
  flex: 0 0 auto;
  width: 13px;
  height: 13px;
  margin-top: 2px;
  background: transparent;
  border: 1px solid var(--app-border);
  border-radius: 50%;
  transition: border-color 0.14s ease, box-shadow 0.14s ease;
}

.dl-source.is-active .dl-radio {
  border-color: #4c8dff;
  box-shadow: inset 0 0 0 3px var(--app-surface), inset 0 0 0 8px #4c8dff;
}

.dl-source-main {
  display: flex;
  flex: 1;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
}

.dl-source-title {
  display: flex;
  gap: 6px;
  align-items: center;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--app-text);
}

.dl-badge {
  padding: 0 5px;
  font-size: 10px;
  font-weight: 500;
  line-height: 15px;
  color: #7fa7ee;
  background: rgba(76, 141, 255, 0.12);
  border-radius: 4px;
}

.dl-badge--mono {
  font-family: var(--font-mono);
  color: var(--app-text-3);
  background: var(--app-surface-muted);
}

.dl-source-desc {
  font-size: 11.5px;
  line-height: 1.55;
  color: var(--app-text-3);
}

.dl-url {
  display: flex;
  gap: 8px;
  align-items: center;
  padding: 8px 10px;
  background: var(--app-surface-muted);
  border: 1px dotted var(--app-border);
  border-radius: 8px;
}

.dl-url-text {
  flex: 1;
  overflow: hidden;
  font-family: var(--font-mono);
  font-size: 10.5px;
  color: var(--app-text-2);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.dl-url-copy {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 22px;
  height: 22px;
  color: var(--app-text-3);
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 5px;
}

.dl-url-copy:hover {
  color: var(--app-text);
  background: var(--app-hover);
}

.dl-footer {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}

.dl-footer-hint {
  font-size: 11.5px;
  color: var(--app-text-3);
}

.dl-footer-hint-value {
  color: var(--app-text-2);
}

.dl-footer-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}
</style>
