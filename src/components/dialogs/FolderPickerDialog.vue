<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton, NEmpty, NIcon, NModal, NSpin } from 'naive-ui';
import { ChevronForwardOutline, FolderOutline } from '@vicons/ionicons5';
import { api } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { isFolder } from '@/utils/format';

const props = defineProps<{ show: boolean; title?: string; loading?: boolean }>();
const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'pick', targetId: string, targetName: string): void;
}>();

const stack = ref<Array<{ id: string; name: string }>>([{ id: '', name: '我的文件' }]);
const folders = ref<PikPakFile[]>([]);
const busy = ref(false);
const error = ref('');

const current = computed(() => stack.value[stack.value.length - 1]);

async function load(id: string) {
  busy.value = true;
  error.value = '';
  try {
    const result = await api.listFiles({ parent_id: id, page_size: 200 });
    folders.value = result.files.filter((file) => isFolder(file));
  } catch (err) {
    error.value = err instanceof Error ? err.message : '目录读取失败';
    folders.value = [];
  } finally {
    busy.value = false;
  }
}

watch(
  () => props.show,
  (visible) => {
    if (visible) {
      stack.value = [{ id: '', name: '我的文件' }];
      void load('');
    }
  },
);

async function enter(folder: PikPakFile) {
  stack.value = stack.value.concat({ id: folder.id, name: folder.name });
  await load(folder.id);
}

async function goto(index: number) {
  stack.value = stack.value.slice(0, index + 1);
  await load(stack.value[index].id);
}
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    :title="props.title || '选择目标文件夹'"
    style="width: 560px"
    @update:show="emit('update:show', $event)"
  >
    <div class="crumbs">
      <template v-for="(crumb, index) in stack" :key="crumb.id || 'root'">
        <n-button text type="primary" size="small" @click="goto(index)">{{ crumb.name }}</n-button>
        <n-icon v-if="index < stack.length - 1" size="14"><chevron-forward-outline /></n-icon>
      </template>
    </div>

    <div class="picker-list">
      <n-spin v-if="busy" size="small" style="display: block; margin: 24px auto" />
      <n-empty v-else-if="!folders.length" description="该目录下没有子文件夹" style="margin: 24px 0" />
      <div v-for="folder in folders" v-else :key="folder.id" class="picker-row" @click="enter(folder)">
        <n-icon size="18" color="#18a058"><folder-outline /></n-icon>
        <span class="pe-ellipsis">{{ folder.name }}</span>
        <n-icon size="14" class="chev"><chevron-forward-outline /></n-icon>
      </div>
      <p v-if="error" class="pe-muted">{{ error }}</p>
    </div>

    <template #footer>
      <div class="pe-row" style="justify-content: flex-end">
        <n-button @click="emit('update:show', false)">取消</n-button>
        <n-button type="primary" :loading="props.loading" @click="emit('pick', current.id, current.name)">
          选中「{{ current.name }}」
        </n-button>
      </div>
    </template>
  </n-modal>
</template>

<style scoped lang="scss">
.crumbs {
  display: flex;
  align-items: center;
  gap: 4px;
  flex-wrap: wrap;
  margin-bottom: 12px;
}

.picker-list {
  max-height: 320px;
  overflow: auto;
  border: 1px solid var(--pe-border);
  border-radius: 10px;
  padding: 6px;
}

.picker-row {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 9px 10px;
  border-radius: 8px;
  cursor: pointer;
  font-size: 13px;
}

.picker-row:hover {
  background: rgba(128, 128, 128, 0.12);
}

.picker-row .chev {
  margin-left: auto;
  opacity: 0.4;
}
</style>
