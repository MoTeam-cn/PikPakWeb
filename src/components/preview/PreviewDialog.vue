<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NIcon, NModal, NSpin } from 'naive-ui';
import {
  ArchiveOutline,
  CloudOfflineOutline,
  DocumentOutline,
  DocumentsOutline,
  DownloadOutline,
  ImageOutline,
  MusicalNotesOutline,
  VideocamOutline,
} from '@vicons/ionicons5';
import type { PikPakFile } from '@/api/types';
import { streamUrl } from '@/api/client';
import { formatBytes, KIND_LABELS, fileKindOf } from '@/utils/format';
import { pickLink, thumbUrl } from '@/utils/links';
import { absoluteLink, canListArchive, extLabel, officePreviewMode, previewKindOf } from '@/utils/preview';
import VideoPreview from './VideoPreview.vue';
import AudioPreview from './AudioPreview.vue';
import ImagePreview from './ImagePreview.vue';
import PdfPreview from './PdfPreview.vue';
import TextPreview from './TextPreview.vue';
import OfficePreview from './OfficePreview.vue';
import ArchivePreview from './ArchivePreview.vue';
import UnsupportedPreview from './UnsupportedPreview.vue';

/**
 * 预览外壳：按扩展名选具体渲染器，统一页头 / 页脚 / 舞台高度。
 * 播放与图片走代理时用 /api/stream（不带 name，避免被强制 attachment）；
 * 代理未开启或关闭设置时退回上游直链。
 */
const props = defineProps<{
  show: boolean;
  file: PikPakFile | null;
  proxy: boolean;
  loading?: boolean;
}>()

const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'download'): void;
}>();

const ICONS: Record<string, unknown> = {
  video: VideocamOutline,
  audio: MusicalNotesOutline,
  image: ImageOutline,
  pdf: DocumentOutline,
  text: DocumentsOutline,
  office: DocumentOutline,
  archive: ArchiveOutline,
  other: DocumentOutline,
};

const kind = computed(() => (props.file ? previewKindOf(props.file) : 'other'));
const kindLabel = computed(() => (props.file ? KIND_LABELS[fileKindOf(props.file)] : '文件'));
const ext = computed(() => (props.file ? extLabel(props.file) : ''));
const link = computed(() => (props.file ? pickLink(props.file) : ''));
const src = computed(() => {
  if (!link.value) return '';
  return props.proxy ? streamUrl(link.value) : absoluteLink(link.value);
});
const icon = computed(() => ICONS[kind.value] || DocumentOutline);
const extLower = computed(() => (ext.value || '').toLowerCase());
const officeMode = computed(() => officePreviewMode(extLower.value));
const archiveListable = computed(() => canListArchive(extLower.value));
/** 有真实渲染器的 Office / 压缩包给大舞台；其余兜底类只留一段说明，用窄弹窗 */
const compact = computed(() => {
  if (kind.value === 'audio' || kind.value === 'other') return true;
  if (kind.value === 'office') return officeMode.value === 'none';
  if (kind.value === 'archive') return !archiveListable.value;
  return false;
});
const modalStyle = computed(() => ({ width: compact.value ? 'min(600px, 94vw)' : 'min(1120px, 94vw)' }));
const unsupportedReason = computed(() => {
  if (kind.value === 'office') return 'Office / EPUB 文档需要本地应用排版，在线预览只做下载引导。';
  if (kind.value === 'archive') return '压缩包内容需要解压后查看，下载后用本地工具打开即可。';
  return '这个扩展名没有合适的在线渲染器，下载后使用本地应用打开。';
});

function close() {
  emit('update:show', false);
}

function requestDownload() {
  emit('download');
  close();
}
</script>

