<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  NButton,
  NCard,
  NDataTable,
  NEmpty,
  NIcon,
  NInput,
  NProgress,
  NSwitch,
  NTag,
  NText,
  useDialog,
  useMessage,
  type DataTableColumns,
} from 'naive-ui';
import { CloudDownloadOutline, RefreshOutline } from '@vicons/ionicons5';
import { api } from '@/api/client';
import type { OfflineTask } from '@/api/types';
import { formatBytes, formatDate } from '@/utils/format';
import { useTableHeight } from '@/composables/useTableHeight';
import { useMediaQuery } from '@/composables/useMediaQuery';

const message = useMessage();
const dialog = useDialog();

/** 顶栏 + 页头 + composer + 卡底占掉的高度 */
const tableMaxH = useTableHeight(420);
/** 手机页头折两行、composer 在上，表格贴到底部 */
const mobileTableH = useTableHeight(418);
const isNarrow = useMediaQuery('(max-width: 720px)');

const tasks = ref<OfflineTask[]>([]);
const loading = ref(false);
const adding = ref(false);
const urlText = ref('');
const autoRefresh = ref(true);
const selected = ref<string[]>([]);
const error = ref('');

let timer: number | undefined;

const pendingCount = computed(() => tasks.value.filter((task) => task.phase !== 'PHASE_TYPE_COMPLETE').length);
const lineCount = computed(
  () =>
    urlText.value
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean).length,
);

const PHASE_META: Record<string, { label: string; type: 'default' | 'info' | 'success' | 'warning' | 'error' }> = {
  PHASE_TYPE_PENDING: { label: '排队中', type: 'default' },
  PHASE_TYPE_RUNNING: { label: '下载中', type: 'info' },
  PHASE_TYPE_COMPLETE: { label: '已完成', type: 'success' },
  PHASE_TYPE_ERROR: { label: '失败', type: 'error' },
  PHASE_TYPE_PAUSED: { label: '已暂停', type: 'warning' },
};

function phaseMeta(phase: string) {
  return PHASE_META[phase] || { label: phase.replace('PHASE_TYPE_', ''), type: 'default' as const };
}

function progressOf(task: OfflineTask): number {
  const raw = Number(task.progress ?? 0);
  const percent = raw <= 1 ? raw * 100 : raw;
  return Math.max(0, Math.min(100, Number.isNaN(percent) ? 0 : percent));
}

async function load(quiet = false) {
  if (!quiet) loading.value = true;
  error.value = '';
  try {
    const result = await api.offlineList();
    tasks.value = result.tasks;
  } catch (err) {
    error.value = err instanceof Error ? err.message : '任务读取失败';
  } finally {
    loading.value = false;
  }
}

async function addTasks() {
  const urls = urlText.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean);
  if (!urls.length) {
    message.warning('请输入至少一个下载链接');
    return;
  }
  adding.value = true;
  let done = 0;
  for (const url of urls) {
    try {
      await api.offlineAdd(url);
      done += 1;
    } catch (err) {
      message.error((err instanceof Error ? err.message : '添加失败') + '：' + url.slice(0, 48));
    }
  }
  adding.value = false;
  if (done) {
    urlText.value = '';
    message.success('已提交 ' + done + ' 个离线任务');
    await load(true);
  }
}

function confirmDelete(ids: string[]) {
  if (!ids.length) return;
  dialog.warning({
    title: '删除任务',
    content: '确定删除选中的 ' + ids.length + ' 个离线任务吗？已完成的文件不会被删除。',
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await api.offlineDelete(ids);
        selected.value = [];
        message.success('已删除');
        await load(true);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除失败');
      }
    },
  });
}

