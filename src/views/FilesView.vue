<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  NAlert,
  NBreadcrumb,
  NBreadcrumbItem,
  NButton,
  NCard,
  NDropdown,
  NIcon,
  NInput,
  NSelect,
} from 'naive-ui';
import { AddOutline, CloudDownloadOutline, LinkOutline, RefreshOutline, SearchOutline } from '@vicons/ionicons5';
import { useFilesStore, SORT_OPTIONS } from '@/stores/files';
import { useUiStore } from '@/stores/ui';
import { useFileActions } from '@/composables/useFileActions';
import { useFileInteraction } from '@/composables/useFileInteraction';
import { isFolder } from '@/utils/format';
import type { PikPakFile } from '@/api/types';
import FileTable from '@/components/files/FileTable.vue';
import CreateFolderDialog from '@/components/dialogs/CreateFolderDialog.vue';
import RenameDialog from '@/components/dialogs/RenameDialog.vue';
import OfflineAddDialog from '@/components/dialogs/OfflineAddDialog.vue';
import ImportHashDialog from '@/components/dialogs/ImportHashDialog.vue';
import FolderPickerDialog from '@/components/dialogs/FolderPickerDialog.vue';
import PreviewDialog from '@/components/dialogs/PreviewDialog.vue';

const files = useFilesStore();
const ui = useUiStore();

const { busy, submitCreate, submitRename, submitOffline, submitHash, onPick, confirmTrash } = useFileActions();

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

const { enterFolder, openPreview, downloadFile, openSelected, downloadSelected, makeKeydownHandler } =
  useFileInteraction({
    previewFile,
    previewLoading,
    showPreview,
  });

const hasSelection = computed(() => files.selected.length > 0);
const oneSelected = computed(() => files.selected.length === 1);

const emptyText = computed(() => {
  if (files.keyword) return '没有匹配「' + files.keyword + '」的项目';
  return '这个文件夹是空的';
});

const selectionMenu = [
  { label: '复制到…', key: 'copy' },
  { label: '移动到…', key: 'move' },
];

const keydownHandler = makeKeydownHandler({
  preview: (file: PikPakFile) => void openPreview(file),
  rename: (file: PikPakFile) => {
    renameTarget.value = file;
    showRename.value = true;
  },
  trash: () => confirmTrash(files.selectedItems),
  dialogsOpen: () => showPreview.value || showCreate.value || showRename.value || showPicker.value,
});

onMounted(() => {
  if (!files.items.length) void files.load();
  window.addEventListener('keydown', keydownHandler);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', keydownHandler);
});

function onOpen(file: PikPakFile) {
  if (isFolder(file)) void enterFolder(file);
  else void openPreview(file);
}

function startCopyOrMove(mode: 'copy' | 'move') {
  if (!hasSelection.value) return;
  pickerMode.value = mode;
  showPicker.value = true;
}

function onTableAction(key: 'copy' | 'move' | 'trash' | 'restore' | 'delete', ids: string[]) {
  files.selected = ids;
  if (key === 'copy' || key === 'move') {
    pickerMode.value = key;
    showPicker.value = true;
    return;
  }
  if (key === 'trash') confirmTrash(files.selectedItems);
}

function openRename(file: PikPakFile) {
  renameTarget.value = file;
  showRename.value = true;
}

const renameSelected = () => {
  if (files.selectedItems[0]) openRename(files.selectedItems[0]);
};

/** 面包屑最后一段是当前目录，不给点击 */
function isCurrentCrumb(index: number) {
  return index === files.stack.length - 1;
}
</script>

