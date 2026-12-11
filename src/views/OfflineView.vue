<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import {
  NButton,
  NCheckbox,
  NEmpty,
  NIcon,
  NInput,
  NProgress,
  NSpin,
  NTag,
  useDialog,
  useMessage,
} from 'naive-ui';
import { AddOutline, CloudDownloadOutline, RefreshOutline, TrashOutline } from '@vicons/ionicons5';
import { api } from '@/api/client';
import type { OfflineTask } from '@/api/types';
import { formatBytes, formatDate, formatPercent } from '@/utils/format';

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

function confirmDelete(targets: string[]) {
  if (!targets.length) return;
  dialog.warning({
    title: '删除任务',
    content: '确定删除选中的 ' + targets.length + ' 个离线任务吗？已完成的文件不会被删除。',
    positiveText: '删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      try {
        await api.offlineDelete(targets);
        selected.value = [];
        message.success('已删除');
        await load(true);
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除失败');
      }
    },
  });
}

function toggle(id: string) {
  selected.value = selected.value.includes(id)
    ? selected.value.filter((item) => item !== id)
    : selected.value.concat(id);
}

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
    <div class="add-panel pe-panel">
      <div class="pe-row" style="margin-bottom: 10px">
        <n-icon size="18" color="#18a058"><cloud-download-outline /></n-icon>
        <strong>新建离线任务</strong>
        <span class="pe-muted">支持磁力链接、HTTP/HTTPS、ED2K，每行一条</span>
      </div>
      <n-input
        v-model:value="urlText"
        type="textarea"
        :autosize="{ minRows: 2, maxRows: 6 }"
        placeholder="magnet:?xt=urn:btih:..."
      />
      <div class="pe-row" style="margin-top: 10px; justify-content: flex-end">
        <n-button type="primary" :loading="adding" @click="addTasks">
          <template #icon><n-icon><add-outline /></n-icon></template>
          提交任务
        </n-button>
      </div>
    </div>

    <div class="list-panel pe-panel">
      <div class="list-head">
        <div class="pe-row pe-grow">
          <strong>任务列表</strong>
          <n-tag size="small" :bordered="false">{{ tasks.length }} 个</n-tag>
          <n-tag v-if="pendingCount" size="small" type="info" :bordered="false">{{ pendingCount }} 个进行中</n-tag>
        </div>
        <div class="pe-row">
          <n-checkbox v-model:checked="autoRefresh" size="small">每 5 秒自动刷新</n-checkbox>
          <n-button quaternary circle :loading="loading" title="刷新" @click="load()">
            <template #icon><n-icon><refresh-outline /></n-icon></template>
          </n-button>
          <n-button
            size="small"
            type="error"
            secondary
            :disabled="!selected.length"
            @click="confirmDelete(selected)"
          >
            <template #icon><n-icon><trash-outline /></n-icon></template>
            删除所选
          </n-button>
        </div>
      </div>

      <n-spin :show="loading">
        <n-empty v-if="error" :description="error" style="padding: 40px 0" />
        <n-empty v-else-if="!tasks.length" description="暂无离线任务" style="padding: 48px 0" />
        <div v-else class="task-list">
          <div v-for="task in tasks" :key="task.id" class="task" :class="{ 'is-selected': selected.includes(task.id) }">
            <n-checkbox :checked="selected.includes(task.id)" @update:checked="toggle(task.id)" />
            <div class="pe-grow">
              <div class="task-name pe-ellipsis" :title="task.name">{{ task.name || '未命名任务' }}</div>
              <div class="task-meta">
                <n-tag size="tiny" :type="phaseMeta(task.phase).type" :bordered="false">
                  {{ phaseMeta(task.phase).label }}
                </n-tag>
                <span class="pe-muted">{{ formatBytes(task.file_size) }}</span>
                <span class="pe-muted">{{ formatDate(task.created_time) }}</span>
                <span v-if="task.message" class="pe-muted">{{ task.message }}</span>
              </div>
              <n-progress
                v-if="task.phase === 'PHASE_TYPE_RUNNING'"
                type="line"
                :percentage="progressOf(task)"
                :height="6"
                :show-indicator="false"
                style="margin-top: 6px"
              />
            </div>
            <span class="pe-mono progress-text">{{ formatPercent(progressOf(task) / 100) }}</span>
            <n-button quaternary circle size="small" title="删除任务" @click="confirmDelete([task.id])">
              <template #icon><n-icon><trash-outline /></n-icon></template>
            </n-button>
          </div>
        </div>
      </n-spin>
    </div>
  </div>
</template>

<style scoped lang="scss">
.page {
  height: 100%;
  display: flex;
  flex-direction: column;
  gap: 12px;
  overflow: auto;
}

.add-panel {
  padding: 14px;
}

.list-panel {
  flex: 1 1 auto;
  min-height: 0;
  padding: 14px;
  overflow: auto;
}

.list-head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
}

.task-list {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.task {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 10px 12px;
  border-radius: 10px;
  border: 1px solid var(--pe-border);
}

.task.is-selected {
  border-color: #18a058;
  background: rgba(24, 160, 88, 0.08);
}

.task-name {
  font-size: 13px;
  font-weight: 500;
}

.task-meta {
  display: flex;
  align-items: center;
  gap: 10px;
  margin-top: 4px;
  font-size: 12px;
}

.progress-text {
  font-size: 12px;
  color: var(--n-text-color-3, #888);
  min-width: 42px;
  text-align: right;
}
</style>
