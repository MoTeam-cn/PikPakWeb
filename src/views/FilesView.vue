<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  NButton,
  NDropdown,
  NEmpty,
  NSpin,
  useDialog,
  useMessage,
  type DropdownOption,
} from 'naive-ui';

import { api } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { useFilesStore } from '@/stores/files';
import { useUiStore } from '@/stores/ui';
import { useFileActions } from '@/composables/useFileActions';
import { isFolder } from '@/utils/format';
import { useFileInteraction } from '@/composables/useFileInteraction';
import FileTable from '@/components/files/FileTable.vue';
import FilesToolbar from '@/components/files/FilesToolbar.vue';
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

const previewFileRef = previewFile;
const { showContext, contextX, contextY, contextFile, enterFolder, onClickRow, openPreview, downloadFile, openSelected, downloadSelected, openContext, makeKeydownHandler } = useFileInteraction({
  previewFile: previewFileRef,
  previewLoading,
  showPreview,
});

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

const keydownHandler = makeKeydownHandler({
  preview: (f: PikPakFile) => void openPreview(f),
  rename: (f: PikPakFile) => {
    renameTarget.value = f;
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

/* ---------- 交互：单击进文件夹，单击选文件，双击预览 ---------- */



function onDblClickRow(file: PikPakFile) {
  if (isFolder(file)) void enterFolder(file);
  else void openPreview(file);
}






/* ---------- 右键菜单 ---------- */



/* ---------- 写操作 ---------- */

// 写操作全部在 useFileActions（composable）里，此处只做对话框开关与参数传递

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
    <files-toolbar
      :loading="files.loading"
      :selection-count="files.selected.length"
      :selection-items="files.selectedItems"
      @refresh="files.refresh()"
      @create-folder="showCreate = true"
      @offline="showOffline = true"
      @import-hash="showHash = true"
      @open="openSelected"
      @download="downloadSelected"
      @rename="renameTarget = $event; showRename = true"
      @copy-move="startCopyOrMove"
      @trash="confirmTrash(files.selectedItems)"
      @clear-selection="files.clearSelection()"
      @goto="files.goto"
    />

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
        <file-table
          v-if="files.filtered.length"
          :files="files.filtered"
          :selected="files.selected"
          @click-row="onClickRow"
          @dblclick-row="onDblClickRow"
          @context="openContext"
          @preview="openPreview"
          @download="downloadFile"
          @toggle="files.toggle"
          @enter="enterFolder"
          @toggle-all="files.toggleAll()"
        />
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
      @select="(key: string) => { showContext = false; const file = contextFile; if (!file) return; if (key === 'open') void (isFolder(file) ? enterFolder(file) : openPreview(file)); if (key === 'download') void downloadFile(file); if (key === 'rename') { renameTarget = file; showRename = true; } if (key === 'copy' || key === 'move') { pickerMode = key; showPicker = true; } if (key === 'trash') confirmTrash(files.selectedItems.length ? files.selectedItems : [file]); }"
      @clickoutside="showContext = false"
    />

    <create-folder-dialog v-model:show="showCreate" :loading="busy" @submit="submitCreate" />
    <rename-dialog v-model:show="showRename" :initial="renameTarget?.name || ''" :loading="busy" @submit="(name: string) => { if (renameTarget) { void submitRename(renameTarget.id, name); showRename = false; } }" />
    <offline-add-dialog v-model:show="showOffline" :folder-name="files.current.name" :loading="busy" @submit="submitOffline" />
    <import-hash-dialog v-model:show="showHash" :folder-name="files.current.name" :loading="busy" @submit="submitHash" />
    <folder-picker-dialog
      v-model:show="showPicker"
      :title="pickerMode === 'copy' ? '复制到' : '移动到'"
      :loading="busy"
      @pick="(targetId: string, targetName: string) => { void onPick(pickerMode, targetId, targetName); showPicker = false; }"
    />
    <preview-dialog v-model:show="showPreview" :file="previewFile" :proxy="ui.proxyDownload" :loading="previewLoading" />
  </div>
</template>

<style scoped lang="scss">
@use "@/styles/views/files";
</style>
