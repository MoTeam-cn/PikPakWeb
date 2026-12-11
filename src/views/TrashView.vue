<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton, NCard, NIcon, NText, useDialog, useMessage } from 'naive-ui';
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
  <div class="page">
    <div class="page-head">
      <span class="page-title">回收站</span>
      <span class="page-sub">删除的文件保留 30 天</span>

      <span class="grow" />

      <div class="row header-actions">
        <n-button size="small" secondary :disabled="!hasSelection" @click="restore(selected)">
          <template #icon><n-icon :size="15"><refresh-circle-outline /></n-icon></template>
          恢复所选
        </n-button>
        <n-button
          size="small"
          secondary
          type="error"
          :disabled="!hasSelection"
          @click="confirmDelete(selected, '彻底删除', '将彻底删除选中的 ' + selected.length + ' 个项目，删除后无法恢复。')"
        >
          <template #icon><n-icon :size="15"><trash-outline /></n-icon></template>
          彻底删除
        </n-button>
        <span class="head-divider" />
        <n-button size="small" quaternary type="error" :disabled="!items.length" @click="confirmEmpty">清空回收站</n-button>
        <n-button quaternary circle size="small" :disabled="loading" aria-label="刷新" @click="load()">
          <template #icon><n-icon :class="{ spin: loading }"><refresh-outline /></n-icon></template>
        </n-button>
      </div>
    </div>

    <n-card
      size="small"
      class="list-card"
      :class="{ 'list-card--empty': !items.length }"
      content-style="padding: 0"
    >
      <n-text v-if="error" depth="3" class="error-text">{{ error }}</n-text>

      <file-table
        mode="trash"
        :files="items"
        :selected="selected"
        :loading="loading"
        empty-text="回收站是空的"
        @update:selected="(ids: string[]) => (selected = ids)"
        @action="onAction"
      />

      <div class="table-foot">
        <span>
          共 <span class="num">{{ items.length }}</span> 项<template v-if="hasSelection">
            · 已选 <span class="num">{{ selected.length }}</span> 项</template
          >
        </span>
        <n-button v-if="nextToken" size="small" quaternary :disabled="loading" @click="load(nextToken)">加载更多</n-button>
      </div>
    </n-card>
  </div>
</template>

<style scoped lang="scss">
.page-head {
  flex-wrap: wrap;
}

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

.list-card {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
  overflow: hidden;
}

.list-card--empty {
  flex: 0 0 auto;
}

.list-card :deep(.n-card-content) {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.list-card :deep(.file-table) {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  min-height: 0;
}

.table-foot {
  margin-top: auto;
}

.header-actions {
  flex-wrap: nowrap;
}

.error-text {
  display: block;
  padding: 10px 14px;
  font-size: 12.5px;
  color: var(--app-error, #f87171);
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
  .header-actions {
    flex-wrap: wrap;
  }
}
</style>
