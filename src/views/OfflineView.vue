<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  NButton,
  NDataTable,
  NEmpty,
  NFlex,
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
import { CloudDownloadOutline, RefreshOutline, TrashOutline } from '@vicons/ionicons5';
import { api } from '@/api/client';
import type { OfflineTask } from '@/api/types';
import { formatBytes, formatDate } from '@/utils/format';

const message = useMessage();
const dialog = useDialog();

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
  { type: 'selection', width: 44, align: 'center' },
  {
    title: '名称',
    key: 'name',
    minWidth: 260,
    render: (task) => {
      const meta = phaseMeta(task.phase);
      return h('div', { class: 'task-cell' }, [
        h('span', { class: ['task-icon', 'task-icon--' + meta.type] }, [
          h(NIcon, { size: 15 }, { default: () => h(CloudDownloadOutline) }),
        ]),
        h('span', { class: 'task-name', title: task.name }, task.name || '未命名任务'),
      ]);
    },
  },
  {
    title: '状态',
    key: 'phase',
    width: 104,
    render: (task) => {
      const meta = phaseMeta(task.phase);
      return h(NTag, { size: 'small', type: meta.type, bordered: false }, { default: () => meta.label });
    },
  },
  {
    title: '大小',
    key: 'file_size',
    width: 104,
    align: 'right',
    render: (task) => h('span', { class: 'num-cell' }, formatBytes(task.file_size)),
  },
  {
    title: '进度',
    key: 'progress',
    width: 176,
    render: (task) => {
      const percent = progressOf(task);
      const status = task.phase === 'PHASE_TYPE_ERROR' ? 'error' : task.phase === 'PHASE_TYPE_COMPLETE' ? 'success' : 'default';
      return h('div', { class: 'progress-cell' }, [
        h(NProgress, {
          type: 'line',
          percentage: percent,
          height: 6,
          status,
          showIndicator: false,
        }),
        h('span', { class: 'progress-num' }, percent.toFixed(0) + '%'),
      ]);
    },
  },
  {
    title: '创建时间',
    key: 'created_time',
    width: 168,
    render: (task) => h('span', { class: 'num-cell time-cell' }, formatDate(task.created_time)),
  },
  {
    title: '操作',
    key: 'actions',
    width: 76,
    align: 'right',
    render: (task) =>
      h(
        NButton,
        { text: true, type: 'error', size: 'small', onClick: () => confirmDelete([task.id]) },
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
  <div class="offline-page">
    <section class="composer">
      <div class="composer-head">
        <span class="composer-title">新建离线任务</span>
        <span class="composer-hint">每行一条，支持磁力链接 / HTTP / ED2K</span>
      </div>
      <n-input
        v-model:value="urlText"
        type="textarea"
        :autosize="{ minRows: 3, maxRows: 6 }"
        placeholder="magnet:?xt=urn:btih:..."
        class="composer-input"
      />
      <div class="composer-foot">
        <span class="composer-count">{{ lineCount }} 条链接</span>
        <n-button type="primary" size="small" :loading="adding" @click="addTasks">提交任务</n-button>
      </div>
    </section>

    <div class="list-head">
      <div class="list-title">
        任务列表
        <span class="list-count">{{ tasks.length }}</span>
        <span v-if="pendingCount" class="list-pending">· {{ pendingCount }} 个进行中</span>
      </div>
      <n-flex align="center" :size="10">
        <n-text depth="3" class="hint">自动刷新</n-text>
        <n-switch v-model:value="autoRefresh" size="small" />
        <n-button quaternary circle size="small" :disabled="loading" aria-label="刷新" @click="load()">
          <template #icon><n-icon :class="{ spin: loading }"><refresh-outline /></n-icon></template>
        </n-button>
        <n-button size="small" type="error" secondary :disabled="!selected.length" @click="confirmDelete(selected)">
          <template #icon><n-icon><trash-outline /></n-icon></template>
          删除所选
        </n-button>
      </n-flex>
    </div>

    <n-text v-if="error" type="error" class="error-text">{{ error }}</n-text>

    <div class="surface">
      <n-data-table
        size="small"
        :columns="columns"
        :data="tasks"
        :loading="loading"
        :row-key="(task: OfflineTask) => task.id"
        :checked-row-keys="selected"
        :pagination="false"
        :scroll-x="900"
        @update:checked-row-keys="(keys: Array<string | number>) => (selected = keys.map(String))"
      >
        <template #empty>
          <n-empty description="暂无离线任务" class="tasks-empty" />
        </template>
      </n-data-table>
      <div class="surface-foot">
        <span>共 {{ tasks.length }} 个任务</span>
        <span>每 5 秒同步一次状态</span>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.offline-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
}

.composer {
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: 10px;
  box-shadow: var(--app-shadow-sm);
  padding: 14px 16px 12px;
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.composer-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
}

.composer-title {
  font-size: 13px;
  font-weight: 600;
  color: var(--app-text);
}

.composer-hint {
  font-size: 12px;
  color: var(--app-text-3);
}

.composer-input {
  :deep(.n-input__textarea-el) {
    line-height: 1.7;
  }
}

.composer-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
}

