<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import {
  NBreadcrumb,
  NBreadcrumbItem,
  NButton,
  NEmpty,
  NFlex,
  NIcon,
  NList,
  NListItem,
  NModal,
  NScrollbar,
  NSpin,
  NText,
} from 'naive-ui';
import { ChevronForwardOutline, FolderOutline } from '@vicons/ionicons5';
import { api } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { isFolder } from '@/utils/format';

const props = defineProps<{ show: boolean; title?: string; loading?: boolean }>();
const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'pick', targetId: string, targetName: string, targetPath: string): void;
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
    <n-flex vertical :size="12">
      <n-breadcrumb>
        <n-breadcrumb-item v-for="(crumb, index) in stack" :key="crumb.id || 'root'">
          <n-button v-if="index < stack.length - 1" text type="primary" size="small" @click="goto(index)">
            {{ crumb.name }}
          </n-button>
          <n-text v-else>{{ crumb.name }}</n-text>
        </n-breadcrumb-item>
      </n-breadcrumb>

      <n-spin v-if="busy" size="small" style="display: block; margin: 24px auto" />
      <n-empty v-else-if="!folders.length" description="该目录下没有子文件夹" style="margin: 24px 0" />
      <n-scrollbar v-else style="max-height: 320px">
        <n-list hoverable>
          <n-list-item v-for="folder in folders" :key="folder.id" style="cursor: pointer" @click="enter(folder)">
            <n-flex align="center" :size="8">
              <n-icon size="18" color="#e8a33d"><folder-outline /></n-icon>
              <n-text style="flex: 1; min-width: 0">{{ folder.name }}</n-text>
              <n-icon size="14" style="opacity: 0.4"><chevron-forward-outline /></n-icon>
            </n-flex>
          </n-list-item>
        </n-list>
      </n-scrollbar>

      <n-text v-if="error" type="error">{{ error }}</n-text>
    </n-flex>

    <template #footer>
      <n-flex justify="end" :size="8">
        <n-button @click="emit('update:show', false)">取消</n-button>
        <n-button
          type="primary"
          :loading="props.loading"
          @click="emit('pick', current.id, current.name, stack.slice(1).map((crumb) => crumb.name).join('/'))"
        >
          选中「{{ current.name }}」
        </n-button>
      </n-flex>
    </template>
  </n-modal>
</template>
