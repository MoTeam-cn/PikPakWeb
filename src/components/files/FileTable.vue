<script setup lang="ts">
import { computed, h, ref, type Component } from 'vue';
import {
  NButton,
  NDataTable,
  NDropdown,
  NIcon,
  NTag,
  type DataTableColumns,
  type DropdownOption,
} from 'naive-ui';
import {
  ArchiveOutline,
  DocumentOutline,
  DocumentTextOutline,
  FolderOutline,
  ImageOutline,
  MusicalNotesOutline,
  VideocamOutline,
} from '@vicons/ionicons5';
import type { PikPakFile } from '@/api/types';
import { fileKindOf, formatBytes, formatDate, isFolder } from '@/utils/format';

type Mode = 'files' | 'trash';
type ActionKey = 'copy' | 'move' | 'trash' | 'restore' | 'delete';

const props = withDefaults(
  defineProps<{
    files: PikPakFile[];
    selected: string[];
    loading?: boolean;
    mode?: Mode;
    emptyText?: string;
    /** 表格内高（由页面按视口算出来），超出即内部纵向滚动 */
    maxHeight?: number;
    /** 手机宽度：收窄列、隐藏时间列，让名称 / 大小 / 操作一屏放下 */
    compact?: boolean;
  }>(),
  { loading: false, mode: 'files', compact: false },
);

const emit = defineEmits<{
  (e: 'update:selected', ids: string[]): void;
  (e: 'open', file: PikPakFile): void;
  (e: 'preview', file: PikPakFile): void;
  (e: 'download', file: PikPakFile): void;
  (e: 'export', file: PikPakFile): void;
  (e: 'rename', file: PikPakFile): void;
  (e: 'links', file: PikPakFile): void;
  (e: 'action', key: ActionKey, ids: string[]): void;
}>();

const ICONS: Record<string, Component> = {
  folder: FolderOutline,
  video: VideocamOutline,
  audio: MusicalNotesOutline,
  image: ImageOutline,
  document: DocumentTextOutline,
  archive: ArchiveOutline,
  other: DocumentOutline,
};

const idsFor = (file: PikPakFile): string[] =>
  props.selected.includes(file.id) ? props.selected.slice() : [file.id];

function toggle(file: PikPakFile) {
  emit(
    'update:selected',
    props.selected.includes(file.id)
      ? props.selected.filter((id) => id !== file.id)
      : props.selected.concat(file.id),
  );
}

function isFromControl(event: MouseEvent): boolean {
  const el = event.target as HTMLElement | null;
  return !!el?.closest('button, a, input, textarea, .n-checkbox, .n-dropdown');
}

/** 触屏没有双击：单击文件夹直接进入，单击文件直接预览 */
function isTouchDevice(): boolean {
  return typeof window !== 'undefined' && window.matchMedia('(hover: none)').matches;
}

/*
 * 桌面：单击只选中（便于多选 / 选择条操作），双击才打开——文件夹进入、文件预览。
 * 触屏：单击就等于打开，避免要求手机用户双击。
 */
function onRowClick(file: PikPakFile, event: MouseEvent) {
  if (isFromControl(event)) return;
  if (props.mode === 'trash') {
    toggle(file);
    return;
  }
  if (isTouchDevice()) {
    if (isFolder(file)) emit('open', file);
    else emit('preview', file);
    return;
  }
  if (event.ctrlKey || event.metaKey) toggle(file);
  else emit('update:selected', [file.id]);
}

function moreOptions(file: PikPakFile): DropdownOption[] {
  if (isFolder(file)) {
    return [
      { label: '获取链接 / 发送…', key: 'links' },
      { label: '重命名', key: 'rename' },
      { label: '复制到…', key: 'copy' },
      { label: '移动到…', key: 'move' },
      { type: 'divider', key: 'd1' },
      { label: '删除', key: 'trash' },
    ];
  }
  return [
    { label: '下载', key: 'download' },
    { label: '导出秒传链接', key: 'export' },
    { label: '获取链接 / 发送…', key: 'links' },
    { type: 'divider', key: 'd1' },
    { label: '重命名', key: 'rename' },
    { label: '复制到…', key: 'copy' },
    { label: '移动到…', key: 'move' },
    { type: 'divider', key: 'd2' },
    { label: '删除', key: 'trash' },
  ];
}

