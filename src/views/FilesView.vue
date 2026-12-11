<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NButton,
  NCheckbox,
  NDropdown,
  NEmpty,
  NIcon,
  NInput,
  NSelect,
  NSpin,
  NTag,
  NTooltip,
  useDialog,
  useMessage,
  type DropdownOption,
} from 'naive-ui';
import {
  AddOutline,
  ArchiveOutline,
  ChevronForwardOutline,
  CloudDownloadOutline,
  CreateOutline,
  DocumentOutline,
  DocumentTextOutline,
  DownloadOutline,
  FolderOutline,
  GridOutline,
  ImageOutline,
  LinkOutline,
  ListOutline,
  MusicalNotesOutline,
  PlayOutline,
  RefreshOutline,
  SearchOutline,
  TrashOutline,
  VideocamOutline,
} from '@vicons/ionicons5';
import { api, streamUrl } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { SORT_OPTIONS, useFilesStore } from '@/stores/files';
import { useUiStore } from '@/stores/ui';
import { KIND_LABELS, fileKindOf, formatBytes, formatDate, isFolder, type FileKind } from '@/utils/format';
import { pickLink, thumbUrl } from '@/utils/links';
import CreateFolderDialog from '@/components/dialogs/CreateFolderDialog.vue';
import RenameDialog from '@/components/dialogs/RenameDialog.vue';
import OfflineAddDialog from '@/components/dialogs/OfflineAddDialog.vue';
import ImportHashDialog from '@/components/dialogs/ImportHashDialog.vue';
import FolderPickerDialog from '@/components/dialogs/FolderPickerDialog.vue';
import PreviewDialog from '@/components/dialogs/PreviewDialog.vue';

const files = useFilesStore();
const ui = useUiStore();
const message = useMessage();
const dialog = useDialog();

const busy = ref(false);
const showCreate = ref(false);
const showOffline = ref(false);
const showHash = ref(false);
const showRename = ref(false);
const showPicker = ref(false);
const showPreview = ref(false);
const previewFile = ref<PikPakFile | null>(null);
const previewLoading = ref(false);
const renameTarget = ref<PikPakFile | null>(null);
const pickerMode = ref<'copy' | 'move'>('move');

const showContext = ref(false);
const contextX = ref(0);
const contextY = ref(0);
const contextFile = ref<PikPakFile | null>(null);

const ICONS: Record<FileKind, unknown> = {
  folder: FolderOutline,
  video: VideocamOutline,
  audio: MusicalNotesOutline,
  image: ImageOutline,
  document: DocumentTextOutline,
  archive: ArchiveOutline,
  other: DocumentOutline,
};

const sortValue = computed({
  get: () => files.sort,
  set: (value: string) => {
    files.sort = value;
    void files.refresh();
  },
});

const allSelected = computed(() => files.filtered.length > 0 && files.selected.length === files.filtered.length);

const contextOptions: DropdownOption[] = [
  { label: '打开 / 预览', key: 'open' },
  { label: '下载到本地', key: 'download' },
  { type: 'divider', key: 'd1' },
  { label: '重命名', key: 'rename' },
  { label: '复制到…', key: 'copy' },
  { label: '移动到…', key: 'move' },
  { type: 'divider', key: 'd2' },
  { label: '移入回收站', key: 'trash' },
];

onMounted(() => {
  if (!files.items.length) void files.load();
});

function iconOf(file: PikPakFile) {
  return ICONS[fileKindOf(file)];
}

async function activate(file: PikPakFile) {
  if (isFolder(file)) {
    await files.open(file);
    return;
  }
  await openPreview(file);
}

async function openPreview(file: PikPakFile) {
  previewFile.value = file;
  showPreview.value = true;
  if (pickLink(file)) return;
  previewLoading.value = true;
  try {
    previewFile.value = await api.fileDetail(file.id);
  } catch (err) {
    message.error(err instanceof Error ? err.message : '获取直链失败');
  } finally {
    previewLoading.value = false;
  }
}

async function downloadFile(file: PikPakFile) {
  try {
    let target = file;
    if (!pickLink(target)) target = await api.fileDetail(file.id);
    const link = pickLink(target);
    if (!link) {
      message.warning('该文件没有可用直链');
      return;
    }
    const url = ui.proxyDownload ? streamUrl(link, target.name) : link;
    window.open(url, '_blank', 'noopener');
  } catch (err) {
    message.error(err instanceof Error ? err.message : '下载失败');
  }
}

