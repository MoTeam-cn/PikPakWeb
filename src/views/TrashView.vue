<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton, NIcon, NText, useDialog, useMessage } from 'naive-ui';
import { RefreshOutline, RefreshCircleOutline, TrashOutline } from '@vicons/ionicons5';
import { api } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import FileTable from '@/components/files/FileTable.vue';

const message = useMessage();
const dialog = useDialog();

const items = ref<PikPakFile[]>([]);
const loading = ref(false);
const selected = ref<string[]>([]);
const nextToken = ref('');
const error = ref('');

const hasSelection = computed(() => selected.value.length > 0);

async function load(pageToken = '') {
  loading.value = true;
  error.value = '';
  try {
    const result = await api.listFiles({ trashed: true, page_token: pageToken, page_size: 200, parent_id: '*' });
    items.value = pageToken ? items.value.concat(result.files) : result.files;
    nextToken.value = result.next_page_token || '';
    if (!pageToken) selected.value = [];
  } catch (err) {
    error.value = err instanceof Error ? err.message : '回收站读取失败';
    items.value = [];
  } finally {
    loading.value = false;
  }
}

async function restore(ids: string[]) {
  if (!ids.length) return;
  loading.value = true;
  try {
    await api.batch({ operation: 'untrash', ids });
    message.success('已恢复 ' + ids.length + ' 个项目');
    await load();
  } catch (err) {
    message.error(err instanceof Error ? err.message : '恢复失败');
  } finally {
    loading.value = false;
  }
}

function confirmDelete(ids: string[], title: string, content: string) {
  if (!ids.length) return;
  dialog.error({
    title,
    content,
    positiveText: '彻底删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      loading.value = true;
      try {
        await api.batch({ operation: 'delete', ids });
        message.success('已彻底删除');
        await load();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '删除失败');
      } finally {
        loading.value = false;
      }
    },
  });
}

function confirmEmpty() {
  dialog.error({
    title: '清空回收站',
    content: '清空后所有文件将无法恢复，确定继续吗？',
    positiveText: '清空',
    negativeText: '取消',
    onPositiveClick: async () => {
      loading.value = true;
      try {
        await api.emptyTrash();
        message.success('回收站已清空');
        await load();
      } catch (err) {
        message.error(err instanceof Error ? err.message : '清空失败');
      } finally {
        loading.value = false;
      }
    },
  });
}

function onAction(key: 'copy' | 'move' | 'trash' | 'restore' | 'delete', ids: string[]) {
  if (key === 'restore') void restore(ids);
  else if (key === 'delete') {
    confirmDelete(ids, '彻底删除', '将彻底删除选中的 ' + ids.length + ' 个项目，删除后无法恢复。');
  }
}

onMounted(() => void load());
</script>

<template>
  <div class="trash-page">
    <div class="page-bar">
      <n-flex align="center" :size="8">
        <n-button size="small" secondary :disabled="!hasSelection" @click="restore(selected)">
          <template #icon><n-icon><refresh-circle-outline /></n-icon></template>
          恢复所选
        </n-button>
        <n-button
          size="small"
          type="error"
          secondary
          :disabled="!hasSelection"
          @click="confirmDelete(selected, '彻底删除', '将彻底删除选中的 ' + selected.length + ' 个项目，删除后无法恢复。')"
        >
          <template #icon><n-icon><trash-outline /></n-icon></template>
          彻底删除
        </n-button>
        <n-button size="small" type="error" quaternary :disabled="!items.length" @click="confirmEmpty">清空回收站</n-button>
      </n-flex>
      <n-flex align="center" :size="8">
        <n-text depth="3" class="hint">文件保留 30 天后自动清除</n-text>
        <n-button quaternary circle size="small" :disabled="loading" aria-label="刷新" @click="load()">
          <template #icon><n-icon :class="{ spin: loading }"><refresh-outline /></n-icon></template>
        </n-button>
      </n-flex>
    </div>

    <n-text v-if="error" type="error" class="error-text">{{ error }}</n-text>

    <div class="surface">
      <file-table
        mode="trash"
        :files="items"
        :selected="selected"
        :loading="loading"
        empty-text="回收站是空的"
        @update:selected="selected = $event"
        @action="onAction"
      />
      <div class="surface-foot">
        <span>共 {{ items.length }} 项</span>
        <n-button v-if="nextToken" size="small" quaternary :loading="loading" @click="load(nextToken)">加载更多</n-button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.trash-page {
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
</style>