const columns = computed<DataTableColumns<OfflineTask>>(() => [
  { type: 'selection', width: isNarrow.value ? 34 : 40, align: 'center' },
  {
    title: '名称',
    key: 'name',
    minWidth: isNarrow.value ? 156 : 260,
    render: (task) =>
      h('div', { class: 'task-cell' }, [
        h(NIcon, { size: 15, class: 'task-glyph' }, { default: () => h(CloudDownloadOutline) }),
        h('span', { class: 'task-name', title: task.name }, task.name || '未命名任务'),
        // 窄屏把状态标签并进名称列，省出一列宽度
        isNarrow.value
          ? h(
              NTag,
              { size: 'tiny', type: phaseMeta(task.phase).type, bordered: false, class: 'task-tag' },
              { default: () => phaseMeta(task.phase).label },
            )
          : null,
      ]),
  },
  ...(isNarrow.value
    ? []
    : [
        {
          title: '状态',
          key: 'phase',
          width: 92,
          render: (task: OfflineTask) => {
            const meta = phaseMeta(task.phase);
            return h(NTag, { size: 'tiny', type: meta.type, bordered: false }, { default: () => meta.label });
          },
        },
        {
          title: '大小',
          key: 'file_size',
          width: 96,
          align: 'right' as const,
          render: (task: OfflineTask) => h('span', { class: 'num-cell' }, formatBytes(task.file_size)),
        },
      ]),
  {
    title: '进度',
    key: 'progress',
    width: isNarrow.value ? 112 : 168,
    render: (task) => {
      const percent = progressOf(task);
      const status = task.phase === 'PHASE_TYPE_ERROR' ? 'error' : task.phase === 'PHASE_TYPE_COMPLETE' ? 'success' : 'default';
      return h('div', { class: 'progress-cell' }, [
        h(NProgress, {
          type: 'line',
          percentage: percent,
          height: 4,
          status,
          showIndicator: false,
        }),
        h('span', { class: 'progress-num' }, percent.toFixed(0) + '%'),
      ]);
    },
  },
  ...(isNarrow.value
    ? []
    : [
        {
          title: '创建时间',
          key: 'created_time',
          width: 158,
          render: (task: OfflineTask) => h('span', { class: 'num-cell time-cell' }, formatDate(task.created_time)),
        },
      ]),
  {
    title: '',
    key: 'actions',
    width: isNarrow.value ? 48 : 64,
    align: 'right',
    render: (task) =>
      h(
        NButton,
        { text: true, size: 'small', class: 'row-danger', onClick: () => confirmDelete([task.id]) },
        { default: () => '删除' },
      ),
  },
]);

onMounted(() => {
  void load();
  timer = window.setInterval(() => {
    if (autoRefresh.value) void load(true);
  }, 5000);
});