function openContext(event: MouseEvent, file: PikPakFile) {
  event.preventDefault();
  contextFile.value = file;
  contextX.value = event.clientX;
  contextY.value = event.clientY;
  showContext.value = true;
}

function onContextSelect(key: string) {
  showContext.value = false;
  const file = contextFile.value;
  if (!file) return;
  if (key === 'open') void activate(file);
  if (key === 'download') void downloadFile(file);
  if (key === 'rename') {
    renameTarget.value = file;
    showRename.value = true;
  }
  if (key === 'copy' || key === 'move') {
    pickerMode.value = key;
    showPicker.value = true;
  }
  if (key === 'trash') confirmTrash([file]);
}

function confirmTrash(targets: PikPakFile[]) {
  const names = targets.slice(0, 3).map((item) => item.name).join('、');
  dialog.warning({
    title: '移入回收站',
    content: '确定将 ' + targets.length + ' 个项目移入回收站吗？' + (targets.length <= 3 ? '（' + names + '）' : ''),
    positiveText: '移入回收站',
    negativeText: '取消',
    onPositiveClick: async () => {
      busy.value = true;
      try {
        await files.trash(targets.map((item) => item.id));
        message.success('已移入回收站');
      } catch (err) {
        message.error(err instanceof Error ? err.message : '操作失败');
      } finally {
        busy.value = false;
      }
    },
  });
}

async function submitCreate(name: string) {
  busy.value = true;
  try {
    await files.createFolder(name);
    showCreate.value = false;
    message.success('文件夹已创建');
  } catch (err) {
    message.error(err instanceof Error ? err.message : '创建失败');
  } finally {
    busy.value = false;
  }
}

async function submitRename(name: string) {
  const target = renameTarget.value;
  if (!target) return;
  busy.value = true;
  try {
    await files.rename(target.id, name);
    showRename.value = false;
    message.success('已重命名');
  } catch (err) {
    message.error(err instanceof Error ? err.message : '重命名失败');
  } finally {
    busy.value = false;
  }
}

async function submitOffline(urls: string[]) {
  busy.value = true;
  let done = 0;
  try {
    for (const url of urls) {
      try {
        await api.offlineAdd(url, files.parentId);
        done += 1;
      } catch (err) {
        message.error((err instanceof Error ? err.message : '添加失败') + '：' + url.slice(0, 48));
      }
    }
    if (done) message.success('已添加 ' + done + ' 个离线任务');
    if (done) showOffline.value = false;
  } finally {
    busy.value = false;
  }
}

async function submitHash(payload: { name: string; size: string; hash: string }) {
  busy.value = true;
  try {
    await api.importByHash({ ...payload, parent_id: files.parentId });
    showHash.value = false;
    message.success('秒传成功');
    await files.refresh();
  } catch (err) {
    message.error(err instanceof Error ? err.message : '导入失败');
  } finally {
    busy.value = false;
  }
}

async function onPick(targetId: string, targetName: string) {
  busy.value = true;
  try {
    const ids = files.selected.slice();
    if (pickerMode.value === 'copy') await files.copyTo(ids, targetId);
    else await files.moveTo(ids, targetId);
    showPicker.value = false;
    message.success('已' + (pickerMode.value === 'copy' ? '复制' : '移动') + '到「' + targetName + '」');
  } catch (err) {
    message.error(err instanceof Error ? err.message : '操作失败');
  } finally {
    busy.value = false;
  }
}

function isSelected(id: string) {
  return files.selected.includes(id);
}
</script>

