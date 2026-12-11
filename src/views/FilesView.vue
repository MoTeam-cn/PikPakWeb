<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  NAlert,
  NButton,
  NCard,
  NDropdown,
  NFlex,
  NIcon,
  NInput,
  NSelect,
  NText,
} from 'naive-ui';
import {
  AddOutline,
  CloudDownloadOutline,
  LinkOutline,
  RefreshOutline,
  SearchOutline,
} from '@vicons/ionicons5';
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
</script>

<template>
  <div class="files-page">
    <div class="page-bar">
      <n-flex align="center" :size="8">
        <n-button type="primary" size="small" @click="showCreate = true">
          <template #icon><n-icon><add-outline /></n-icon></template>
          新建文件夹
        </n-button>
        <n-button secondary size="small" @click="showOffline = true">
          <template #icon><n-icon><cloud-download-outline /></n-icon></template>
          离线下载
        </n-button>
        <n-button quaternary size="small" @click="showHash = true">
          <template #icon><n-icon><link-outline /></n-icon></template>
          秒传导入
        </n-button>
      </n-flex>

      <n-flex align="center" :size="8">
        <n-input
          v-model:value="files.keyword"
          placeholder="搜索当前目录"
          clearable
          size="small"
          class="search-input"
        >
          <template #prefix><n-icon><search-outline /></n-icon></template>
        </n-input>
        <n-select v-model:value="files.sort" :options="SORT_OPTIONS" size="small" class="sort-select" />
        <n-button quaternary circle size="small" :disabled="files.loading" aria-label="刷新" @click="files.refresh()">
          <template #icon><n-icon :class="{ spin: files.loading }"><refresh-outline /></n-icon></template>
        </n-button>
      </n-flex>
    </div>

    <n-alert v-if="files.error" type="error" :bordered="false">
      <n-flex align="center" justify="space-between" :size="12">
        <n-text>{{ files.error }}</n-text>
        <n-button size="small" @click="files.load()">重试</n-button>
      </n-flex>
    </n-alert>

    <div class="surface">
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
      <div class="surface-foot">
        <span>
          共 {{ files.totalCount }} 项<template v-if="hasSelection"> · 已选 {{ files.selected.length }} 项</template>
        </span>
        <n-button v-if="files.nextToken" size="small" quaternary :loading="files.loadingMore" @click="files.loadMore()">
          加载更多
        </n-button>
      </div>
    </div>

    <transition name="sel-bar">
      <div v-if="hasSelection" class="selection-bar" :style="{ left: ui.collapsed ? '68px' : '236px' }">
        <n-card size="small" :bordered="true" class="selection-card" content-style="padding: 7px 10px;">
          <n-flex align="center" :size="6">
            <span class="sel-count">已选 {{ files.selected.length }} 项</span>
            <span class="sel-sep" />
            <n-button size="small" quaternary :disabled="!oneSelected" @click="openSelected">打开</n-button>
            <n-button size="small" quaternary @click="downloadSelected">下载</n-button>
            <n-button size="small" quaternary :disabled="!oneSelected" @click="renameSelected">重命名</n-button>
            <n-dropdown
              :options="selectionMenu"
              trigger="click"
              @select="(key: string) => startCopyOrMove(key as 'copy' | 'move')"
            >
              <n-button size="small" quaternary>复制 / 移动</n-button>
            </n-dropdown>
            <n-button size="small" quaternary type="error" @click="confirmTrash(files.selectedItems)">移入回收站</n-button>
            <span class="sel-sep" />
            <n-button size="small" text @click="files.clearSelection()">取消</n-button>
          </n-flex>
        </n-card>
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
.files-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.page-bar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
}

.search-input {
  width: 220px;
}

.sort-select {
  width: 146px;
}

.surface {
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: 10px;
  box-shadow: var(--app-shadow-sm);
  overflow: hidden;
}

.surface-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 42px;
  padding: 0 14px;
  border-top: 1px solid var(--app-border-soft);
  font-size: 12px;
  color: var(--app-text-3);
  font-variant-numeric: tabular-nums;
}

.selection-bar {
  position: fixed;
  right: 0;
  bottom: 26px;
  display: flex;
  justify-content: center;
  z-index: 30;
  pointer-events: none;
}

.selection-card {
  width: max-content;
  pointer-events: auto;
  box-shadow: var(--app-shadow-lg);
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.sel-count {
  font-size: 12px;
  font-weight: 600;
  color: var(--app-brand);
  white-space: nowrap;
  padding: 0 2px;
}

.sel-sep {
  width: 1px;
  height: 16px;
  background: var(--app-border);
  margin: 0 2px;
}

.sel-bar-enter-active,
.sel-bar-leave-active {
  transition: opacity 0.16s ease, transform 0.16s ease;
}

.sel-bar-enter-from,
.sel-bar-leave-to {
  opacity: 0;
  transform: translateY(8px);
}

.sel-bar-enter-to,
.sel-bar-leave-from {
  opacity: 1;
  transform: translateY(0);
}
</style>