onBeforeUnmount(() => {
  if (timer) window.clearInterval(timer);
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <span class="page-title">离线下载</span>
      <span class="page-sub">
        <span class="num">{{ pendingCount }}</span> 个进行中 · 每 5 秒同步状态
      </span>

      <span class="grow" />

      <div class="header-actions">
        <span class="auto-refresh">
          <n-switch v-model:value="autoRefresh" size="small" />
          <span class="faint">自动刷新</span>
        </span>
        <span class="head-divider" />
        <n-button size="small" quaternary type="error" :disabled="!selected.length" @click="confirmDelete(selected)">
          删除所选
        </n-button>
        <n-button quaternary circle size="small" :disabled="loading" aria-label="刷新" @click="load()">
          <template #icon><n-icon :class="{ spin: loading }"><refresh-outline /></n-icon></template>
        </n-button>
      </div>
    </div>

    <n-card size="small" class="composer">
      <template #header>
        <span>新建任务</span>
      </template>
      <template #header-extra>
        <n-text depth="3" class="hint">每行一条链接，逐条提交</n-text>
      </template>

      <n-input
        v-model:value="urlText"
        type="textarea"
        :rows="2"
        resize="none"
        placeholder="magnet:?xt=… 或 https://…"
        class="url-input"
      />

      <div class="composer-foot">
        <span class="faint">{{ lineCount }} 条链接</span>
        <span class="grow" />
        <n-button type="primary" size="small" :loading="adding" :disabled="!lineCount" @click="addTasks">提交任务</n-button>
      </div>
    </n-card>

    <n-card size="small" class="list-card" content-style="padding: 0">
      <n-text v-if="error" depth="3" class="error-text">{{ error }}</n-text>

      <n-data-table
        size="small"
        :columns="columns"
        :data="tasks"
        :loading="loading"
        :row-key="(task: OfflineTask) => task.id"
        :checked-row-keys="selected"
        :pagination="false"
        :scroll-x="isNarrow ? undefined : 820"
        :max-height="isNarrow ? mobileTableH : tableMaxH"
        @update:checked-row-keys="(keys: Array<string | number>) => (selected = keys.map(String))"
      >
        <template #empty>
          <n-empty description="还没有离线任务" class="table-empty" />
        </template>
      </n-data-table>

      <div class="table-foot">
        <span>
          共 <span class="num">{{ tasks.length }}</span> 个任务<template v-if="pendingCount">
            · <span class="num">{{ pendingCount }}</span> 个进行中</template
          >
        </span>
        <span>每 5 秒同步一次状态</span>
      </div>
    </n-card>
  </div>
</template>

<style scoped lang="scss">
.page-title {
  font-size: 14px;
  font-weight: 600;
  color: var(--app-text);
}

.page-sub {
  font-size: 11.5px;
  color: var(--app-text-3);
}

.head-divider {
  width: 1px;
  height: 14px;
  margin: 0 3px;
  background: var(--app-border);
}

.hint {
  font-size: 11.5px;
}

.url-input {
  margin-bottom: 10px;
}

.composer-foot {
  display: flex;
  align-items: center;
  gap: 8px;
  font-size: 11.5px;
}


.header-actions {
  display: flex;
  align-items: center;
  gap: 8px;
  flex: none;
  flex-wrap: nowrap;
}

.auto-refresh {
  display: inline-flex;
  align-items: center;
  gap: 6px;
  font-size: 11.5px;
  margin-right: 2px;
}

.error-text {
  display: block;
  padding: 10px 14px;
  font-size: 12.5px;
  color: #f87171;
}

.list-card :deep(.n-data-table-th) {
  height: 34px;
  font-size: 12px;
  font-weight: 500;
  color: var(--app-text-3);
}

.list-card :deep(.n-data-table-td) {
  height: 40px;
}

.list-card :deep(.n-data-table-td),
.list-card :deep(.n-data-table-th) {
  padding-left: 12px;
  padding-right: 12px;
}

.list-card :deep(.task-tag) {
  flex: none;
  margin-left: 2px;
}

.list-card :deep(.task-cell) {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.list-card :deep(.task-glyph) {
  flex: none;
  color: var(--app-text-3);
}

.list-card :deep(.task-name) {
  flex: 1;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  color: var(--app-text);
}

.list-card :deep(.num-cell) {
  font-family: var(--font-mono);
  font-variant-numeric: tabular-nums;
  font-size: 11.5px;
  color: var(--app-text-2);
}

.list-card :deep(.time-cell) {
  color: var(--app-text-3);
}

.list-card :deep(.progress-cell) {
  display: flex;
  align-items: center;
  gap: 8px;
}

.list-card :deep(.progress-cell .n-progress) {
  flex: 1;
}

.list-card :deep(.progress-num) {
  font-family: var(--font-mono);
  font-size: 11px;
  color: var(--app-text-3);
  width: 30px;
  text-align: right;
}

.list-card :deep(.row-danger) {
  color: var(--app-text-3);
}

.list-card :deep(.row-danger:hover) {
  color: #f87171;
}

.list-card :deep(.table-empty) {
  padding: 8px 0;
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
  .page-head {
    flex-wrap: wrap;
    align-items: center;
    gap: 6px 8px;
  }

  .page-title {
    flex: none;
  }

  .page-sub,
  .grow,
  .head-divider {
    display: none;
  }

  .header-actions {
    flex: 1 0 100%;
    flex-wrap: wrap;
    gap: 10px;
  }

  .composer {
    margin-bottom: 10px;
  }

  .list-card :deep(.n-data-table-td) {
    height: 46px;
    padding-left: 8px;
    padding-right: 8px;
  }

  .list-card :deep(.n-data-table-th) {
    padding-left: 8px;
    padding-right: 8px;
  }

  .table-foot {
    padding-left: 12px;
    padding-right: 12px;
  }

  .table-foot > span:last-child {
    display: none;
  }
}
</style>
