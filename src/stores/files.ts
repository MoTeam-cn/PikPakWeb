import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { isFolder } from '@/utils/format';

export interface Crumb {
  id: string;
  name: string;
}

export const SORT_OPTIONS = [
  { label: '名称 A→Z', value: 'file_name' },
  { label: '名称 Z→A', value: '-file_name' },
  { label: '大小 小→大', value: 'size' },
  { label: '大小 大→小', value: '-size' },
  { label: '修改时间 旧→新', value: 'modified_time' },
  { label: '修改时间 新→旧', value: '-modified_time' },
];

export const useFilesStore = defineStore('files', () => {
  const items = ref<PikPakFile[]>([]);
  const loading = ref(false);
  const loadingMore = ref(false);
  const error = ref('');
  const stack = ref<Crumb[]>([{ id: '', name: '我的文件' }]);
  const nextToken = ref('');
  const selected = ref<string[]>([]);
  const keyword = ref('');
  const sort = ref('file_name');

  const current = computed(() => stack.value[stack.value.length - 1]);
  const parentId = computed(() => current.value.id);
  const crumbLabel = computed(() => stack.value.map((crumb) => crumb.name).join(' / '));

  const filtered = computed(() => {
    const text = keyword.value.trim().toLowerCase();
    const list = text ? items.value.filter((file) => file.name.toLowerCase().includes(text)) : items.value.slice();
    const key = sort.value.replace(/^-/, '');
    const direction = sort.value.startsWith('-') ? -1 : 1;
    const foldersFirst = (a: PikPakFile, b: PikPakFile) => Number(isFolder(b)) - Number(isFolder(a));
    return list.sort((a, b) => {
      const byKind = foldersFirst(a, b);
      if (byKind !== 0 && key !== 'file_name') return byKind;
      if (key === 'size') return (Number(a.size || 0) - Number(b.size || 0)) * direction || foldersFirst(a, b);
      if (key === 'modified_time') {
        return (new Date(a.modified_time || 0).getTime() - new Date(b.modified_time || 0).getTime()) * direction || foldersFirst(a, b);
      }
      return a.name.localeCompare(b.name, 'zh-Hans-CN') * direction || foldersFirst(a, b);
    });
  });

  const selectedItems = computed(() => items.value.filter((file) => selected.value.includes(file.id)));
  const totalCount = computed(() => items.value.length);

  function reset(): void {
    items.value = [];
    nextToken.value = '';
    selected.value = [];
    keyword.value = '';
    error.value = '';
    stack.value = [{ id: '', name: '我的文件' }];
  }

  async function load(id: string = parentId.value): Promise<void> {
    loading.value = true;
    error.value = '';
    selected.value = [];
    try {
      const result = await api.listFiles({ parent_id: id, page_size: 200 });
      items.value = result.files;
      nextToken.value = result.next_page_token || '';
    } catch (err) {
      error.value = err instanceof Error ? err.message : String(err);
      items.value = [];
    } finally {
      loading.value = false;
    }
  }

  async function loadMore(): Promise<void> {
    if (!nextToken.value || loadingMore.value) return;
    loadingMore.value = true;
    try {
      const result = await api.listFiles({ parent_id: parentId.value, page_token: nextToken.value, page_size: 200 });
      items.value = items.value.concat(result.files);
      nextToken.value = result.next_page_token || '';
    } finally {
      loadingMore.value = false;
    }
  }

  async function open(file: PikPakFile): Promise<void> {
    stack.value = stack.value.concat({ id: file.id, name: file.name });
    await load(file.id);
  }

  async function goto(index: number): Promise<void> {
    if (index < 0 || index >= stack.value.length - 1) return;
    stack.value = stack.value.slice(0, index + 1);
    await load(stack.value[index].id);
  }

  async function goUp(): Promise<void> {
    if (stack.value.length <= 1) return;
    await goto(stack.value.length - 2);
  }

  async function refresh(): Promise<void> {
    await load();
  }

  async function createFolder(name: string): Promise<void> {
    await api.createFolder(name, parentId.value);
    await load();
  }

  async function rename(id: string, name: string): Promise<void> {
    await api.rename(id, name);
    await load();
  }

  async function trash(ids: string[]): Promise<void> {
    if (!ids.length) return;
    await api.batch({ operation: 'trash', ids });
    selected.value = [];
    await load();
  }

  async function copyTo(ids: string[], targetId: string): Promise<void> {
    await api.batch({ operation: 'copy', ids, to_parent_id: targetId });
    selected.value = [];
    await load();
  }

  async function moveTo(ids: string[], targetId: string): Promise<void> {
    await api.batch({ operation: 'move', ids, to_parent_id: targetId });
    selected.value = [];
    await load();
  }

  function toggle(id: string): void {
    selected.value = selected.value.includes(id)
      ? selected.value.filter((item) => item !== id)
      : selected.value.concat(id);
  }

  function toggleAll(): void {
    selected.value = selected.value.length === filtered.value.length ? [] : filtered.value.map((file) => file.id);
  }

  function clearSelection(): void {
    selected.value = [];
  }

  return {
    items,
    loading,
    loadingMore,
    error,
    stack,
    nextToken,
    selected,
    keyword,
    sort,
    current,
    parentId,
    crumbLabel,
    filtered,
    selectedItems,
    totalCount,
    load,
    loadMore,
    open,
    goto,
    goUp,
    refresh,
    createFolder,
    rename,
    trash,
    copyTo,
    moveTo,
    toggle,
    toggleAll,
    clearSelection,
    reset,
  };
});
