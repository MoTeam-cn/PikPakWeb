<script setup lang="ts">
import { computed } from 'vue';
import {
  NButton,
  NButtonGroup,
  NDropdown,
  NIcon,
  NInput,
  NSelect,
  NTooltip,
} from 'naive-ui';
import {
  AddOutline,
  ArrowUpOutline,
  ChevronForwardOutline,
  CloudDownloadOutline,
  CreateOutline,
  DownloadOutline,
  GridOutline,
  LinkOutline,
  ListOutline,
  PlayOutline,
  RefreshOutline,
  SearchOutline,
  TrashOutline,
} from '@vicons/ionicons5';
import { SORT_OPTIONS, useFilesStore } from '@/stores/files';
import { useUiStore } from '@/stores/ui';
import type { PikPakFile } from '@/api/types';

/**
 * 文件页工具条：导航条（返回/面包屑/搜索/排序/视图）+ 动作条（新建类 vs 选中类自动切换）。
 * 纯交互层，业务动作由视图层处理。
 */
const props = defineProps<{
  loading?: boolean;
  selectionCount: number;
  selectionItems: PikPakFile[];
}>();
const emit = defineEmits<{
  (e: 'refresh'): void;
  (e: 'create-folder'): void;
  (e: 'offline'): void;
  (e: 'import-hash'): void;
  (e: 'open'): void;
  (e: 'download'): void;
  (e: 'rename', file: PikPakFile): void;
  (e: 'copy-move', mode: 'copy' | 'move'): void;
  (e: 'trash'): void;
  (e: 'clear-selection'): void;
  (e: 'goto', index: number): void;
}>();

const files = useFilesStore();
const ui = useUiStore();

const sortValue = computed({
  get: () => files.sort,
  set: (value: string) => {
    files.sort = value;
  },
});

const hasSelection = computed(() => props.selectionCount > 0);
const oneSelected = computed(() => props.selectionCount === 1);

const selectionOptions = [
  { label: '复制到…', key: 'copy' },
  { label: '移动到…', key: 'move' },
];
</script>

<template>
  <div class="bar pe-panel">
    <n-tooltip trigger="hover">
      <template #trigger>
        <n-button quaternary circle :disabled="files.stack.length <= 1" @click="files.goUp()">
          <template #icon><n-icon><arrow-up-outline /></n-icon></template>
        </n-button>
      </template>
      返回上级（Backspace）
    </n-tooltip>

    <div class="crumbs pe-grow">
      <template v-for="(crumb, index) in files.stack" :key="crumb.id || 'root'">
        <button
          class="crumb"
          :class="{ 'is-current': index === files.stack.length - 1 }"
          @click="emit('goto', index)"
        >
          {{ crumb.name }}
        </button>
        <n-icon v-if="index < files.stack.length - 1" size="12" class="crumb-sep"><chevron-forward-outline /></n-icon>
      </template>
    </div>

    <n-input v-model:value="files.keyword" placeholder="在当前目录搜索" clearable size="small" style="width: 180px">
      <template #prefix><n-icon><search-outline /></n-icon></template>
    </n-input>
    <n-select v-model:value="sortValue" :options="SORT_OPTIONS" size="small" style="width: 150px" />
    <n-button-group size="small">
      <n-button :type="ui.view === 'list' ? 'primary' : 'default'" secondary @click="ui.view = 'list'">
        <template #icon><n-icon><list-outline /></n-icon></template>
      </n-button>
      <n-button :type="ui.view === 'grid' ? 'primary' : 'default'" secondary @click="ui.view = 'grid'">
        <template #icon><n-icon><grid-outline /></n-icon></template>
      </n-button>
    </n-button-group>
    <n-button quaternary circle size="small" :loading="props.loading" title="刷新" @click="emit('refresh')">
      <template #icon><n-icon><refresh-outline /></n-icon></template>
    </n-button>
  </div>

  <div class="bar pe-panel actions">
    <template v-if="!hasSelection">
      <n-button type="primary" size="small" @click="emit('create-folder')">
        <template #icon><n-icon><add-outline /></n-icon></template>
        新建文件夹
      </n-button>
      <n-button size="small" secondary @click="emit('offline')">
        <template #icon><n-icon><cloud-download-outline /></n-icon></template>
        离线下载
      </n-button>
      <n-button size="small" quaternary @click="emit('import-hash')">
        <template #icon><n-icon><link-outline /></n-icon></template>
        秒传导入
      </n-button>
      <span class="pe-muted hint">单击文件夹进入 · 单击文件选中 · 双击文件预览</span>
    </template>

    <template v-else>
      <span class="selected-count">已选 {{ props.selectionCount }} 项</span>
      <n-button size="small" secondary :disabled="!oneSelected" @click="emit('open')">
        <template #icon><n-icon><play-outline /></n-icon></template>
        打开
      </n-button>
      <n-button size="small" secondary @click="emit('download')">
        <template #icon><n-icon><download-outline /></n-icon></template>
        下载
      </n-button>
      <n-button
        size="small"
        secondary
        :disabled="!oneSelected"
        @click="emit('rename', props.selectionItems[0])"
      >
        <template #icon><n-icon><create-outline /></n-icon></template>
        重命名
      </n-button>
      <n-dropdown :options="selectionOptions" trigger="click" @select="(key: string) => emit('copy-move', key as 'copy' | 'move')">
        <n-button size="small" quaternary>复制/移动…</n-button>
      </n-dropdown>
      <n-button size="small" type="error" secondary @click="emit('trash')">
        <template #icon><n-icon><trash-outline /></n-icon></template>
        移入回收站
      </n-button>
      <n-button size="small" quaternary @click="emit('clear-selection')">取消选择</n-button>
    </template>
  </div>
</template>

<style scoped lang="scss">
@use '@/styles/views/files-toolbar';
</style>