<template>
  <div class="page">
    <div class="toolbar pe-panel">
      <div class="pe-row pe-grow">
        <n-button quaternary circle :loading="files.loading" title="刷新" @click="files.refresh()">
          <template #icon><n-icon><refresh-outline /></n-icon></template>
        </n-button>
        <n-button type="primary" secondary @click="showCreate = true">
          <template #icon><n-icon><add-outline /></n-icon></template>
          新建文件夹
        </n-button>
        <n-button secondary @click="showOffline = true">
          <template #icon><n-icon><cloud-download-outline /></n-icon></template>
          离线下载
        </n-button>
        <n-button quaternary @click="showHash = true">
          <template #icon><n-icon><link-outline /></n-icon></template>
          秒传导入
        </n-button>
      </div>

      <div class="pe-row">
        <n-input v-model:value="files.keyword" placeholder="在当前目录搜索" clearable style="width: 200px">
          <template #prefix><n-icon><search-outline /></n-icon></template>
        </n-input>
        <n-select v-model:value="sortValue" :options="SORT_OPTIONS" style="width: 160px" size="medium" />
        <n-button-group>
          <n-button :type="ui.view === 'list' ? 'primary' : 'default'" secondary @click="ui.view = 'list'">
            <template #icon><n-icon><list-outline /></n-icon></template>
          </n-button>
          <n-button :type="ui.view === 'grid' ? 'primary' : 'default'" secondary @click="ui.view = 'grid'">
            <template #icon><n-icon><grid-outline /></n-icon></template>
          </n-button>
        </n-button-group>
      </div>
    </div>

    <div class="crumbs">
      <template v-for="(crumb, index) in files.stack" :key="crumb.id || 'root'">
        <n-button text :type="index === files.stack.length - 1 ? 'default' : 'primary'" size="small" @click="files.goto(index)">
          {{ crumb.name }}
        </n-button>
        <n-icon v-if="index < files.stack.length - 1" size="13" class="crumb-sep"><chevron-forward-outline /></n-icon>
      </template>
      <n-tag v-if="files.loading" size="small" :bordered="false">加载中</n-tag>
      <span class="pe-muted" style="margin-left: auto">{{ files.totalCount }} 个项目</span>
    </div>

    <div v-if="files.selected.length" class="selection pe-panel">
      <span>已选 {{ files.selected.length }} 项</span>
      <div class="pe-row" style="margin-left: auto">
        <n-button size="small" type="error" secondary @click="confirmTrash(files.selectedItems)">
          <template #icon><n-icon><trash-outline /></n-icon></template>
          移入回收站
        </n-button>
        <n-button size="small" secondary @click="pickerMode = 'copy'; showPicker = true">复制到…</n-button>
        <n-button size="small" secondary @click="pickerMode = 'move'; showPicker = true">移动到…</n-button>
        <n-button size="small" quaternary @click="files.clearSelection()">取消选择</n-button>
      </div>
    </div>

    <div class="list-area pe-panel">
      <n-spin :show="files.loading">
        <n-empty v-if="files.error" :description="files.error" style="padding: 48px 0">
          <template #extra>
            <n-button size="small" @click="files.load()">重试</n-button>
          </template>
        </n-empty>

        <n-empty
          v-else-if="!files.loading && !files.filtered.length"
          :description="files.keyword ? '没有匹配的项目' : '这个文件夹是空的'"
          style="padding: 56px 0"
        />

        <!-- 列表视图 -->
        <div v-else-if="ui.view === 'list'" class="table" @click.self="files.clearSelection()">
          <div class="thead">
            <span class="cell-check">
              <n-checkbox :checked="allSelected" :indeterminate="files.selected.length > 0 && !allSelected" @update:checked="files.toggleAll()" />
            </span>
            <span class="cell-name">名称</span>
            <span class="cell-size">大小</span>
            <span class="cell-time">修改时间</span>
            <span class="cell-kind">类型</span>
          </div>
          <div
            v-for="file in files.filtered"
            :key="file.id"
            class="trow"
            :class="{ 'is-selected': isSelected(file.id) }"
            @click="files.toggle(file.id)"
            @dblclick="activate(file)"
            @contextmenu="openContext($event, file)"
          >
            <span class="cell-check" @click.stop>
              <n-checkbox :checked="isSelected(file.id)" @update:checked="files.toggle(file.id)" />
            </span>
            <span class="cell-name">
              <n-icon size="18" class="row-icon" :color="isFolder(file) ? '#e8a33d' : '#18a058'">
                <component :is="iconOf(file)" />
              </n-icon>
              <img v-if="thumbUrl(file)" :src="thumbUrl(file)" class="thumb" alt="" loading="lazy" />
              <span class="pe-ellipsis">{{ file.name }}</span>
              <n-tag v-if="file.phase && file.phase !== 'PHASE_TYPE_COMPLETE'" size="tiny" type="warning" :bordered="false">
                {{ file.phase.replace('PHASE_TYPE_', '') }}
              </n-tag>
            </span>
            <span class="cell-size pe-mono">{{ isFolder(file) ? '—' : formatBytes(file.size) }}</span>
            <span class="cell-time pe-muted">{{ formatDate(file.modified_time || file.created_time) }}</span>
            <span class="cell-kind pe-muted">{{ KIND_LABELS[fileKindOf(file)] }}</span>
          </div>
        </div>

        <!-- 网格视图 -->
        <div v-else class="grid-wrap">
          <div class="pe-grid">
            <div
              v-for="file in files.filtered"
              :key="file.id"
              class="pe-card-tile"
              :class="{ 'is-active': isSelected(file.id) }"
              @click="files.toggle(file.id)"
              @dblclick="activate(file)"
              @contextmenu="openContext($event, file)"
            >
              <div class="tile-preview">
                <img v-if="thumbUrl(file)" :src="thumbUrl(file)" alt="" loading="lazy" />
                <n-icon v-else size="34" :color="isFolder(file) ? '#e8a33d' : '#18a058'">
                  <component :is="iconOf(file)" />
                </n-icon>
                <n-button v-if="!isFolder(file)" class="tile-play" size="tiny" circle type="primary" @click.stop="openPreview(file)">
                  <template #icon><n-icon><play-outline /></n-icon></template>
                </n-button>
              </div>
              <div class="tile-name pe-ellipsis">{{ file.name }}</div>
              <div class="pe-muted">{{ isFolder(file) ? '文件夹' : formatBytes(file.size) }}</div>
            </div>
          </div>
        </div>
      </n-spin>

      <div v-if="files.nextToken && !files.loading" class="load-more">
        <n-button size="small" :loading="files.loadingMore" @click="files.loadMore()">加载更多</n-button>
      </div>
    </div>

    <n-dropdown
      trigger="manual"
      placement="bottom-start"
      :show="showContext"
      :x="contextX"
      :y="contextY"
      :options="contextOptions"
      @select="onContextSelect"
      @clickoutside="showContext = false"
    />

    <create-folder-dialog v-model:show="showCreate" :loading="busy" @submit="submitCreate" />
    <rename-dialog
      v-model:show="showRename"
      :initial="renameTarget?.name || ''"
      :loading="busy"
      @submit="submitRename"
    />
    <offline-add-dialog
      v-model:show="showOffline"
      :folder-name="files.current.name"
      :loading="busy"
      @submit="submitOffline"
    />
    <import-hash-dialog v-model:show="showHash" :folder-name="files.current.name" :loading="busy" @submit="submitHash" />
    <folder-picker-dialog
      v-model:show="showPicker"
      :title="pickerMode === 'copy' ? '复制到' : '移动到'"
      :loading="busy"
      @pick="onPick"
    />
    <preview-dialog v-model:show="showPreview" :file="previewFile" :proxy="ui.proxyDownload" :loading="previewLoading" />
  </div>
