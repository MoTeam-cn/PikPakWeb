<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { NButton, NIcon, NSpin } from 'naive-ui';
import { DownloadOutline, RefreshOutline } from '@vicons/ionicons5';
import { OFFICE_PREVIEW_LIMIT, officePreviewMode } from '@/utils/preview';

/**
 * Office 预览：docx 交给 docx-preview 按页排版，表格交给 SheetJS 转成只读网格。
 * 两个库都按需加载，只在真正打开对应文件时下载对应 chunk。
 */
const props = defineProps<{ src: string; ext: string; size?: number }>();
const emit = defineEmits<{ (event: 'download'): void }>();

const MAX_ROWS = 300;
const MAX_COLS = 30;

const loading = ref(true);
const error = ref('');
const docxHost = ref<HTMLElement | null>(null);
const pages = ref(0);
const sheetNames = ref<string[]>([]);
const activeSheet = ref(0);
interface Cell {
  text: string;
  num: boolean;
}

const rows = ref<Cell[][]>([]);
const frozen = ref(0);
const truncated = ref(false);

const mode = computed(() => officePreviewMode(props.ext));
const sheetLabel = computed(() => (sheetNames.value.length ? sheetNames.value[activeSheet.value] : ''));

function cell(value: unknown): Cell {
  if (value === null || value === undefined || value === '') return { text: '', num: false };
  if (value instanceof Date) return { text: value.toISOString().slice(0, 10), num: false };
  if (typeof value === 'number') {
    const text = Number.isInteger(value) ? value.toLocaleString('zh-CN') : String(Math.round(value * 1000) / 1000);
    return { text, num: true };
  }
  return { text: String(value), num: false };
}

function showSheet(index: number) {
  activeSheet.value = index;
  void renderSheet(index);
}

async function renderSheet(index: number) {
  const XLSX = await import('xlsx');
  const wb = XLSX.read(await loadBuffer(), { type: 'array' });
  sheetNames.value = wb.SheetNames;
  const sheet = wb.Sheets[wb.SheetNames[index]];
  if (!sheet) return;
  const matrix = XLSX.utils.sheet_to_json<unknown[]>(sheet, { header: 1, raw: true, defval: '' });
  const width = Math.min(MAX_COLS, matrix.reduce((max, row) => Math.max(max, row.length), 0));
  let over = matrix.length > MAX_ROWS || matrix.some((row) => row.length > MAX_COLS);
  const sliced = matrix.slice(0, MAX_ROWS).map((row) => {
    const cells: Cell[] = [];
    for (let i = 0; i < width; i += 1) cells.push(cell(row[i]));
    if (row.length > MAX_COLS) over = true;
    return cells;
  });
  rows.value = sliced;
  frozen.value = sliced.length > 1 ? 1 : 0;
  truncated.value = over;
}

let buffer: ArrayBuffer | null = null;

async function loadBuffer(): Promise<ArrayBuffer> {
  if (buffer) return buffer;
  const response = await fetch(props.src, { cache: 'no-store' });
  if (!response.ok) throw new Error('HTTP ' + response.status);
  buffer = await response.arrayBuffer();
  return buffer;
}

async function renderDocx() {
  if (!docxHost.value) return;
  const bufferValue = await loadBuffer();
  const { renderAsync } = await import('docx-preview');
  docxHost.value.innerHTML = '';
  await renderAsync(bufferValue, docxHost.value, docxHost.value, {
    className: 'docx',
    inWrapper: true,
    breakPages: true,
    ignoreLastRenderedPageBreak: false,
    useBase64URL: true,
  });
  pages.value = docxHost.value.querySelectorAll('section.docx').length;
}

let disposed = false;

async function load() {
  loading.value = true;
  error.value = '';
  buffer = null;
  pages.value = 0;
  rows.value = [];
  try {
    if (props.size && props.size > OFFICE_PREVIEW_LIMIT) {
      error.value = '文件超过 ' + Math.round(OFFICE_PREVIEW_LIMIT / 1024 / 1024) + ' MB，暂不解析，下载后用本地应用打开更稳妥。';
      return;
    }
    if (mode.value === 'none') {
      error.value = '这个 Office 子类型还没有可用的在线渲染器，下载后用本地应用打开。';
      return;
    }
    await nextTick();
    if (mode.value === 'docx') await renderDocx();
    else await renderSheet(0);
  } catch (err) {
    error.value = '解析失败：' + (err instanceof Error ? err.message : String(err)) + '。文件可能已损坏或加密。';
  } finally {
    if (!disposed) loading.value = false;
  }
}

onMounted(load);
onBeforeUnmount(() => {
  disposed = true;
  if (docxHost.value) docxHost.value.innerHTML = '';
});
</script>

