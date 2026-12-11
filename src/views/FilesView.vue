<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  NAlert,
  NBreadcrumb,
  NBreadcrumbItem,
  NButton,
  NCard,
  NDropdown,
  NFlex,
  NIcon,
  NInput,
  NSelect,
  NSpace,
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
</script>

<template>
  <n-card size="small" :bordered="true">
    <template #header>
      <div class="page-header">
        <n-breadcrumb>
          <n-breadcrumb-item v-for="(crumb, index) in files.stack" :key="crumb.id || 'root'">
            <n-button
              v-if="index < files.stack.length - 1"
              text
              type="primary"
              size="small"
              @click="files.goto(index)"
            >
              {{ crumb.name }}
            </n-button>
            <n-text v-else>{{ crumb.name }}</n-text>
          </n-breadcrumb-item>
        </n-breadcrumb>

        <n-flex align="center" :size="8">
          <n-input
            v-model:value="files.keyword"
            placeholder="搜索当前目录"
            clearable
            size="small"
            style="width: 200px"
          >
            <template #prefix><n-icon><search-outline /></n-icon></template>
          </n-input>
          <n-select v-model:value="files.sort" :options="SORT_OPTIONS" size="small" style="width: 160px" />
          <n-button quaternary circle size="small" :loading="files.loading" @click="files.refresh()">
            <template #icon><n-icon><refresh-outline /></n-icon></template>
          </n-button>
        </n-flex>
      </div>
    </template>

    <n-space vertical :size="12">
      <n-flex align="center" :size="8">
        <template v-if="!hasSelection">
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
        </template>

        <template v-else>
          <n-text depth="2">已选 {{ files.selected.length }} 项</n-text>
          <n-button size="small" secondary :disabled="!oneSelected" @click="openSelected">打开</n-button>
          <n-button size="small" secondary @click="downloadSelected">下载</n-button>
          <n-button
            size="small"
            secondary
            :disabled="!oneSelected"
            @click="renameTarget = files.selectedItems[0]; showRename = true"
          >
            重命名
          </n-button>
          <n-dropdown
            :options="selectionMenu"
            trigger="click"
            @select="(key: string) => startCopyOrMove(key as 'copy' | 'move')"
          >
            <n-button size="small" secondary>复制 / 移动</n-button>
          </n-dropdown>
          <n-button size="small" type="error" secondary @click="confirmTrash(files.selectedItems)">
            移入回收站
          </n-button>
          <n-button size="small" quaternary @click="files.clearSelection()">取消选择</n-button>
        </template>
      </n-flex>

      <n-alert v-if="files.error" type="error" :bordered="false">
        <n-flex align="center" justify="space-between" :size="12">
          <n-text>{{ files.error }}</n-text>
          <n-button size="small" @click="files.load()">重试</n-button>
        </n-flex>
      </n-alert>

      <file-table
        :files="files.filtered"
        :selected="files.selected"
        :loading="files.loading"
        :empty-text="emptyText"
        @update:selected="(ids: string[]) => (files.selected = ids)"
        @open="onOpen"
        @preview="openPreview"
        @download="downloadFile"
        @rename="(file: PikPakFile) => { renameTarget = file; showRename = true; }"
        @action="onTableAction"
      />

      <n-flex align="center" justify="space-between">
        <n-text depth="3">
          共 {{ files.totalCount }} 项<template v-if="hasSelection"> · 已选 {{ files.selected.length }} 项</template>
        </n-text>
        <n-button v-if="files.nextToken" size="small" :loading="files.loadingMore" @click="files.loadMore()">
          加载更多
        </n-button>
      </n-flex>
    </n-space>
  </n-card>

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
.page-header {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 12px;
}
</style>