<template>
  <div class="page files-page">
    <div class="path-row">
      <n-breadcrumb class="crumbs">
        <n-breadcrumb-item v-for="(crumb, index) in files.stack" :key="crumb.id || 'root'">
          <span v-if="isCurrentCrumb(index)" class="crumb-current">{{ crumb.name }}</span>
          <a v-else class="crumb-link" @click="files.goto(index)">{{ crumb.name }}</a>
        </n-breadcrumb-item>
      </n-breadcrumb>

      <span class="grow" />

      <n-input v-model:value="files.keyword" placeholder="搜索当前目录" clearable size="small" class="search-input">
        <template #prefix><n-icon :size="14"><search-outline /></n-icon></template>
      </n-input>
      <n-select v-model:value="files.sort" :options="SORT_OPTIONS" size="small" class="sort-select" />
      <n-button quaternary circle size="small" :disabled="files.loading" aria-label="刷新" @click="files.refresh()">
        <template #icon><n-icon :class="{ spin: files.loading }"><refresh-outline /></n-icon></template>
      </n-button>
    </div>

    <n-alert v-if="files.error" type="error" :bordered="false">
      <div class="row">
        <span>{{ files.error }}</span>
        <span class="grow" />
        <n-button size="small" @click="files.load()">重试</n-button>
      </div>
    </n-alert>

    <n-card size="small" class="list-card" content-style="padding: 0">
      <template #header>
        <span>全部文件</span><span class="card-count">{{ files.totalCount }}</span>
      </template>
      <template #header-extra>
        <div class="row header-actions">
          <n-button type="primary" size="small" @click="showCreate = true">
            <template #icon><n-icon :size="15"><add-outline /></n-icon></template>
            新建文件夹
          </n-button>
          <n-button size="small" secondary @click="showOffline = true">
            <template #icon><n-icon :size="15"><cloud-download-outline /></n-icon></template>
            离线下载
          </n-button>
          <n-button size="small" quaternary @click="showHash = true">
            <template #icon><n-icon :size="15"><link-outline /></n-icon></template>
            秒传导入
          </n-button>
        </div>
      </template>

      <file-table
        :files="files.filtered"
        :selected="files.selected"
        :loading="files.loading"
        :empty-text="emptyText"
        @update:selected="(ids: string[]) => (files.selected = ids)"
        @open="onOpen"
        @preview="openPreview"
        @download="downloadFile"
        @rename="openRename"
        @action="onTableAction"
      />

      <div class="table-foot">
        <span>
          共 <span class="num">{{ files.totalCount }}</span> 项<template v-if="hasSelection">
            · 已选 <span class="num">{{ files.selected.length }}</span> 项</template
          >
        </span>
        <n-button v-if="files.nextToken" size="small" quaternary :disabled="files.loadingMore" @click="files.loadMore()">
          <template #icon><n-icon :class="{ spin: files.loadingMore }"><refresh-outline /></n-icon></template>
          加载更多
        </n-button>
      </div>
    </n-card>

    <transition name="sel">
      <div v-if="hasSelection" class="sel-bar">
        <span class="sel-count">已选 <span class="num">{{ files.selected.length }}</span> 项</span>
        <span class="sel-divider" />
        <n-button size="small" text :disabled="!oneSelected" @click="openSelected">打开</n-button>
        <n-button size="small" text @click="downloadSelected">下载</n-button>
        <n-button size="small" text :disabled="!oneSelected" @click="renameSelected">重命名</n-button>
        <n-dropdown
          :options="selectionMenu"
          trigger="click"
          @select="(key: string) => startCopyOrMove(key as 'copy' | 'move')"
        >
          <n-button size="small" text>复制 / 移动</n-button>
        </n-dropdown>
        <n-button size="small" text type="error" @click="confirmTrash(files.selectedItems)">移入回收站</n-button>
        <span class="sel-divider" />
        <n-button size="small" text class="sel-close" @click="files.clearSelection()">取消</n-button>
      </div>
    </transition>
  </div>

  <create-folder-dialog v-model:show="showCreate" :loading="busy" @submit="submitCreate" />
  <rename-dialog
    v-model:show="showRename"
    :initial="renameTarget?.name || ''"
    :loading="busy"
    @submit="(name: string) => { if (renameTarget) { void submitRename(renameTarget.id, name); showRename = false; } }"
  />
  <offline-add-dialog v-model:show="showOffline" :folder-name="files.current.name" :loading="busy" @submit="submitOffline" />
  <import-hash-dialog v-model:show="showHash" :folder-name="files.current.name" :loading="busy" @submit="submitHash" />
  <folder-picker-dialog
    v-model:show="showPicker"
    :title="pickerMode === 'copy' ? '复制到' : '移动到'"
    :loading="busy"
    @pick="(targetId: string, targetName: string) => { void onPick(pickerMode, targetId, targetName); showPicker = false; }"
  />
  <preview-dialog v-model:show="showPreview" :file="previewFile" :proxy="ui.proxyDownload" :loading="previewLoading" />
</template>

<style scoped lang="scss">
.path-row {
  display: flex;
  align-items: center;
  gap: 8px;
  min-height: 30px;
  flex-wrap: wrap;
}

.crumbs {
  font-size: 12.5px;
}

.crumb-current {
  color: var(--app-text);
  font-weight: 500;
}

.crumb-link {
  color: var(--app-text-3);
  cursor: pointer;
}

.crumb-link:hover {
  color: var(--app-text);
}

.search-input {
  width: 200px;
}

.sort-select {
  width: 118px;
}

.list-card {
  overflow: hidden;
}

.header-actions {
  flex-wrap: nowrap;
}

.sel-bar {
  position: fixed;
  left: 50%;
  bottom: 20px;
  transform: translateX(-50%);
  z-index: 30;
  display: flex;
  align-items: center;
  gap: 4px;
  padding: 6px 8px 6px 12px;
  border-radius: 10px;
  border: 1px solid var(--app-border);
  background: color-mix(in srgb, var(--app-surface) 94%, transparent);
  backdrop-filter: blur(10px);
  box-shadow:
    var(--app-shadow-lg),
    inset 2px 0 0 var(--app-brand);
  white-space: nowrap;
}

.sel-count {
  color: var(--app-text-2);
  font-size: 12px;
  margin-right: 2px;
}

.sel-divider {
  width: 1px;
  height: 14px;
  background: var(--app-border);
  margin: 0 4px;
}

.sel-close {
  color: var(--app-text-3);
}

.sel-enter-active,
.sel-leave-active {
  transition: opacity 0.14s ease, transform 0.14s ease;
}

.sel-enter-from,
.sel-leave-to {
  opacity: 0;
  transform: translateX(-50%) translateY(6px);
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .search-input {
    width: 150px;
  }

  .sort-select {
    width: 104px;
  }

  .header-actions {
    flex-wrap: wrap;
  }

  .sel-bar {
    max-width: calc(100vw - 20px);
    overflow-x: auto;
    scrollbar-width: none;
  }
}
</style>
