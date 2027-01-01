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
import { RefreshOutline, SearchOutline } from '@vicons/ionicons5';
import { useFilesStore, SORT_OPTIONS } from '@/stores/files';
import { useSessionStore } from '@/stores/session';
import { useUiStore } from '@/stores/ui';
import { useFileActions } from '@/composables/useFileActions';
import { useFileInteraction } from '@/composables/useFileInteraction';
import { useTableHeight } from '@/composables/useTableHeight';
import { useMediaQuery } from '@/composables/useMediaQuery';
import { formatBytes, formatDate, isFolder } from '@/utils/format';
import type { PikPakFile } from '@/api/types';
import FileTable from '@/components/files/FileTable.vue';
import CreateFolderDialog from '@/components/dialogs/CreateFolderDialog.vue';
import RenameDialog from '@/components/dialogs/RenameDialog.vue';
import OfflineAddDialog from '@/components/dialogs/OfflineAddDialog.vue';
import ImportHashDialog from '@/components/dialogs/ImportHashDialog.vue';
import FolderPickerDialog from '@/components/dialogs/FolderPickerDialog.vue';
import ExportHashDialog from '@/components/dialogs/ExportHashDialog.vue';
import PreviewDialog from '@/components/preview/PreviewDialog.vue';
import DownloadDialog from '@/components/dialogs/DownloadDialog.vue';
import BatchLinksDialog from '@/components/dialogs/BatchLinksDialog.vue';
import RecoverListDialog from '@/components/dialogs/RecoverListDialog.vue';
import CompareLocalDialog from '@/components/dialogs/CompareLocalDialog.vue';
import type { RecoverCandidate } from '@/utils/recover';

const files = useFilesStore();
const session = useSessionStore();
const ui = useUiStore();

/** 顶栏 + 页头 + 指标条 + 卡底占掉的高度，剩下的给表格自己滚 */
const tableMaxH = useTableHeight(376);
/** 手机页头变三行、表格行高 46，offset 里多算表头 34 + 卡底 36 + 底部 10；320px 也不出页面滚动 */
const mobileTableH = useTableHeight(390);
const isNarrow = useMediaQuery('(max-width: 720px)');

const { busy, submitCreate, submitRename, submitOffline, submitHash, onPick, confirmTrash } = useFileActions();

const showCreate = ref(false);
const showOffline = ref(false);
const showHash = ref(false);
const showRename = ref(false);
const showPicker = ref(false);
const showPreview = ref(false);
const previewFile = ref<PikPakFile | null>(null);
const previewLoading = ref(false);
const showDownload = ref(false);
const downloadFiles = ref<PikPakFile[]>([]);
const showBatch = ref(false);
const batchFiles = ref<PikPakFile[]>([]);
/** 按清单找回时，文件 id → PikPak 内路径（保留目录结构要用）；普通选择发送时为空 */
const batchPaths = ref<Record<string, string>>({});
/** 按清单找回：跳过扩展名/屏蔽词筛选直接进入批量发送列表 */
const batchAutoReady = ref(false);
const showRecover = ref(false);
const showCompare = ref(false);
const showExport = ref(false);
const exportFiles = ref<PikPakFile[]>([]);
const renameTarget = ref<PikPakFile | null>(null);
const pickerMode = ref<'copy' | 'move'>('move');

const { enterFolder, openPreview, downloadFile, requestDownload, openSelected, downloadSelected, makeKeydownHandler } =
  useFileInteraction({
    previewFile,
    previewLoading,
    showPreview,
    downloadFiles,
    showDownload,
  });

const currentFolderPath = computed(() => files.stack.slice(1).map((crumb) => crumb.name).join('/'));
const hasSelection = computed(() => files.selected.length > 0);
const oneSelected = computed(() => files.selected.length === 1);
/** 秒传只对文件有意义，文件夹不参与导出 */
const selectedFileItems = computed(() => files.selectedItems.filter((file) => !isFolder(file)));

const emptyText = computed(() => {
  if (files.keyword) return '没有匹配「' + files.keyword + '」的项目';
  return '这个文件夹是空的';
});

const selectionMenu = [
  { label: '复制到…', key: 'copy' },
  { label: '移动到…', key: 'move' },
];

