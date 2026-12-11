<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton, NIcon, NSpin } from 'naive-ui';
import { ArchiveOutline, DownloadOutline, DocumentOutline, FolderOutline, RefreshOutline } from '@vicons/ionicons5';
import { formatBytes } from '@/utils/format';
import { ARCHIVE_PREVIEW_LIMIT } from '@/utils/preview';

/**
 * 压缩包预览：用 JSZip 读中央目录，只列目录结构和大小，不解压内容。
 * 体积超过上限不做解析，直接引导下载。
 */
const props = defineProps<{ src: string; ext: string; size?: number }>();
const emit = defineEmits<{ (event: 'download'): void }>();

interface Entry {
  path: string;
  name: string;
  depth: number;
  dir: boolean;
  size: number;
  date: string;
}

const loading = ref(true);
const error = ref('');
const entries = ref<Entry[]>([]);

const totalSize = computed(() => entries.value.reduce((sum, entry) => sum + entry.size, 0));
const fileCount = computed(() => entries.value.filter((entry) => !entry.dir).length);
const folderCount = computed(() => entries.value.filter((entry) => entry.dir).length);
const meta = computed(() => {
  const parts = [fileCount.value + ' 个文件'];
  if (folderCount.value) parts.push(folderCount.value + ' 个文件夹');
  parts.push('解压后 ' + formatBytes(totalSize.value));
  return parts.join(' · ');
});

function sortEntries(entries: Entry[]): Entry[] {
  return entries.sort((a, b) => a.path.localeCompare(b.path, 'zh-CN'));
}

async function load() {
  loading.value = true;
  error.value = '';
  entries.value = [];
  try {
    if (props.size && props.size > ARCHIVE_PREVIEW_LIMIT) {
      error.value =
        '压缩包超过 ' + Math.round(ARCHIVE_PREVIEW_LIMIT / 1024 / 1024) + ' MB，为避免占用内存不做在线解析，下载后查看更稳妥。';
      return;
    }
    const response = await fetch(props.src, { cache: 'no-store' });
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const buffer = await response.arrayBuffer();
    const { default: JSZip } = await import('jszip');
    const zip = await JSZip.loadAsync(buffer);
    const list: Entry[] = [];
    zip.forEach((path, entry) => {
      const dir = entry.dir;
      const clean = path.replace(/\/$/, '');
      const parts = clean.split('/');
      list.push({
        path: clean,
        name: parts[parts.length - 1],
        depth: parts.length - 1,
        dir,
        size: dir ? 0 : (entry as unknown as { _data?: { uncompressedSize?: number } })._data?.uncompressedSize || 0,
        date: entry.date ? entry.date.toISOString().slice(0, 10) : '',
      });
    });
    entries.value = sortEntries(list);
  } catch (err) {
    error.value = '解析失败：' + (err instanceof Error ? err.message : String(err)) + '。压缩包可能已损坏或加密。';
  } finally {
    loading.value = false;
  }
}

onMounted(load);
</script>

<template>
  <div class="ap">
    <div class="ap-bar">
      <span class="ap-badge">{{ ext.toUpperCase() }}</span>
      <span v-if="!loading && !error" class="ap-meta">{{ meta }}</span>
      <span v-else class="ap-meta">仅读取目录，不解压内容</span>
      <span class="ap-grow" />
      <button class="ap-link" @click="emit('download')">
        <n-icon size="13"><download-outline /></n-icon>
        下载原文件
      </button>
    </div>

    <div class="ap-stage">
      <div v-if="loading" class="ap-state">
        <n-spin size="small" />
        <span>正在读取目录…</span>
      </div>

      <div v-else-if="error" class="ap-state ap-state--error">
        <p>{{ error }}</p>
        <div class="ap-state-actions">
          <n-button size="small" @click="load">
            <template #icon><n-icon><refresh-outline /></n-icon></template>
            重试
          </n-button>
          <n-button size="small" type="primary" @click="emit('download')">
            <template #icon><n-icon><download-outline /></n-icon></template>
            下载原文件
          </n-button>
        </div>
      </div>

      <ul v-else class="ap-list">
        <li
          v-for="entry in entries"
          :key="entry.path"
          class="ap-row"
          :style="{ paddingLeft: 14 + entry.depth * 16 + 'px' }"
        >
          <n-icon class="ap-icon" size="14">
            <folder-outline v-if="entry.dir" />
            <archive-outline v-else-if="/\.(zip|7z|rar|tar|gz|bz2|xz)$/i.test(entry.name)" />
            <document-outline v-else />
          </n-icon>
          <span class="ap-name" :title="entry.path">{{ entry.name }}</span>
          <span class="ap-size">{{ entry.dir ? '—' : formatBytes(entry.size) }}</span>
          <span class="ap-date">{{ entry.date }}</span>
        </li>
      </ul>
    </div>
  </div>
</template>

<style scoped lang="scss">
.ap {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: #0b0d12;
}

.ap-bar {
  display: flex;
  flex: 0 0 auto;
  gap: 9px;
  align-items: center;
  height: 42px;
  padding: 0 12px;
  background: #101217;
  border-bottom: 1px solid #1d212a;
}

.ap-badge {
  padding: 2px 6px;
  font-family: var(--font-mono);
  font-size: 10px;
  color: #9fb4dd;
  background: rgba(76, 141, 255, 0.14);
  border-radius: 4px;
}

.ap-meta {
  font-size: 11.5px;
  color: #6f7a8e;
}

.ap-grow {
  flex: 1;
}

.ap-link {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  height: 24px;
  padding: 0 8px;
  font-size: 11.5px;
  color: #aab2c2;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.ap-link:hover {
  color: #e6e8ee;
  background: rgba(255, 255, 255, 0.07);
}

.ap-stage {
  position: relative;
  flex: 1;
  overflow: auto;
  scrollbar-gutter: stable;
}

.ap-stage::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.ap-stage::-webkit-scrollbar-thumb {
  background: #2b303b;
  background-clip: padding-box;
  border: 2px solid transparent;
  border-radius: 8px;
}

.ap-stage::-webkit-scrollbar-thumb:hover {
  background: #3a4150;
  background-clip: padding-box;
}

.ap-list {
  padding: 6px 0 12px;
  margin: 0;
  list-style: none;
}

.ap-row {
  display: flex;
  gap: 9px;
  align-items: center;
  height: 30px;
  padding-right: 14px;
  font-size: 12px;
  color: #cfd5e2;
}

.ap-row:hover {
  background: rgba(255, 255, 255, 0.035);
}

.ap-icon {
  flex: 0 0 auto;
  color: #7d879b;
}

.ap-name {
  flex: 1;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ap-size {
  flex: 0 0 auto;
  width: 72px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: #8b93a7;
  text-align: right;
}

.ap-date {
  flex: 0 0 auto;
  width: 82px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: #6f7a8e;
  text-align: right;
}

.ap-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  font-size: 12.5px;
  color: #8b93a7;
}

.ap-state--error {
  padding: 0 48px;
  text-align: center;
}

.ap-state--error p {
  max-width: 460px;
  margin: 0;
  line-height: 1.7;
}

.ap-state-actions {
  display: flex;
  gap: 8px;
  margin-top: 2px;
}
</style>
