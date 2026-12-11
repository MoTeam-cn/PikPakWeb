<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton, NCheckbox, NEmpty, NIcon, NSpin, NTag, useDialog, useMessage } from 'naive-ui';
import { FolderOutline, RefreshOutline, TrashOutline, RefreshCircleOutline, TrashBinOutline } from '@vicons/ionicons5';
import { api } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { formatBytes, formatDate, isFolder } from '@/utils/format';

const message = useMessage();
const dialog = useDialog();

const items = ref<PikPakFile[]>([]);
const loading = ref(false);
const selected = ref<string[]>([]);
const nextToken = ref('');
const error = ref('');

const allSelected = computed(() => items.value.length > 0 && selected.value.length === items.value.length);

function toggle(id: string) {
  selected.value = selected.value.includes(id) ? selected.value.filter((item) => item !== id) : selected.value.concat(id);
}

function toggleAll() {
  selected.value = selected.value.length === items.value.length ? [] : items.value.map((item) => item.id);
}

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

async function restore() {
  if (!selected.value.length) return;
  loading.value = true;
  try {
    await api.batch({ operation: 'untrash', ids: selected.value });
    message.success('已恢复 ' + selected.value.length + ' 个项目');
    await load();
  } catch (err) {
    message.error(err instanceof Error ? err.message : '恢复失败');
  } finally {
    loading.value = false;
  }
}

async function restoreOne(id: string) {
  loading.value = true;
  try {
    await api.batch({ operation: 'untrash', ids: [id] });
    message.success('已恢复');
    await load();
  } catch (err) {
    message.error(err instanceof Error ? err.message : '恢复失败');
  } finally {
    loading.value = false;
  }
}

function confirmDelete(targets: string[], title: string, content: string) {
  if (!targets.length) return;
  dialog.error({
    title,
    content,
    positiveText: '确认删除',
    negativeText: '取消',
    onPositiveClick: async () => {
      loading.value = true;
      try {
        await api.batch({ operation: 'delete', ids: targets });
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

onMounted(() => void load());
</script>

<template>
  <div class="page pe-panel">
    <div class="head">
      <div class="pe-row pe-grow">
        <strong>回收站</strong>
        <n-tag size="small" :bordered="false">{{ items.length }} 项</n-tag>
        <span class="pe-muted">回收站中的文件保留 30 天后自动清除</span>
      </div>
      <div class="pe-row">
        <n-button quaternary circle :loading="loading" title="刷新" @click="load()">
          <template #icon><n-icon><refresh-outline /></n-icon></template>
        </n-button>
        <n-button size="small" secondary :disabled="!selected.length" @click="restore">
          <template #icon><n-icon><refresh-circle-outline /></n-icon></template>
          恢复所选
        </n-button>
        <n-button size="small" type="error" secondary :disabled="!selected.length" @click="confirmDelete(selected, '彻底删除', '将彻底删除选中的 ' + selected.length + ' 个项目，无法恢复。')">
          <template #icon><n-icon><trash-outline /></n-icon></template>
          彻底删除
        </n-button>
        <n-button size="small" type="error" ghost :disabled="!items.length" @click="confirmEmpty">
          <template #icon><n-icon><trash-bin-outline /></n-icon></template>
          清空回收站
        </n-button>
      </div>
    </div>

    <n-spin :show="loading">
      <n-empty v-if="error" :description="error" style="padding: 40px 0" />
      <n-empty v-else-if="!items.length" description="回收站是空的" style="padding: 56px 0" />
      <div v-else class="table">
        <div class="thead">
          <span class="cell-check">
            <n-checkbox :checked="allSelected" :indeterminate="selected.length > 0 && !allSelected" @update:checked="toggleAll" />
          </span>
          <span class="cell-name">名称</span>
          <span class="cell-size">大小</span>
          <span class="cell-time">删除时间</span>
          <span class="cell-act">操作</span>
        </div>
        <div
          v-for="file in items"
          :key="file.id"
          class="trow"
          :class="{ 'is-selected': selected.includes(file.id) }"
          @click="toggle(file.id)"
        >
          <span class="cell-check" @click.stop>
            <n-checkbox :checked="selected.includes(file.id)" @update:checked="toggle(file.id)" />
          </span>
          <span class="cell-name">
            <n-icon size="18" :color="isFolder(file) ? '#e8a33d' : '#18a058'"><folder-outline /></n-icon>
            <span class="pe-ellipsis">{{ file.name }}</span>
          </span>
          <span class="cell-size pe-mono">{{ isFolder(file) ? '—' : formatBytes(file.size) }}</span>
          <span class="cell-time pe-muted">{{ formatDate(file.modified_time || file.created_time) }}</span>
          <span class="cell-act" @click.stop>
            <n-button quaternary size="tiny" @click="restoreOne(file.id)">恢复</n-button>
            <n-button quaternary size="tiny" type="error" @click="confirmDelete([file.id], '彻底删除', '将彻底删除「' + file.name + '」，无法恢复。')">删除</n-button>
          </span>
        </div>
      </div>
      <div v-if="nextToken" class="load-more">
        <n-button size="small" @click="load(nextToken)">加载更多</n-button>
      </div>
    </n-spin>
  </div>
</template>

<style scoped lang="scss">
.page {
  height: 100%;
  display: flex;
  flex-direction: column;
  padding: 14px;
  overflow: auto;
}

.head {
  display: flex;
  align-items: center;
  gap: 12px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.thead,
.trow {
  display: grid;
  grid-template-columns: 40px minmax(220px, 1fr) 110px 150px 130px;
  align-items: center;
  gap: 8px;
  padding: 8px 10px;
  font-size: 13px;
}

.thead {
  color: var(--n-text-color-3, #888);
  font-size: 12px;
  border-bottom: 1px solid var(--pe-border);
}

.trow {
  border-radius: 8px;
  cursor: default;
  user-select: none;
}

.trow:hover {
  background: rgba(128, 128, 128, 0.1);
}

.trow.is-selected {
  background: rgba(24, 160, 88, 0.14);
}

.cell-name {
  display: flex;
  align-items: center;
  gap: 8px;
  min-width: 0;
}

.cell-act {
  display: flex;
  align-items: center;
  justify-content: flex-end;
  gap: 2px;
}

.load-more {
  text-align: center;
  padding: 12px;
}
</style>