/* 顶部三张指标卡只读已有的本地状态，不额外发请求 */
const quotaPct = computed(() => {
  const quota = session.quota;
  const limit = Number(quota?.limit || 0);
  if (!quota || !limit) return 0;
  return Math.min(100, Math.max(0, Math.round((Number(quota.usage) / limit) * 100)));
});

const usageText = computed(() => (session.quota ? formatBytes(session.quota.usage) : '—'));
const limitText = computed(() => (session.quota ? formatBytes(session.quota.limit) : '—'));
const remainText = computed(() => {
  const quota = session.quota;
  if (!quota) return '—';
  return formatBytes(Math.max(0, Number(quota.limit) - Number(quota.usage)));
});
const trashText = computed(() => {
  const quota = session.quota;
  if (!quota?.usage_in_trash) return '—';
  return formatBytes(quota.usage_in_trash);
});

const vipLabel = computed(() => (session.isVip ? 'VIP 会员' : '普通用户'));
const vipExpiry = computed(() => {
  const raw = session.vip?.expire;
  return raw ? formatDate(new Date(raw).toISOString()).slice(0, 10) : '—';
});
const vipDays = computed(() => {
  const raw = session.vip?.expire;
  if (!raw) return null;
  const diff = new Date(raw).getTime() - Date.now();
  return Math.max(0, Math.ceil(diff / 86400000));
});

const folderCount = computed(() => files.items.filter((file) => isFolder(file)).length);
const fileCount = computed(() => files.items.filter((file) => !isFolder(file)).length);

const keydownHandler = makeKeydownHandler({
  preview: (file: PikPakFile) => void openPreview(file),
  rename: (file: PikPakFile) => {
    renameTarget.value = file;
    showRename.value = true;
  },
  trash: () => confirmTrash(files.selectedItems),
  dialogsOpen: () =>
    showPreview.value || showDownload.value || showBatch.value || showCreate.value || showRename.value || showPicker.value || showRecover.value || showCompare.value,
});

