<script setup lang="ts">
import { NButton, NCheckbox, NIcon, NTag } from 'naive-ui';
import {
  ArchiveOutline,
  DocumentOutline,
  DocumentTextOutline,
  FolderOutline,
  ImageOutline,
  MusicalNotesOutline,
  PlayOutline,
  VideocamOutline,
} from '@vicons/ionicons5';
import type { PikPakFile } from '@/api/types';
import { KIND_LABELS, fileKindOf, formatBytes, formatDate, isFolder, type FileKind } from '@/utils/format';
import { thumbUrl } from '@/utils/links';
import { useUiStore } from '@/stores/ui';

/**
 * 文件表格 / 网格（纯展示）。
 * 交互约定：单击文件夹进入、单击文件选中、双击文件预览 —— 事件全部向上冒泡，
 * 视图层只管响应，不掺和渲染细节。
 */
const props = defineProps<{ files: PikPakFile[]; selected: string[] }>();
const emit = defineEmits<{
  (e: 'activate', file: PikPakFile): void;
  (e: 'click-row', file: PikPakFile, ctx: MouseEvent): void;
  (e: 'dblclick-row', file: PikPakFile): void;
  (e: 'context', file: PikPakFile, ctx: MouseEvent): void;
  (e: 'preview', file: PikPakFile): void;
  (e: 'download', file: PikPakFile): void;
  (e: 'toggle', id: string): void;
  (e: 'toggle-all'): void;
  (e: 'enter', folder: PikPakFile): void;
}>();

const ui = useUiStore();

const ICONS: Record<FileKind, unknown> = {
  folder: FolderOutline,
  video: VideocamOutline,
  audio: MusicalNotesOutline,
  image: ImageOutline,
  document: DocumentTextOutline,
  archive: ArchiveOutline,
  other: DocumentOutline,
};

const iconOf = (file: PikPakFile) => ICONS[fileKindOf(file)];
const isSelected = (id: string) => props.selected.includes(id);

function onClickRow(file: PikPakFile, ctx: MouseEvent) {
  if (isFolder(file)) emit('enter', file);
  else if (ctx.ctrlKey || ctx.metaKey) emit('toggle', file.id);
  else emit('click-row', file, ctx);
}

function onContext(ctx: MouseEvent, file: PikPakFile) {
  ctx.preventDefault();
  emit('context', file, ctx);
}
</script>

<template>
  <!-- 列表视图 -->
  <div v-if="ui.view === 'list'" class="table">
    <div class="thead">
      <span class="c-check">
        <n-checkbox
          :checked="files.length > 0 && selected.length === files.length"
          :indeterminate="selected.length > 0 && selected.length !== files.length"
          @update:checked="emit('toggle-all')"
        />
      </span>
      <span class="c-name">名称</span>
      <span class="c-size">大小</span>
      <span class="c-time">修改时间</span>
      <span class="c-act">操作</span>
    </div>
    <div
      v-for="file in files"
      :key="file.id"
      class="trow"
      :class="{ 'is-selected': isSelected(file.id), 'is-folder': isFolder(file) }"
      @click="onClickRow(file, $event)"
      @dblclick="emit('dblclick-row', file)"
      @contextmenu="onContext($event, file)"
    >
      <span class="c-check" @click.stop>
        <n-checkbox :checked="isSelected(file.id)" @update:checked="emit('toggle', file.id)" />
      </span>
      <span class="c-name">
        <n-icon size="20" class="row-icon" :color="isFolder(file) ? '#e8a33d' : '#18a058'">
          <component :is="iconOf(file)" />
        </n-icon>
        <img v-if="thumbUrl(file)" :src="thumbUrl(file)" class="thumb" alt="" loading="lazy" />
        <span class="pe-ellipsis name-text" :title="file.name">{{ file.name }}</span>
        <n-tag v-if="file.phase && file.phase !== 'PHASE_TYPE_COMPLETE'" size="tiny" type="warning" :bordered="false">
          {{ file.phase.replace('PHASE_TYPE_', '') }}
        </n-tag>
      </span>
      <span class="c-size pe-mono">{{ isFolder(file) ? '—' : formatBytes(file.size) }}</span>
      <span class="c-time pe-muted">{{ formatDate(file.modified_time || file.created_time) }}</span>
      <span class="c-act" @click.stop>
        <span class="row-actions">
          <n-button v-if="isFolder(file)" quaternary size="tiny" @click="emit('enter', file)">进入</n-button>
          <template v-else>
            <n-button quaternary size="tiny" @click="emit('preview', file)">预览</n-button>
            <n-button quaternary size="tiny" @click="emit('download', file)">下载</n-button>
          </template>
          <n-button quaternary size="tiny" @click="onContext($event, file)">更多</n-button>
        </span>
        <span class="pe-muted kind">{{ KIND_LABELS[fileKindOf(file)] }}</span>
      </span>
    </div>
  </div>

  <!-- 网格视图 -->
  <div v-else class="grid-wrap">
    <div class="pe-grid">
      <div
        v-for="file in files"
        :key="file.id"
        class="pe-card-tile"
        :class="{ 'is-active': isSelected(file.id) }"
        @click="onClickRow(file, $event)"
        @dblclick="emit('dblclick-row', file)"
        @contextmenu="onContext($event, file)"
      >
        <div class="tile-preview">
          <img v-if="thumbUrl(file)" :src="thumbUrl(file)" alt="" loading="lazy" />
          <n-icon v-else size="34" :color="isFolder(file) ? '#e8a33d' : '#18a058'">
            <component :is="iconOf(file)" />
          </n-icon>
          <n-checkbox
            class="tile-check"
            :checked="isSelected(file.id)"
            @click.stop
            @update:checked="emit('toggle', file.id)"
          />
          <n-button v-if="!isFolder(file)" class="tile-play" size="tiny" circle type="primary" @click.stop="emit('preview', file)">
            <template #icon><n-icon><play-outline /></n-icon></template>
          </n-button>
        </div>
        <div class="tile-name pe-ellipsis" :title="file.name">{{ file.name }}</div>
        <div class="pe-muted">{{ isFolder(file) ? '文件夹' : formatBytes(file.size) }}</div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
@use '@/styles/views/file-table';
</style>