function onMore(key: string, file: PikPakFile) {
  if (key === 'download') emit('download', file);
  else if (key === 'export') emit('export', file);
  else if (key === 'rename') emit('rename', file);
  else if (key === 'links') emit('links', file);
  else emit('action', key as ActionKey, idsFor(file));
}

const columns = computed<DataTableColumns<PikPakFile>>(() => [
  { type: 'selection', width: props.compact ? 34 : 40, align: 'center' },
  {
    title: '名称',
    key: 'name',
    minWidth: props.compact ? 156 : 320,
    render: (file) => {
      const kind = fileKindOf(file);
      return h('div', { class: 'name-cell' }, [
        h(NIcon, { size: 15, class: ['file-glyph', 'file-glyph--' + kind] }, { default: () => h(ICONS[kind] || DocumentOutline) }),
        h('span', { class: 'name-text', title: file.name }, file.name),
        file.phase && file.phase !== 'PHASE_TYPE_COMPLETE'
          ? h(
              NTag,
              { size: 'tiny', type: 'warning', bordered: false, class: 'name-tag' },
              { default: () => String(file.phase || '').replace('PHASE_TYPE_', '') },
            )
          : null,
      ]);
    },
  },
  {
    title: '大小',
    key: 'size',
    width: props.compact ? 84 : 100,
    align: 'right',
    render: (file) =>
      file ? h('span', { class: 'num-cell' }, isFolder(file) ? '—' : formatBytes(file.size)) : '',
  },
  ...(props.compact
    ? []
    : [
        {
          title: props.mode === 'trash' ? '删除时间' : '修改时间',
          key: 'modified_time',
          width: 164,
          render: (file: PikPakFile) =>
            h('span', { class: 'num-cell time-cell' }, formatDate(file.modified_time || file.created_time)),
        },
      ]),
  {
    title: '',
    key: 'actions',
    width: props.compact ? 88 : 116,
    align: 'right',
    render: (file) => {
      if (props.mode === 'trash') {
        return h('div', { class: 'row-actions row-actions--always' }, [
          h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => emit('action', 'restore', idsFor(file)) }, {
            default: () => '恢复',
          }),
          h(NButton, { text: true, type: 'error', size: 'small', onClick: () => emit('action', 'delete', idsFor(file)) }, {
            default: () => '删除',
          }),
        ]);
      }
      return h('div', { class: 'row-actions' }, [
        isFolder(file)
          ? h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => emit('open', file) }, {
              default: () => '打开',
            })
          : h(NButton, { text: true, type: 'primary', size: 'small', onClick: () => emit('preview', file) }, {
              default: () => '预览',
            }),
        h(
          NDropdown,
          { options: moreOptions(file), trigger: 'click', onSelect: (key: string) => onMore(key, file) },
          { default: () => h(NButton, { text: true, size: 'small', class: 'more-btn' }, { default: () => '更多' }) },
        ),
      ]);
    },
  },
]);

const ctxFile = ref<PikPakFile | null>(null);
const showCtx = ref(false);
const ctxX = ref(0);
const ctxY = ref(0);

function openCtx(file: PikPakFile, event: MouseEvent) {
  event.preventDefault();
  if (!props.selected.includes(file.id)) emit('update:selected', [file.id]);
  ctxFile.value = file;
  ctxX.value = event.clientX;
  ctxY.value = event.clientY;
  showCtx.value = true;
}

const ctxOptions = computed<DropdownOption[]>(() => {
  const file = ctxFile.value;
  if (!file) return [];
  if (props.mode === 'trash') {
    return [
      { label: '恢复', key: 'restore' },
      { label: '彻底删除', key: 'delete' },
    ];
  }
  const folder = isFolder(file);
  return [
    folder ? { label: '打开', key: 'open' } : { label: '预览', key: 'preview' },
    ...(folder ? [] : [{ label: '下载', key: 'download' }, { label: '导出秒传链接', key: 'export' }]),
    { label: '获取链接 / 发送…', key: 'links' },
    { type: 'divider', key: 'd1' },
    { label: '重命名', key: 'rename' },
    { label: '复制到…', key: 'copy' },
    { label: '移动到…', key: 'move' },
    { type: 'divider', key: 'd2' },
    { label: '删除', key: 'trash' },
  ] as DropdownOption[];
});

