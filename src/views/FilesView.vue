<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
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
  ArrowUpOutline,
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
  },
});

const allSelected = computed(() => files.filtered.length > 0 && files.selected.length === files.filtered.length);
const hasSelection = computed(() => files.selected.length > 0);
const oneSelected = computed(() => files.selected.length === 1);

const contextOptions = computed<DropdownOption[]>(() => {
  const file = contextFile.value;
  const folder = file ? isFolder(file) : false;
  return [
    { label: folder ? '打开文件夹' : '预览', key: 'open' },
    ...(folder ? [] : [{ label: '下载到本地', key: 'download' }]),
    { type: 'divider', key: 'd1' },
    { label: '重命名', key: 'rename' },
    { label: '复制到…', key: 'copy' },
    { label: '移动到…', key: 'move' },
    { type: 'divider', key: 'd2' },
    { label: '移入回收站', key: 'trash' },
  ];
});

const selectionOptions: DropdownOption[] = [
  { label: '复制到…', key: 'copy' },
  { label: '移动到…', key: 'move' },
];

onMounted(() => {
  if (!files.items.length) void files.load();
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
});

function iconOf(file: PikPakFile) {
  return ICONS[fileKindOf(file)];
}

/* ---------- 交互：单击进文件夹，单击选文件，双击预览 ---------- */

async function enterFolder(folder: PikPakFile) {
  await files.open(folder);
  files.clearSelection();
  window.scrollTo({ top: 0 });
}

function onClickRow(file: PikPakFile, event: MouseEvent) {
  if (isFolder(file)) {
    void enterFolder(file);
    return;
  }
  if (event.ctrlKey || event.metaKey) files.toggle(file.id);
  else files.selected = [file.id];
}

function onDblClickRow(file: PikPakFile) {
  if (isFolder(file)) void enterFolder(file);
  else void openPreview(file);
}

async function openSelected() {
  const first = files.selectedItems[0];
  if (!first) return;
  if (isFolder(first)) await enterFolder(first);
  else await openPreview(first);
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
    window.open(ui.proxyDownload ? streamUrl(link, target.name) : link, '_blank', 'noopener');
  } catch (err) {
    message.error(err instanceof Error ? err.message : '下载失败');
  }
}

function downloadSelected() {
  const targets = files.selectedItems.filter((item) => !isFolder(item));
  if (!targets.length) {
    message.warning('请选择文件（文件夹无法直接下载）');
    return;
  }
  targets.forEach((item, index) => window.setTimeout(() => void downloadFile(item), index * 400));
}

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  if (target && ['INPUT', 'TEXTAREA'].includes(target.tagName)) return;
  if (showPreview.value || showCreate.value || showRename.value || showPicker.value) return;

  if (event.key === 'Backspace' || (event.altKey && event.key === 'ArrowLeft')) {
    event.preventDefault();
    void files.goUp();
    return;
  }
  if (event.key === 'Enter') {
    event.preventDefault();
    void openSelected();
    return;
  }
  if (event.key === 'Delete' && hasSelection.value) {
    event.preventDefault();
    confirmTrash(files.selectedItems);
    return;
  }
  if (event.key === 'F2' && oneSelected.value) {
    event.preventDefault();
    renameTarget.value = files.selectedItems[0];
    showRename.value = true;
  }
}

/* ---------- 右键菜单 ---------- */

function openContext(event: MouseEvent, file: PikPakFile) {
  event.preventDefault();
  if (!files.selected.includes(file.id)) files.selected = [file.id];
  contextFile.value = file;
  contextX.value = event.clientX;
  contextY.value = event.clientY;
  showContext.value = true;
}

function onContextSelect(key: string) {
  showContext.value = false;
  const file = contextFile.value;
  if (!file) return;
  if (key === 'open') void (isFolder(file) ? enterFolder(file) : openPreview(file));
  if (key === 'download') void downloadFile(file);
  if (key === 'rename') {
    renameTarget.value = file;
    showRename.value = true;
  }
  if (key === 'copy' || key === 'move') {
    pickerMode.value = key;
    showPicker.value = true;
  }
  if (key === 'trash') confirmTrash(files.selectedItems.length ? files.selectedItems : [file]);
}

/* ---------- 写操作 ---------- */