<template>
  <div class="op">
    <div class="op-bar">
      <span class="op-badge">{{ ext.toUpperCase() }}</span>
      <span v-if="mode === 'docx'" class="op-meta">
        按页排版<template v-if="pages"> · {{ pages }} 页</template>
      </span>
      <span v-else class="op-meta">只读表格</span>
      <span class="op-grow" />
      <span v-if="truncated && mode === 'sheet'" class="op-note">仅显示前 {{ MAX_ROWS }} 行 / {{ MAX_COLS }} 列</span>
      <button class="op-link" @click="emit('download')">
        <n-icon size="13"><download-outline /></n-icon>
        下载原文件
      </button>
    </div>

    <div v-if="mode === 'sheet' && sheetNames.length > 1" class="op-tabs">
      <button
        v-for="(name, index) in sheetNames"
        :key="name"
        class="op-tab"
        :class="{ 'is-on': index === activeSheet }"
        @click="showSheet(index)"
      >{{ name }}</button>
    </div>

    <div class="op-stage">
      <div v-show="mode === 'docx' && !loading && !error" ref="docxHost" class="op-docx" />

      <div v-if="mode === 'sheet' && !loading && !error" class="op-sheet">
        <table>
          <thead>
            <tr v-if="frozen">
              <th v-for="(item, index) in rows[0]" :key="index">{{ item.text || '—' }}</th>
            </tr>
          </thead>
          <tbody>
            <tr v-for="(row, rowIndex) in rows.slice(frozen)" :key="rowIndex">
              <td v-for="(item, cellIndex) in row" :key="cellIndex" :class="{ 'is-num': item.num }">{{ item.text }}</td>
            </tr>
          </tbody>
        </table>
      </div>

      <div v-if="loading" class="op-state">
        <n-spin size="small" />
        <span>正在解析 {{ ext.toUpperCase() }}…</span>
      </div>

      <div v-else-if="error" class="op-state op-state--error">
        <p>{{ error }}</p>
        <div class="op-state-actions">
          <n-button size="small" @click="load">
            <template #icon><n-icon><refresh-outline /></n-icon></template>
            重试
          </n-button>
          <n-button size="small" type="primary" @click="emit('download')">
            <template #icon><n-icon><download-outline /></n-icon></template>
            下载原文件
          </n-button>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.op {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: #0b0d12;
}

.op-bar {
  display: flex;
  flex: 0 0 auto;
  gap: 9px;
  align-items: center;
  height: 42px;
  padding: 0 12px;
  background: #101217;
  border-bottom: 1px solid #1d212a;
}

.op-badge {
  padding: 2px 6px;
  font-family: var(--font-mono);
  font-size: 10px;
  color: #9fb4dd;
  background: rgba(76, 141, 255, 0.14);
  border-radius: 4px;
}

.op-meta {
  font-size: 11.5px;
  color: #6f7a8e;
}

.op-grow {
  flex: 1;
}

.op-note {
  font-size: 11px;
  color: #7d879b;
}

.op-link {
  display: inline-flex;
  gap: 5px;
  align-items: center;
  height: 24px;
  padding: 0 8px;
  font-size: 11.5px;
  color: #aab2c2;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.op-link:hover {
  color: #e6e8ee;
  background: rgba(255, 255, 255, 0.07);
}

.op-tabs {
  display: flex;
  flex: 0 0 auto;
  gap: 4px;
  padding: 6px 10px;
  overflow-x: auto;
  background: #0e1014;
  border-bottom: 1px solid #1d212a;
}

.op-tab {
  flex: 0 0 auto;
  height: 24px;
  padding: 0 9px;
  font-size: 11.5px;
  color: #8b93a7;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 5px;
}

.op-tab:hover {
  color: #dfe3ec;
  background: rgba(255, 255, 255, 0.06);
}

.op-tab.is-on {
  color: #e6e8ee;
  background: rgba(255, 255, 255, 0.09);
}

.op-stage {
  position: relative;
  flex: 1;
  overflow: auto;
  scrollbar-gutter: stable;
}

.op-stage::-webkit-scrollbar,
.op-tabs::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.op-stage::-webkit-scrollbar-thumb,
.op-tabs::-webkit-scrollbar-thumb {
  background: #2b303b;
  background-clip: padding-box;
  border: 2px solid transparent;
  border-radius: 8px;
}

.op-stage::-webkit-scrollbar-thumb:hover,
.op-tabs::-webkit-scrollbar-thumb:hover {
  background: #3a4150;
  background-clip: padding-box;
}

.op-docx {
  padding: 20px 0 26px;
}

.op-docx :deep(.docx-wrapper) {
  padding: 0 !important;
  background: transparent !important;
}

.op-docx :deep(.docx-wrapper > section.docx) {
  margin-bottom: 18px !important;
  background: #fff;
  box-shadow: 0 2px 16px rgba(0, 0, 0, 0.45);
}

.op-docx :deep(.docx-wrapper > section.docx:last-child) {
  margin-bottom: 0 !important;
}

.op-sheet {
  padding: 12px 14px 20px;
}

.op-sheet table {
  width: auto;
  font-size: 12px;
  border-spacing: 0;
  border-collapse: collapse;
}

.op-sheet th,
.op-sheet td {
  max-width: 260px;
  padding: 6px 10px;
  overflow: hidden;
  color: #cfd5e2;
  text-align: left;
  text-overflow: ellipsis;
  white-space: nowrap;
  border-right: 1px solid #1a1e26;
  border-bottom: 1px solid #1a1e26;
}

.op-sheet td.is-num {
  font-family: var(--font-mono);
  font-size: 11.5px;
  text-align: right;
}

.op-sheet th {
  position: sticky;
  top: 0;
  font-weight: 600;
  color: #9aa4b8;
  background: #12151b;
}

.op-sheet tbody tr:nth-child(even) td {
  background: rgba(255, 255, 255, 0.014);
}

.op-sheet tbody tr:hover td {
  background: rgba(76, 141, 255, 0.07);
}

.op-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  font-size: 12.5px;
  color: #8b93a7;
  background: #0b0d12;
}

.op-state--error {
  padding: 0 48px;
  text-align: center;
}

.op-state--error p {
  max-width: 460px;
  margin: 0;
  line-height: 1.7;
}

.op-state-actions {
  display: flex;
  gap: 8px;
  margin-top: 2px;
}
</style>