.composer-count {
  font-size: 12px;
  color: var(--app-text-3);
  font-variant-numeric: tabular-nums;
}

.list-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  flex-wrap: wrap;
  padding-top: 2px;
}

.list-title {
  display: flex;
  align-items: baseline;
  gap: 8px;
  font-size: 14px;
  font-weight: 600;
  color: var(--app-text);
}

.list-count {
  font-size: 12px;
  font-weight: 500;
  color: var(--app-text-3);
  font-variant-numeric: tabular-nums;
}

.list-pending {
  font-size: 12px;
  font-weight: 500;
  color: var(--app-brand);
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

.hint {
  font-size: 12px;
}

.error-text {
  font-size: 13px;
}

.surface {
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: 10px;
  box-shadow: var(--app-shadow-sm);
  overflow: hidden;

  :deep(.n-data-table-th) {
    height: 38px;
    font-size: 12px;
    letter-spacing: 0.02em;
  }

  :deep(.n-data-table-td) {
    height: 52px;
  }

  :deep(.n-data-table-td),
  :deep(.n-data-table-th) {
    padding-left: 14px;
    padding-right: 14px;
  }

  :deep(.task-cell) {
    display: flex;
    align-items: center;
    gap: 10px;
    min-width: 0;
  }

  :deep(.task-icon) {
    display: grid;
    place-items: center;
    width: 28px;
    height: 28px;
    border-radius: 8px;
    flex: none;
    background: #f2f4f8;
    color: #6b7785;
  }

  :deep(.task-icon--info) {
    background: #edf3ff;
    color: #2f6fed;
  }

  :deep(.task-icon--success) {
    background: #e9f7f1;
    color: #18a06f;
  }

  :deep(.task-icon--error) {
    background: #fdeef0;
    color: #e5484d;
  }

  :deep(.task-icon--warning) {
    background: #fdf3e7;
    color: #d98324;
  }

  :deep(.task-name) {
    font-weight: 500;
    color: var(--app-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :deep(.num-cell) {
    font-variant-numeric: tabular-nums;
    color: var(--app-text-2);
  }

  :deep(.time-cell) {
    color: var(--app-text-3);
  }

  :deep(.progress-cell) {
    display: flex;
    align-items: center;
    gap: 10px;
  }

  :deep(.progress-cell .n-progress) {
    flex: 1;
    margin: 0;
  }

  :deep(.progress-num) {
    width: 34px;
    text-align: right;
    font-size: 12px;
    color: var(--app-text-3);
    font-variant-numeric: tabular-nums;
  }

  :deep(.tasks-empty) {
    padding: 48px 0;
  }
}

.surface-foot {
  display: flex;
  align-items: center;
  justify-content: space-between;
  min-height: 40px;
  padding: 0 14px;
  border-top: 1px solid var(--app-border-soft);
  font-size: 12px;
  color: var(--app-text-3);
  font-variant-numeric: tabular-nums;
}

:global(html[data-theme='dark']) .surface {
  :deep(.task-icon) {
    background: #222832;
  }

  :deep(.task-icon--info) {
    background: rgba(76, 141, 255, 0.16);
    color: #7fb0ff;
  }

  :deep(.task-icon--success) {
    background: rgba(61, 190, 139, 0.16);
    color: #52caa4;
  }

  :deep(.task-icon--error) {
    background: rgba(240, 101, 107, 0.16);
    color: #f08a8f;
  }

  :deep(.task-icon--warning) {
    background: rgba(229, 165, 74, 0.16);
    color: #e5b070;
  }
}
</style>