onMounted(() => {
  if (!files.items.length) void files.load();
  if (!session.quota) void session.refreshAccount();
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

/** 秒传成功后立刻收起弹窗，失败则留在原地让用户改链接 */
async function doImport(payload: { name: string; size: string; hash: string }) {
  if (await submitHash(payload)) showHash.value = false;
}

function openExport(file: PikPakFile) {
  exportFiles.value = [file];
  showExport.value = true;
}

function exportSelected() {
  const targets = selectedFileItems.value;
  if (!targets.length) return;
  exportFiles.value = targets.slice();
  showExport.value = true;
}

/** 批量获取链接 / 发送到外部下载器：文件 + 文件夹都能选，对话框内自行展开 */
function openBatchLinks() {
  if (!files.selectedItems.length) return;
  batchFiles.value = files.selectedItems.slice();
  batchPaths.value = {};
  batchAutoReady.value = false;
  showBatch.value = true;
}

/** 单个文件 / 文件夹的「更多 / 右键 → 获取链接 / 发送…」入口 */
function openBatchForFile(file: PikPakFile) {
  batchFiles.value = [file];
  batchPaths.value = {};
  batchAutoReady.value = false;
  showBatch.value = true;
}

/** 「按清单找回」拿到匹配结果：跳过筛选，直接进入批量发送列表 */
function onRecoverSend(candidates: RecoverCandidate[]) {
  if (!candidates.length) return;
  batchFiles.value = candidates.map((candidate) => candidate.file);
  batchPaths.value = Object.fromEntries(candidates.map((candidate) => [candidate.file.id, candidate.path]));
  batchAutoReady.value = true;
  showBatch.value = true;
}

function onBatchShow(value: boolean) {
  showBatch.value = value;
  if (!value) batchAutoReady.value = false;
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
    <div class="page-head">
      <n-breadcrumb class="crumbs">
        <n-breadcrumb-item v-for="(crumb, index) in files.stack" :key="crumb.id || 'root'">
          <span v-if="isCurrentCrumb(index)" class="crumb-current">{{ crumb.name }}</span>
          <a v-else class="crumb-link" @click="files.goto(index)">{{ crumb.name }}</a>
        </n-breadcrumb-item>
      </n-breadcrumb>
      <span class="page-sub">
        <span class="num">{{ files.totalCount }}</span> 项 ·
        <span class="num">{{ folderCount }}</span> 个文件夹
      </span>

      <span class="grow" />

      <n-input v-model:value="files.keyword" placeholder="搜索当前目录" clearable size="small" class="search-input">
        <template #prefix><n-icon :size="14"><search-outline /></n-icon></template>
      </n-input>
      <n-select v-model:value="files.sort" :options="SORT_OPTIONS" size="small" class="sort-select" />

      <div class="head-actions">
        <span class="head-divider" />
        <n-button type="primary" size="small" @click="showCreate = true">新建文件夹</n-button>
        <n-button size="small" @click="showHash = true">秒传导入</n-button>
        <n-button
          size="small"
          title="粘贴 MoDL 导出的未完成文件清单，自动遍历网盘匹配文件并重新获取下载链接"
          @click="showRecover = true"
        >按清单找回</n-button>
        <n-button
          size="small"
          title="粘贴 MoDL 导出的本机文件清单，扫描网盘对比差距：自动映射尾部 LTX，列出网盘有但本机没有的文件并直接发送"
          @click="showCompare = true"
        >对比本机文件</n-button>
        <n-button size="small" @click="showOffline = true">离线下载</n-button>
        <n-button quaternary circle size="small" :disabled="files.loading" aria-label="刷新" @click="files.refresh()">
          <template #icon><n-icon :class="{ spin: files.loading }"><refresh-outline /></n-icon></template>
        </n-button>
      </div>
    </div>

    <n-alert v-if="files.error" type="error" :bordered="false">
      <div class="row">
        <span>{{ files.error }}</span>
        <span class="grow" />
        <n-button size="small" @click="files.load()">重试</n-button>
      </div>
    </n-alert>

    <div class="kpi-band">
      <div class="kpi">
        <div class="kpi-label">
          <span>存储空间</span>
          <span class="mono faint">{{ quotaPct }}%</span>
        </div>
        <div class="kpi-value">
          {{ usageText }}<span class="unit">/ {{ limitText }}</span>
        </div>
        <div class="kpi-track"><i :style="{ width: quotaPct + '%' }" /></div>
        <div class="kpi-foot">
          <span>回收站 {{ trashText }}</span>
          <span>剩余 {{ remainText }}</span>
        </div>
      </div>

      <div class="kpi">
        <div class="kpi-label"><span>当前目录</span></div>
        <div class="kpi-value">
          {{ files.totalCount }}<span class="unit">项</span>
        </div>
        <div class="kpi-foot">
          <span>{{ folderCount }} 个文件夹 · {{ fileCount }} 个文件</span>
        </div>
      </div>

      <div class="kpi">
        <div class="kpi-label">
          <span>会员</span>
          <span class="mono faint">{{ vipLabel }}</span>
        </div>
        <div class="kpi-value">{{ vipExpiry }}</div>
        <div class="kpi-foot">
          <span>{{ session.isVip && vipDays !== null ? '剩余 ' + vipDays + ' 天' : '未开通会员' }}</span>
        </div>
      </div>
    </div>

    <n-card size="small" class="list-card" content-style="padding: 0">
      <file-table
        :files="files.filtered"
        :selected="files.selected"
        :loading="files.loading"
        :max-height="isNarrow ? mobileTableH : tableMaxH"
        :compact="isNarrow"
        :empty-text="emptyText"
        @update:selected="(ids: string[]) => (files.selected = ids)"
        @open="onOpen"
        @preview="openPreview"
        @download="(file: PikPakFile) => requestDownload([file])"
        @export="openExport"
        @rename="openRename"
        @links="openBatchForFile"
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
        <div class="sel-actions">
          <n-button class="sel-open" size="small" quaternary :disabled="!oneSelected" @click="openSelected">打开</n-button>
          <n-button size="small" quaternary @click="downloadSelected">下载</n-button>
          <n-button size="small" quaternary type="primary" @click="openBatchLinks">批量获取 / 发送</n-button>
          <n-button class="sel-export" size="small" quaternary :disabled="!selectedFileItems.length" @click="exportSelected">导出秒传</n-button>
          <n-button class="sel-rename" size="small" quaternary :disabled="!oneSelected" @click="renameSelected">重命名</n-button>
          <n-dropdown
            :options="selectionMenu"
            trigger="click"
            @select="(key: string) => startCopyOrMove(key as 'copy' | 'move')"
          >
            <n-button size="small" quaternary>复制 / 移动</n-button>
          </n-dropdown>
          <n-button size="small" quaternary type="error" @click="confirmTrash(files.selectedItems)">删除</n-button>
        </div>
        <span class="sel-divider" />
        <n-button size="small" quaternary class="sel-close" @click="files.clearSelection()">取消</n-button>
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
  <import-hash-dialog v-model:show="showHash" :folder-name="files.current.name" :loading="busy" @submit="doImport" />
  <folder-picker-dialog
    v-model:show="showPicker"
    :title="pickerMode === 'copy' ? '复制到' : '移动到'"
    :loading="busy"
    @pick="(targetId: string, targetName: string) => { void onPick(pickerMode, targetId, targetName); showPicker = false; }"
  />
  <preview-dialog
    v-model:show="showPreview"
    :file="previewFile"
    :proxy="ui.proxyDownload"
    :loading="previewLoading"
    @download="requestDownload(previewFile ? [previewFile] : [])"
  />
  <download-dialog v-model:show="showDownload" :files="downloadFiles" />
  <batch-links-dialog
    :show="showBatch"
    :files="batchFiles"
    :paths="batchPaths"
    :auto-ready="batchAutoReady"
    @update:show="onBatchShow"
  />
  <recover-list-dialog
    :show="showRecover"
    :current-folder-id="files.current.id"
    :current-folder-path="currentFolderPath"
    @update:show="showRecover = $event"
    @send="onRecoverSend"
  />
  <compare-local-dialog
    :show="showCompare"
    :current-folder-id="files.current.id"
    :current-folder-path="currentFolderPath"
    @update:show="showCompare = $event"
    @send="onRecoverSend"
  />
  <export-hash-dialog v-model:show="showExport" :files="exportFiles" />
</template>

<style scoped lang="scss">
.page-head {
  gap: 10px;
}

.page-sub .num {
  font-size: 11.5px;
  color: var(--app-text-2);
}

.search-input {
  width: 210px;
}

.sort-select {
  width: 112px;
}

.head-divider {
  width: 1px;
  height: 14px;
  margin: 0 3px;
  background: var(--app-border);
}

/* 列表卡撑满剩余高度：内容少时也是「一个完整的表格面板」，不会在下面留一屏空白 */
.crumbs {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  font-size: 12.5px;
  white-space: nowrap;
}

.crumbs :deep(.n-breadcrumb-item) {
  flex: 0 1 auto;
  min-width: 0;
  overflow: hidden;
  white-space: nowrap;
}

/* 目录名可能很长：每段自己截断，末尾省略，不换行、不挤压右侧动作 */
.crumb-current,
.crumb-link {
  display: inline-block;
  max-width: 220px;
  overflow: hidden;
  text-overflow: ellipsis;
  vertical-align: bottom;
  white-space: nowrap;
}

.crumb-current {
  font-size: 13.5px;
  font-weight: 600;
  color: var(--app-text);
}

.crumb-link {
  color: var(--app-text-2);
  cursor: pointer;
}

.crumb-link:hover {
  color: var(--app-brand);
}

.table-foot {
  border-top: 1px solid var(--app-border-soft);
}

/* 底部选择条：和 claude-gateway 的 sticky-bar 同一路数 —— 半透明底 + 暖色细边。
 * 文字按钮用 quaternary 拿到原生高度与 hover 面，再补 8px 横向内边距，
 * 不再用无内边距的 text 按钮挤在一起。 */
.sel-bar {
  position: fixed;
  bottom: 20px;
  left: 50%;
  transform: translateX(-50%);
  z-index: 150;
  display: flex;
  align-items: center;
  gap: 5px;
  padding: 5px 9px;
  border: 1px solid var(--app-border);
  border-radius: 12px;
  background: color-mix(in srgb, var(--app-surface) 94%, transparent);
  backdrop-filter: blur(10px);
  box-shadow:
    var(--app-shadow-lg),
    inset 2px 0 0 var(--app-warm);
  white-space: nowrap;
}

.sel-count {
  display: inline-flex;
  align-items: center;
  gap: 3px;
  height: 26px;
  padding: 0 8px;
  border-radius: 6px;
  background: var(--app-hover);
  color: var(--app-text-2);
  font-size: 12px;
}

.sel-actions {
  display: flex;
  align-items: center;
  gap: 1px;
}

.sel-bar :deep(.n-button) {
  height: 28px;
  padding: 0 8px;
  border-radius: 6px;
  font-size: 12px;
  font-weight: 400;
}

.sel-bar :deep(.n-button.n-button--quaternary-type:not(.n-button--disabled):hover) {
  background: var(--app-hover);
}

.sel-divider {
  width: 1px;
  height: 16px;
  background: var(--app-border);
  margin: 0 3px;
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

/* 桌面：操作按钮与搜索框同排，靠右 */
.head-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
}

/*
 * 竖屏平板（721–900px）仍是桌面表格，但一行塞不下面包屑 + 搜索 + 排序 + 4 个动作，
 * 面包屑独占一行，控件落第二行；不切手机布局，保留修改时间列。
 */
@media (min-width: 721px) and (max-width: 900px) {
  .page-head {
    flex-wrap: wrap;
    gap: 8px;
    min-height: 0;
  }

  .crumbs {
    flex: 1 1 100%;
  }

  .page-sub,
  .page-head > .grow {
    display: none;
  }

  .head-actions {
    margin-left: auto;
    flex-wrap: wrap;
    justify-content: flex-end;
  }
}

@media (max-width: 720px) {
  /* 手机上页头拆成三行：面包屑 / 搜索+排序 / 操作按钮，避免整页横向溢出 */
  .page-head {
    flex-wrap: wrap;
    gap: 8px;
    min-height: 0;
  }

  .crumbs {
    flex: 1 1 100%;
    max-width: 100%;
  }

  .crumb-current,
  .crumb-link {
    max-width: 46vw;
  }

  .page-sub,
  .page-head > .grow,
  .head-divider {
    display: none;
  }

  .search-input {
    order: 2;
    flex: 1 1 0;
    width: auto;
    min-width: 0;
  }

  .sort-select {
    order: 2;
    flex: 0 0 104px;
  }

  .head-actions {
    order: 3;
    flex: 1 1 100%;
    gap: 6px;
    flex-wrap: wrap;
  }

  /* 三张指标卡压成一行紧凑数字条，别让手机首屏只剩卡片 */
  .kpi-band {
    grid-template-columns: repeat(3, minmax(0, 1fr));
    gap: 8px;
  }

  .kpi {
    padding: 8px 9px 7px;
    border-radius: 8px;
  }

  .kpi-label {
    font-size: 10.5px;
    gap: 4px;
  }

  .kpi-label .mono {
    font-size: 9.5px;
  }

  .kpi-value {
    margin-top: 3px;
    font-size: 15px;
    letter-spacing: -0.02em;
    white-space: nowrap;
  }

  .kpi-value .unit {
    font-size: 9.5px;
  }

  /* 会员卡的 VIP 标签与左侧「会员」重复，窄屏只留一个 */
  .kpi:nth-child(3) .kpi-label .mono {
    display: none;
  }

  .kpi-track {
    margin-top: 6px;
  }

  .kpi-foot {
    display: none;
  }

  .table-foot {
    padding: 0 10px;
  }

  /* 窄屏选择条改成两行：第一行「已选 + 取消」，第二行动作均分。
   * 触屏轻点行本身就是打开，所以「打开」在手机上冗余；重命名留在行内「更多」里。 */
  .sel-bar {
    bottom: 12px;
    width: calc(100vw - 20px);
    max-width: none;
    flex-wrap: wrap;
    gap: 5px 4px;
    padding: 7px 8px;
    overflow: visible;
  }

  .sel-count {
    order: 1;
  }

  .sel-close {
    order: 2;
    margin-left: auto;
  }

  .sel-divider {
    display: none;
  }

  .sel-actions {
    order: 3;
    flex: 1 0 100%;
    flex-wrap: wrap;
    justify-content: flex-start;
    row-gap: 2px;
  }

  .sel-open,
  .sel-rename,
  .sel-export {
    display: none;
  }
}

/* 320px：三列指标卡只有 96px 宽，「3.20 TB / 10.00 TB」放不下，收字号并藏掉分母 */
@media (max-width: 360px) {
  .files-page {
    padding-bottom: 10px;
  }

  .kpi-band {
    gap: 6px;
  }

  .kpi {
    padding: 8px 8px 6px;
  }

  .kpi-label {
    font-size: 10px;
  }

  .kpi-value {
    font-size: 13px;
  }

  .kpi-value .unit {
    display: none;
  }

  .kpi:nth-child(3) .kpi-value {
    font-size: 12.5px;
  }
}
</style>
