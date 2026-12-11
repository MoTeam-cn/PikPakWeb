<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  NButton,
  NCard,
  NDataTable,
  NEmpty,
  NFlex,
  NForm,
  NFormItem,
  NIcon,
  NInput,
  NProgress,
  NSpace,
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
  { type: 'selection' },
  {
    title: '名称',
    key: 'name',
    minWidth: 240,
    render: (task) =>
      h('div', { style: 'display: flex; align-items: center; gap: 8px; min-width: 0' }, [
        h(NIcon, { size: 18, color: '#18a058' }, { default: () => h(CloudDownloadOutline) }),
        h(
          'span',
          { title: task.name, style: 'overflow: hidden; text-overflow: ellipsis; white-space: nowrap' },
          task.name || '未命名任务',
        ),
      ]),
  },
  {
    title: '状态',
    key: 'phase',
    width: 110,
    render: (task) => {
      const meta = phaseMeta(task.phase);
      return h(NTag, { size: 'small', type: meta.type, bordered: false }, { default: () => meta.label });
    },
  },
  {
    title: '大小',
    key: 'file_size',
    width: 110,
    align: 'right',
    render: (task) => formatBytes(task.file_size),
  },
  {
    title: '进度',
    key: 'progress',
    width: 180,
    render: (task) => {
      const percent = progressOf(task);
      const status = task.phase === 'PHASE_TYPE_ERROR' ? 'error' : task.phase === 'PHASE_TYPE_COMPLETE' ? 'success' : 'default';
      return h(NProgress, {
        type: 'line',
        percentage: percent,
        height: 8,
        status,
        showIndicator: false,
        style: 'margin-top: 6px',
      });
    },
  },
  {
    title: '创建时间',
    key: 'created_time',
    width: 180,
    render: (task) => formatDate(task.created_time),
  },
  {
    title: '操作',
    key: 'actions',
    width: 80,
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
  <n-space vertical :size="16">
    <n-card size="small" title="添加离线任务">
      <n-form>
        <n-form-item label="下载链接（每行一条，支持磁力链接 / HTTP / ED2K）" :show-feedback="false">
          <n-input
            v-model:value="urlText"
            type="textarea"
            :autosize="{ minRows: 3, maxRows: 6 }"
            placeholder="magnet:?xt=urn:btih:..."
          />
        </n-form-item>
        <n-flex justify="end">
          <n-button type="primary" :loading="adding" @click="addTasks">提交任务</n-button>
        </n-flex>
      </n-form>
    </n-card>

    <n-card size="small" title="任务列表">
      <template #header-extra>
        <n-flex align="center" :size="12">
          <n-text depth="3">自动刷新</n-text>
          <n-switch v-model:value="autoRefresh" size="small" />
          <n-text depth="3">{{ pendingCount }} 个进行中</n-text>
          <n-button quaternary circle size="small" :loading="loading" @click="load()">
            <template #icon><n-icon><refresh-outline /></n-icon></template>
          </n-button>
          <n-button size="small" type="error" secondary :disabled="!selected.length" @click="confirmDelete(selected)">
            <template #icon><n-icon><trash-outline /></n-icon></template>
            删除所选
          </n-button>
        </n-flex>
      </template>

      <n-space vertical :size="12">
        <n-text v-if="error" type="error">{{ error }}</n-text>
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
            <n-empty description="暂无离线任务" style="padding: 32px 0" />
          </template>
        </n-data-table>
      </n-space>
    </n-card>
  </n-space>
</template>