<template>
  <n-modal
    :show="show"
    preset="card"
    :bordered="false"
    class="preview-modal"
    :style="modalStyle"
    :mask-closable="false"
    @update:show="emit('update:show', $event)"
  >
    <template #header>
      <div class="pv-head">
        <span class="pv-head-icon"><n-icon size="16"><component :is="icon" /></n-icon></span>
        <span class="pv-head-name" :title="file?.name">{{ file?.name || '预览' }}</span>
        <span class="pv-head-badge">{{ ext }}</span>
      </div>
    </template>

    <div class="pv-stage-wrap" :class="{ 'pv-stage-wrap--compact': compact }">
      <div v-if="loading" class="pv-placeholder">
        <n-spin size="small" />
        <span>正在获取直链…</span>
      </div>

      <div v-else-if="!file || !link" class="pv-placeholder pv-placeholder--empty">
        <span class="pv-placeholder-icon"><n-icon size="18"><cloud-offline-outline /></n-icon></span>
        <p class="pv-placeholder-title">没有拿到可用直链</p>
        <p class="pv-placeholder-hint">链接可能已过期，刷新文件列表后重新打开。</p>
      </div>

      <template v-else>
        <video-preview
          v-if="kind === 'video'"
          :src="src"
          :poster="thumbUrl(file)"
          :file-name="file.name"
          :ext="ext"
          @download="requestDownload"
        />
        <audio-preview
          v-else-if="kind === 'audio'"
          :src="src"
          :title="file.name"
          :cover="thumbUrl(file)"
          :ext="ext"
        />
        <image-preview v-else-if="kind === 'image'" :src="src" :alt="file.name" />
        <pdf-preview v-else-if="kind === 'pdf'" :src="src" :file-name="file.name" @download="requestDownload" />
        <text-preview v-else-if="kind === 'text'" :src="src" :ext="extLower" :file-name="file.name" />
        <office-preview
          v-else-if="kind === 'office' && officeMode !== 'none'"
          :src="src"
          :ext="extLower"
          :size="Number(file.size || 0)"
          @download="requestDownload"
        />
        <archive-preview
          v-else-if="kind === 'archive' && archiveListable"
          :src="src"
          :ext="extLower"
          :size="Number(file.size || 0)"
          @download="requestDownload"
        />
        <unsupported-preview v-else :ext="ext" :reason="unsupportedReason" @download="requestDownload" />
      </template>
    </div>

    <template #footer>
      <div class="pv-foot">
        <div class="pv-foot-meta">
          <span>{{ kindLabel }}</span>
          <i class="pv-dot" />
          <span class="pv-foot-num">{{ file ? formatBytes(file.size) : '—' }}</span>
          <template v-if="proxy">
            <i class="pv-dot" />
            <span class="pv-foot-proxy">经本站代理</span>
          </template>
        </div>
        <div class="pv-foot-actions">
          <n-button size="small" @click="close">关闭</n-button>
          <n-button size="small" type="primary" :disabled="!file" @click="requestDownload">
            <template #icon><n-icon><download-outline /></n-icon></template>
            下载
          </n-button>
        </div>
      </div>
    </template>
  </n-modal>
</template>

<style scoped lang="scss">
.pv-head {
  display: flex;
  gap: 8px;
  align-items: center;
  min-width: 0;
}

.pv-head-icon {
  display: inline-flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  color: var(--app-text-2);
  background: var(--app-surface-muted);
  border: 1px solid var(--app-border);
  border-radius: 7px;
}

.pv-head-name {
  overflow: hidden;
  font-size: 12.5px;
  font-weight: 500;
  color: var(--app-text);
  text-overflow: ellipsis;
  white-space: nowrap;
}

.pv-head-badge {
  flex: 0 0 auto;
  padding: 1px 5px;
  font-family: var(--font-mono);
  font-size: 9.5px;
  line-height: 15px;
  color: var(--app-text-3);
  background: var(--app-surface-muted);
  border: 1px solid var(--app-border);
  border-radius: 4px;
}

.pv-stage-wrap {
  position: relative;
  height: min(calc(100vh - 250px), 720px);
  min-height: 320px;
  overflow: hidden;
  background: #08090c;
  border: 1px solid var(--app-border);
  border-radius: 9px;
}

.pv-stage-wrap--compact {
  height: 300px;
}

.pv-placeholder {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  height: 100%;
  font-size: 12.5px;
  color: #8b93a7;
}

.pv-placeholder--empty p {
  margin: 0;
}

.pv-placeholder-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 38px;
  height: 38px;
  color: #6b7487;
  background: rgba(255, 255, 255, 0.04);
  border: 1px solid rgba(255, 255, 255, 0.07);
  border-radius: 10px;
}

.pv-placeholder-title {
  font-size: 13px;
  color: #b6bdcc;
}

.pv-placeholder-hint {
  font-size: 11.5px;
  color: #6f7a8e;
}

.pv-foot {
  display: flex;
  gap: 12px;
  align-items: center;
  justify-content: space-between;
}

.pv-foot-meta {
  display: flex;
  gap: 8px;
  align-items: center;
  font-size: 11.5px;
  color: var(--app-text-3);
}

.pv-foot-num {
  font-family: var(--font-mono);
  font-size: 11px;
}

.pv-dot {
  width: 2px;
  height: 2px;
  background: var(--app-text-3);
  border-radius: 50%;
}

.pv-foot-proxy {
  color: var(--app-text-3);
}

.pv-foot-actions {
  display: flex;
  gap: 8px;
  align-items: center;
}

@media (max-width: 720px) {
  .pv-stage-wrap {
    height: 58vh;
  }
}
</style>