</template>

<style scoped>
.page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.toolbar {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  flex-wrap: wrap;
}

.crumbs {
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 0 4px;
  font-size: 13px;
}

.crumb-sep {
  opacity: 0.45;
}

.selection {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 8px 12px;
  font-size: 13px;
  border-color: #18a058;
}

.list-area {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 6px;
}

.table {
  min-width: 640px;
}

.thead,
.trow {
  display: grid;
  grid-template-columns: 40px minmax(220px, 1fr) 110px 160px 90px;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  font-size: 13px;
}

.thead {
  position: sticky;
  top: 0;
  z-index: 1;
  backdrop-filter: blur(6px);
  color: var(--n-text-color-3, #888);
  font-size: 12px;
  border-bottom: 1px solid var(--pe-border);
}

.trow {
  border-radius: 8px;
  cursor: default;
  user-select: none;
}

.trow:hover {
  background: rgba(128, 128, 128, 0.1);
}

.trow.is-selected {
  background: rgba(24, 160, 88, 0.14);
}

.cell-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.row-icon {
  flex: none;
}

.thumb {
  width: 26px;
  height: 26px;
  border-radius: 6px;
  object-fit: cover;
  flex: none;
}

.grid-wrap {
  padding: 10px;
}

.tile-preview {
  position: relative;
  height: 78px;
  display: flex;
  align-items: center;
  justify-content: center;
  border-radius: 8px;
  overflow: hidden;
  background: rgba(128, 128, 128, 0.08);
  margin-bottom: 8px;
}

.tile-preview img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.tile-play {
  position: absolute;
  right: 6px;
  bottom: 6px;
}

.tile-name {
  font-size: 13px;
  margin-bottom: 2px;
}

.load-more {
  text-align: center;
  padding: 12px;
}
</style>
