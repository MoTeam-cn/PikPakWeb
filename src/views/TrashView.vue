<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton, NCard, NFlex, NIcon, NSpace, NText, useDialog, useMessage } from 'naive-ui';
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
  <n-card size="small" :bordered="true">
    <n-space vertical :size="12">
      <n-flex align="center" justify="space-between">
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
          <n-button size="small" type="error" ghost :disabled="!items.length" @click="confirmEmpty">清空回收站</n-button>
        </n-flex>
        <n-button quaternary circle size="small" :loading="loading" @click="load()">
          <template #icon><n-icon><refresh-outline /></n-icon></template>
        </n-button>
      </n-flex>

      <n-text v-if="error" type="error">{{ error }}</n-text>

      <file-table
        mode="trash"
        :files="items"
        :selected="selected"
        :loading="loading"
        empty-text="回收站是空的"
        @update:selected="selected = $event"
        @action="onAction"
      />

      <n-flex align="center" justify="space-between">
        <n-text depth="3">共 {{ items.length }} 项 · 回收站中的文件保留 30 天后自动清除</n-text>
        <n-button v-if="nextToken" size="small" :loading="loading" @click="load(nextToken)">加载更多</n-button>
      </n-flex>
    </n-space>
  </n-card>
</template>