function onCtxSelect(key: string) {
  const file = ctxFile.value;
  showCtx.value = false;
  if (!file) return;
  if (key === 'open') emit('open', file);
  else if (key === 'preview') emit('preview', file);
  else if (key === 'download') emit('download', file);
  else if (key === 'export') emit('export', file);
  else if (key === 'rename') emit('rename', file);
  else if (key === 'links') emit('links', file);
  else emit('action', key as ActionKey, idsFor(file));
}

function rowProps(file: PikPakFile) {
  return {
    style: 'cursor: pointer',
    onClick: (event: MouseEvent) => onRowClick(file, event),
    onDblclick: (event: MouseEvent) => {
      if (!isFromControl(event)) emit('open', file);
    },
    onContextmenu: (event: MouseEvent) => openCtx(file, event),
  };
}
</script>

<template>
  <div class="file-table" :class="{ 'file-table--compact': props.compact }">
    <n-data-table
      size="small"
      :columns="columns"
      :data="props.files"
      :loading="props.loading"
  :max-height="props.maxHeight"
      :row-key="(file: PikPakFile) => file.id"
      :checked-row-keys="props.selected"
      :row-props="rowProps"
      :pagination="false"
      :scroll-x="props.compact ? undefined : 720"
      @update:checked-row-keys="(keys: Array<string | number>) => emit('update:selected', keys.map(String))"
    >
      <template #empty>
        <div class="table-empty">{{ props.emptyText || '没有数据' }}</div>
      </template>
    </n-data-table>

    <n-dropdown
      trigger="manual"
      placement="bottom-start"
      :show="showCtx"
      :x="ctxX"
      :y="ctxY"
      :options="ctxOptions"
      @select="onCtxSelect"
      @clickoutside="showCtx = false"
    />
  </div>
</template>

<style scoped lang="scss">
.file-table {
  :deep(.n-data-table-th) {
    height: 34px;
    font-size: 12px;
    font-weight: 500;
    letter-spacing: 0;
    color: var(--app-text-3);
  }

  :deep(.n-data-table-td) {
    height: 40px;
  }

  :deep(.n-data-table-td),
  :deep(.n-data-table-th) {
    padding-left: 12px;
    padding-right: 12px;
  }

  :deep(.n-data-table-tr:hover .row-actions) {
    opacity: 1;
  }

  :deep(.n-data-table-empty) {
    padding: 52px 0;
  }

  :deep(.name-cell) {
    display: flex;
    align-items: center;
    gap: 8px;
    min-width: 0;
  }

  :deep(.file-glyph) {
    flex: none;
    color: var(--app-text-3);
  }

  :deep(.file-glyph--folder) {
    color: var(--app-brand);
  }

  :deep(.name-text) {
    font-weight: 500;
    color: var(--app-text);
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  :deep(.name-tag) {
    flex: none;
    margin-left: 2px;
  }

  :deep(.num-cell) {
    font-family: var(--font-mono);
    font-variant-numeric: tabular-nums;
    font-size: 11.5px;
    color: var(--app-text-2);
  }

  :deep(.time-cell) {
    color: var(--app-text-3);
  }

  :deep(.row-actions) {
    display: flex;
    align-items: center;
    justify-content: flex-end;
    gap: 4px;
    opacity: 0;
    transition: opacity 0.12s ease;
  }

  :deep(.row-actions--always) {
    opacity: 1;
  }

  :deep(.more-btn) {
    color: var(--app-text-3);
  }

  :deep(.table-empty) {
    padding: 40px 0;
    text-align: center;
    font-size: 12.5px;
    color: var(--app-text-3);
  }

  /*
   * 紧凑模式必须写在基础规则之后：选择器同权重（.file-table--compact 与 .file-table 各一个类），
   * 先写会被后面的 40px 行高 / 12px 内边距覆盖，手机上就看不到放大后的触控行高。
   */
  &--compact :deep(.n-data-table-td) {
    height: 46px;
    padding-left: 8px;
    padding-right: 8px;
  }

  &--compact :deep(.n-data-table-th) {
    padding-left: 8px;
    padding-right: 8px;
  }

  /* 触屏没有 hover，行内操作必须常驻，否则整列看起来是空的 */
  &--compact :deep(.row-actions) {
    flex-wrap: nowrap;
    gap: 2px;
    opacity: 1;
    white-space: nowrap;
  }

  &--compact :deep(.row-actions .n-button) {
    padding: 0 3px;
  }

  &--compact :deep(.n-data-table-tr .row-actions) {
    opacity: 1;
  }
}
</style>