function confirmTrash(targets: PikPakFile[]) {
  if (!targets.length) return;
  const preview = targets.slice(0, 2).map((item) => item.name).join('、');
  dialog.warning({
    title: '移入回收站',
    content: '将 ' + targets.length + ' 个项目移入回收站？' + (targets.length <= 2 ? infoOrEmpty(preview) : ''),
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

function infoOrEmpty(text: string) {
  return text ? '（' + text + '）' : '';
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
        message.error((err instanceof Error ? err.message : '添加失败') + '：' + url.slice(0, 40));
      }
    }
    if (done) {
      message.success('已添加 ' + done + ' 个离线任务');
      showOffline.value = false;
    }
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

function startCopyOrMove(mode: 'copy' | 'move') {
  if (!hasSelection.value) return;
  pickerMode.value = mode;
  showPicker.value = true;
}

function isSelected(id: string) {
  return files.selected.includes(id);
}
</script>

<template>
  <div class="page">
    <!-- 顶部：导航 + 搜索 + 视图 -->
    <div class="bar pe-panel">
      <n-tooltip trigger="hover">
        <template #trigger>
          <n-button quaternary circle :disabled="files.stack.length <= 1" @click="files.goUp()">
            <template #icon><n-icon><arrow-up-outline /></n-icon></template>
          </n-button>
        </template>
        返回上级（Backspace）
      </n-tooltip>

      <div class="crumbs pe-grow">
        <template v-for="(crumb, index) in files.stack" :key="crumb.id || 'root'">
          <button
            class="crumb"
            :class="{ 'is-current': index === files.stack.length - 1 }"
            @click="files.goto(index)"
          >
            {{ crumb.name }}
          </button>
          <n-icon v-if="index < files.stack.length - 1" size="12" class="crumb-sep"><chevron-forward-outline /></n-icon>
        </template>
      </div>

      <n-input v-model:value="files.keyword" placeholder="在当前目录搜索" clearable size="small" style="width: 180px">
        <template #prefix><n-icon><search-outline /></n-icon></template>
      </n-input>
      <n-select v-model:value="sortValue" :options="SORT_OPTIONS" size="small" style="width: 150px" />
      <n-button-group size="small">
        <n-button :type="ui.view === 'list' ? 'primary' : 'default'" secondary @click="ui.view = 'list'">
          <template #icon><n-icon><list-outline /></n-icon></template>
        </n-button>
        <n-button :type="ui.view === 'grid' ? 'primary' : 'default'" secondary @click="ui.view = 'grid'">
          <template #icon><n-icon><grid-outline /></n-icon></template>
        </n-button>
      </n-button-group>
      <n-button quaternary circle size="small" :loading="files.loading" title="刷新" @click="files.refresh()">
        <template #icon><n-icon><refresh-outline /></n-icon></template>
      </n-button>
    </div>

    <!-- 操作区：默认是新建类动作，有选中项时切换成对选中项的动作 -->
    <div class="bar pe-panel actions">
      <template v-if="!hasSelection">
        <n-button type="primary" size="small" @click="showCreate = true">
          <template #icon><n-icon><add-outline /></n-icon></template>
          新建文件夹
        </n-button>
        <n-button size="small" secondary @click="showOffline = true">
          <template #icon><n-icon><cloud-download-outline /></n-icon></template>
          离线下载
        </n-button>
        <n-button size="small" quaternary @click="showHash = true">
          <template #icon><n-icon><link-outline /></n-icon></template>
          秒传导入
        </n-button>
        <span class="pe-muted hint">单击文件夹进入 · 单击文件选中 · 双击文件预览</span>
      </template>

      <template v-else>
        <span class="selected-count">已选 {{ files.selected.length }} 项</span>
        <n-button size="small" secondary :disabled="!oneSelected" @click="openSelected">
          <template #icon><n-icon><play-outline /></n-icon></template>
          打开
        </n-button>
        <n-button size="small" secondary @click="downloadSelected">
          <template #icon><n-icon><download-outline /></n-icon></template>
          下载
        </n-button>
        <n-button size="small" secondary :disabled="!oneSelected" @click="renameTarget = files.selectedItems[0]; showRename = true">
          <template #icon><n-icon><create-outline /></n-icon></template>
          重命名
        </n-button>
        <n-dropdown :options="selectionOptions" trigger="click" @select="(key: string) => startCopyOrMove(key as 'copy' | 'move')">
          <n-button size="small" quaternary>复制/移动…</n-button>
        </n-dropdown>
        <n-button size="small" type="error" secondary @click="confirmTrash(files.selectedItems)">
          <template #icon><n-icon><trash-outline /></n-icon></template>
          移入回收站
        </n-button>
        <n-button size="small" quaternary @click="files.clearSelection()">取消选择</n-button>
      </template>
    </div>

    <!-- 内容区 -->
    <div class="content pe-panel">
      <n-spin :show="files.loading">
        <div v-if="files.error" class="state">
          <n-empty :description="files.error">
            <template #extra>
              <n-button size="small" @click="files.load()">重试</n-button>
            </template>
          </n-empty>
        </div>

        <div v-else-if="!files.loading && !files.filtered.length" class="state">
          <n-empty :description="files.keyword ? '没有匹配「' + files.keyword + '」的项目' : '这个文件夹是空的'">
            <template #extra>
              <div class="pe-row" style="justify-content: center">
                <n-button size="small" type="primary" @click="showCreate = true">新建文件夹</n-button>
                <n-button size="small" secondary @click="showOffline = true">离线下载</n-button>
              </div>
            </template>
          </n-empty>
        </div>

        <!-- 列表 -->
        <div v-else-if="ui.view === 'list'" class="table">
          <div class="thead">
            <span class="c-check">
              <n-checkbox
                :checked="allSelected"
                :indeterminate="files.selected.length > 0 && !allSelected"
                @update:checked="files.toggleAll()"
              />
            </span>
            <span class="c-name">名称</span>
            <span class="c-size">大小</span>
            <span class="c-time">修改时间</span>
            <span class="c-act">操作</span>
          </div>

          <div
            v-for="file in files.filtered"
            :key="file.id"
            class="trow"
            :class="{ 'is-selected': isSelected(file.id), 'is-folder': isFolder(file) }"
            @click="onClickRow(file, $event)"
            @dblclick="onDblClickRow(file)"
            @contextmenu="openContext($event, file)"
          >
            <span class="c-check" @click.stop>
              <n-checkbox :checked="isSelected(file.id)" @update:checked="files.toggle(file.id)" />
            </span>

            <span class="c-name">
              <n-icon size="20" class="row-icon" :color="isFolder(file) ? '#e8a33d' : '#18a058'">
                <component :is="iconOf(file)" />
              </n-icon>
              <img v-if="thumbUrl(file)" :src="thumbUrl(file)" class="thumb" alt="" loading="lazy" />
              <span class="pe-ellipsis name-text" :title="file.name">{{ file.name }}</span>
              <n-tag v-if="file.phase && file.phase !== 'PHASE_TYPE_COMPLETE'" size="tiny" type="warning" :bordered="false">
                {{ file.phase.replace('PHASE_TYPE_', '') }}
              </n-tag>
            </span>

            <span class="c-size pe-mono">{{ isFolder(file) ? '—' : formatBytes(file.size) }}</span>
            <span class="c-time pe-muted">{{ formatDate(file.modified_time || file.created_time) }}</span>
            <span class="c-act" @click.stop>
              <span class="row-actions">
                <n-button v-if="isFolder(file)" quaternary size="tiny" @click="enterFolder(file)">进入</n-button>
                <template v-else>
                  <n-button quaternary size="tiny" @click="openPreview(file)">预览</n-button>
                  <n-button quaternary size="tiny" @click="downloadFile(file)">下载</n-button>
                </template>
                <n-button quaternary size="tiny" @click="openContext($event as MouseEvent, file)">更多</n-button>
              </span>
              <span class="pe-muted kind">{{ KIND_LABELS[fileKindOf(file)] }}</span>
            </span>
          </div>
        </div>

        <!-- 网格 -->
        <div v-else class="grid-wrap">
          <div class="pe-grid">
            <div
              v-for="file in files.filtered"
              :key="file.id"
              class="pe-card-tile"
              :class="{ 'is-active': isSelected(file.id) }"
              @click="onClickRow(file, $event)"
              @dblclick="onDblClickRow(file)"
              @contextmenu="openContext($event, file)"
            >
              <div class="tile-preview">
                <img v-if="thumbUrl(file)" :src="thumbUrl(file)" alt="" loading="lazy" />
                <n-icon v-else size="34" :color="isFolder(file) ? '#e8a33d' : '#18a058'">
                  <component :is="iconOf(file)" />
                </n-icon>
                <n-checkbox
                  class="tile-check"
                  :checked="isSelected(file.id)"
                  @click.stop
                  @update:checked="files.toggle(file.id)"
                />
              </div>
              <div class="tile-name pe-ellipsis" :title="file.name">{{ file.name }}</div>
              <div class="pe-muted">{{ isFolder(file) ? '文件夹' : formatBytes(file.size) }}</div>
            </div>
          </div>
        </div>
      </n-spin>

      <div v-if="files.nextToken && !files.loading" class="load-more">
        <n-button size="small" :loading="files.loadingMore" @click="files.loadMore()">加载更多</n-button>
      </div>
    </div>

    <div class="footer pe-muted">
      共 {{ files.totalCount }} 项
      <template v-if="hasSelection"> · 已选 {{ files.selected.length }} 项</template>
      <template v-if="files.keyword"> · 匹配 {{ files.filtered.length }} 项</template>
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
    <rename-dialog v-model:show="showRename" :initial="renameTarget?.name || ''" :loading="busy" @submit="submitRename" />
    <offline-add-dialog v-model:show="showOffline" :folder-name="files.current.name" :loading="busy" @submit="submitOffline" />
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

<style scoped lang="scss">
.page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding-bottom: 2px;
}

.bar {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  flex-wrap: wrap;
}

.actions .hint {
  margin-left: auto;
}

.selected-count {
  font-size: 13px;
  font-weight: 500;
  color: #18a058;
}

.crumbs {
  display: flex;
  align-items: center;
  gap: 2px;
  flex-wrap: wrap;
  min-width: 0;
}

.crumb {
  border: 0;
  background: transparent;
  color: inherit;
  font-size: 13px;
  padding: 3px 6px;
  border-radius: 6px;
  cursor: pointer;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.crumb:hover {
  background: rgba(128, 128, 128, 0.14);
}

.crumb.is-current {
  font-weight: 600;
}

.crumb-sep {
  opacity: 0.4;
}

.content {
  flex: 1 1 auto;
  min-height: 0;
  overflow: auto;
  padding: 4px;
}

.state {
  padding: 56px 0;
}

.thead,
.trow {
  display: grid;
  grid-template-columns: 40px minmax(240px, 1fr) 110px 150px 190px;
  align-items: center;
  gap: 8px;
  padding: 0 10px;
  font-size: 13px;
}

.thead {
  position: sticky;
  top: 0;
  z-index: 2;
  height: 36px;
  background: var(--pe-panel);
  color: var(--n-text-color-3, #888);
  font-size: 12px;
  border-bottom: 1px solid var(--pe-border);
}

.trow {
  height: 52px;
  border-radius: 8px;
  cursor: default;
  user-select: none;
}

.trow.is-folder {
  cursor: pointer;
}

.trow:hover {
  background: rgba(128, 128, 128, 0.1);
}

.trow.is-selected {
  background: rgba(24, 160, 88, 0.14);
}

.c-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.name-text {
  font-size: 13.5px;
}

.row-icon {
  flex: none;
}

.thumb {
  width: 30px;
  height: 30px;
  border-radius: 6px;
  object-fit: cover;
  flex: none;
}

.c-act {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

.row-actions {
  display: none;
  gap: 2px;
}

.trow:hover .row-actions {
  display: inline-flex;
}

.trow:hover .kind {
  display: none;
}

.grid-wrap {
  padding: 10px;
}

.tile-preview {
  position: relative;
  height: 84px;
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

.tile-check {
  position: absolute;
  top: 6px;
  left: 6px;
  opacity: 0;
  transition: opacity 0.15s ease;
}

.pe-card-tile:hover .tile-check,
.pe-card-tile.is-active .tile-check {
  opacity: 1;
}

.tile-name {
  font-size: 13px;
  margin-bottom: 2px;
}

.load-more {
  text-align: center;
  padding: 14px;
}

.footer {
  font-size: 12px;
  padding: 0 4px 4px;
}
</style>
