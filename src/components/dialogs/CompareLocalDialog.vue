<script setup lang="ts">
/**
 * 对比本机文件：粘贴 MoDL「导出本机文件」生成的 # MODL-LOCAL-FILES-V1 清单，扫描网盘文件夹，
 * 按归一化文件名（去掉/补上尾部 LTX 均可）映射两边文件，列出「网盘有、本机没有」「本机有、网盘没有」
 * 以及 LTX 自动映射明细。缺失文件可直接重新取链并跳转批量发送。
 */
import { computed, ref, watch } from 'vue';
import { NAlert, NButton, NCheckbox, NInput, NModal, NRadioButton, NRadioGroup, NSpin } from 'naive-ui';
import { api } from '@/api/client';
import FolderPickerDialog from '@/components/dialogs/FolderPickerDialog.vue';
import { formatBytes } from '@/utils/format';
import {
  parseLocalFileList,
  scanLocalCompare,
  type LocalCompareCloudFile,
  type LocalCompareProgress,
  type LocalCompareResult,
} from '@/utils/local-compare';
import { recoverScanRoots, type RecoverCandidate } from '@/utils/recover';

const props = defineProps<{
  show: boolean;
  /** 当前所在文件夹 id（根为 ""）与自「我的文件」起的相对路径，供「当前文件夹」范围使用 */
  currentFolderId: string;
  currentFolderPath: string;
}>();
const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'send', candidates: RecoverCandidate[]): void;
}>();

type Phase = 'input' | 'scanning' | 'result' | 'confirm';
type Scope = 'all' | 'current' | 'custom';

const text = ref('');
const scope = ref<Scope>('all');
const pickedFolder = ref<{ id: string; name: string; path: string } | null>(null);
const showFolderPicker = ref(false);
const phase = ref<Phase>('input');
const error = ref('');
const progress = ref<LocalCompareProgress>({ foldersScanned: 0, filesScanned: 0 });
const result = ref<LocalCompareResult | null>(null);
const selectedIds = ref<string[]>([]);
const clipboardBusy = ref(false);

let runSeq = 0;
let cancelled = false;

const parsed = computed(() => parseLocalFileList(text.value));
const atRoot = computed(() => !props.currentFolderId);
const canStart = computed(() => phase.value === 'input' && parsed.value.entries.length > 0);
const cloudOnly = computed<LocalCompareCloudFile[]>(() => result.value?.cloudOnly ?? []);
const localOnly = computed(() => result.value?.localOnly ?? []);
const ltxMapped = computed(() => result.value?.ltxMapped ?? []);
const selectedCandidates = computed<RecoverCandidate[]>(() => {
  const wanted = new Set(selectedIds.value);
  return cloudOnly.value
    .filter((item) => wanted.has(item.file.id))
    .map((item) => ({ file: item.file, path: item.path }));
});
const selectedCount = computed(() => selectedCandidates.value.length);
const allSelected = computed(() => cloudOnly.value.length > 0 && selectedCount.value === cloudOnly.value.length);

function setChecked(id: string, checked: boolean): void {
  const next = new Set(selectedIds.value);
  if (checked) next.add(id);
  else next.delete(id);
  selectedIds.value = Array.from(next);
}

function selectAllMissing(): void {
  selectedIds.value = cloudOnly.value.map((item) => item.file.id);
}

function clearSelection(): void {
  selectedIds.value = [];
}

function resetState(): void {
  phase.value = 'input';
  result.value = null;
  error.value = '';
  selectedIds.value = [];
  progress.value = { foldersScanned: 0, filesScanned: 0 };
}

function close(): void {
  runSeq++;
  cancelled = true;
  emit('update:show', false);
}

function backToInput(): void {
  runSeq++;
  cancelled = true;
  resetState();
}

function cancelScan(): void {
  cancelled = true;
}

function scanRoots(): Array<{ id: string; path: string }> {
  // 与按清单找回一致：起点文件夹本身不进入 candidate.path，发送时不带 /xm 之类的前缀。
  return recoverScanRoots({
    scope: scope.value,
    currentFolderId: props.currentFolderId,
    pickedFolderId: pickedFolder.value?.id,
  });
}

async function startScan(): Promise<void> {
  const entries = parsed.value.entries;
  if (!entries.length) return;
  const seq = ++runSeq;
  cancelled = false;
  error.value = '';
  result.value = null;
  selectedIds.value = [];
  phase.value = 'scanning';
  progress.value = { foldersScanned: 0, filesScanned: 0 };
  try {
    const res = await scanLocalCompare({
      roots: scanRoots(),
      localEntries: entries,
      listFiles: (parentId, pageToken) =>
        api.listFiles({ parent_id: parentId, page_size: 200, page_token: pageToken || undefined }),
      onProgress: (next) => {
        if (seq === runSeq) progress.value = next;
      },
      isCancelled: () => seq !== runSeq || cancelled,
    });
    if (seq !== runSeq) return;
    result.value = res;
    selectedIds.value = res.cloudOnly.map((item) => item.file.id);
    phase.value = 'result';
  } catch (err) {
    if (seq !== runSeq) return;
    error.value = err instanceof Error ? err.message : String(err);
    phase.value = 'input';
  }
}

/** 从剪贴板读取 MoDL「导出本机文件」清单并直接开始对比。 */
async function pasteFromClipboard(): Promise<void> {
  if (phase.value !== 'input' || clipboardBusy.value) return;
  error.value = '';
  if (typeof navigator === 'undefined' || !navigator.clipboard || typeof navigator.clipboard.readText !== 'function') {
    error.value = '当前浏览器无法读取剪贴板，请直接点输入框后按 Ctrl+V 粘贴';
    return;
  }
  clipboardBusy.value = true;
  try {
    const raw = await navigator.clipboard.readText();
    if (!raw.trim()) {
      error.value = '剪贴板里没有文本；请先在 MoDL 失败页点「导出本机文件」';
      return;
    }
    text.value = raw;
    if (!parsed.value.entries.length) {
      error.value = '剪贴板中的内容没有可识别的文件名，请确认复制的是 MoDL 导出的本机文件清单';
      return;
    }
    await startScan();
  } catch {
    error.value = '无法读取剪贴板（浏览器可能未授权），请直接点输入框后按 Ctrl+V 粘贴';
  } finally {
    clipboardBusy.value = false;
  }
}

function onPickFolder(id: string, name: string, path: string): void {
  pickedFolder.value = { id, name, path };
  scope.value = 'custom';
  showFolderPicker.value = false;
}

function onModalShow(value: boolean): void {
  // 文件夹选择器打开时由它自己处理关闭，避免 Esc 连对比弹窗一起关掉。
  if (!value && showFolderPicker.value) return;
  emit('update:show', value);
}

function confirmSend(): void {
  const picks = selectedCandidates.value;
  if (!picks.length) return;
  emit('send', picks);
  emit('update:show', false);
}

watch(
  () => props.show,
  (open) => {
    if (open) {
      runSeq++;
      cancelled = false;
      scope.value = atRoot.value ? 'all' : 'current';
      pickedFolder.value = null;
      showFolderPicker.value = false;
      resetState();
    } else {
      runSeq++;
      cancelled = true;
      showFolderPicker.value = false;
    }
  },
);
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    :bordered="false"
    class="rc-modal"
    :style="{ width: 'min(860px, 96vw)' }"
    :mask-closable="phase !== 'scanning' && !showFolderPicker"
    :close-on-esc="phase !== 'scanning' && !showFolderPicker"
    @update:show="onModalShow"
  >
    <template #header>
      <div class="rc-head">
        <span class="rc-head-title">对比本机文件</span>
        <span class="rc-head-sub">粘贴 MoDL「导出本机文件」清单 → 扫描网盘 → 自动映射尾部 LTX → 找出网盘有但本机没有的文件</span>
      </div>
    </template>

    <div class="rc-body">
      <!-- 1. 粘贴本机文件清单 -->
      <template v-if="phase === 'input'">
        <p class="rc-hint">
          在 MoDL 失败页点「导出本机文件」后，直接点下方「从剪贴板粘贴并对比」即可（也可点输入框按 Ctrl+V 手动粘贴）。
          扫描会递归遍历所选网盘范围，把网盘文件和本机清单按文件名对应起来：<strong>尾部 LTX 缺失或多出（如网盘 a.mp4 LTX 对本机 a.mp4，或反过来）会自动映射</strong>，不会误报为缺失；其余对不上的文件会列出「网盘有、本机没有」和「本机有、网盘没有」。两侧都会忽略隐藏文件、Thumbs.db、desktop.ini 和 .aria2 控制文件。
        </p>
        <n-input
          v-model:value="text"
          type="textarea"
          :rows="8"
          class="rc-textarea"
          placeholder="粘贴 MoDL「导出本机文件」生成的清单（# MODL-LOCAL-FILES-V1）…（或点下方「从剪贴板粘贴并对比」）"
        />
        <div class="rc-input-meta">
          已识别 <b>{{ parsed.entries.length }}</b> 个本机文件名
          <span v-if="parsed.warnings.length">，<span class="rc-warn-text">{{ parsed.warnings.length }} 行无法解析</span></span>
          <span v-if="text.trim() && !parsed.hasHeader">，<span class="rc-warn-text">未检测到 # MODL-LOCAL-FILES-V1 头，将按普通文件清单解析</span></span>
        </div>
        <n-alert v-if="parsed.warnings.length" type="warning" :bordered="false" class="rc-alert">
          {{ parsed.warnings[0] }}
        </n-alert>
        <div class="rc-scope">
          <span class="rc-scope-label">扫描范围</span>
          <n-radio-group v-model:value="scope" size="small">
            <n-radio-button value="all">整个网盘</n-radio-button>
            <n-radio-button v-if="!atRoot" value="current">当前文件夹</n-radio-button>
            <n-radio-button v-if="pickedFolder" value="custom">指定文件夹</n-radio-button>
          </n-radio-group>
          <n-button size="tiny" secondary @click="showFolderPicker = true">
            {{ pickedFolder ? '更改文件夹…' : '选择文件夹…' }}
          </n-button>
          <span v-if="scope === 'custom' && pickedFolder" class="rc-scope-picked">
            已选：{{ pickedFolder.path || '我的文件' }}
          </span>
          <span v-else-if="scope === 'current' && !atRoot" class="rc-scope-picked">
            已选：{{ props.currentFolderPath || '我的文件' }}
          </span>
          <span v-else-if="atRoot" class="rc-scope-hint">根目录默认扫描整个网盘；也可点「选择文件夹…」只扫指定文件夹</span>
          <span v-else class="rc-scope-hint">进入子文件夹默认只扫当前文件夹；可切换整个网盘或另选文件夹</span>
          <span class="rc-scope-hint rc-scope-tip">扫描范围应与 MoDL 导出本机文件时选的目录对应（例如本机扫「美味」，网盘就选「美味」文件夹）；大网盘需要一点时间</span>
        </div>
        <n-alert v-if="error" type="error" :bordered="false" class="rc-alert">{{ error }}</n-alert>
      </template>

      <!-- 2. 扫描中 -->
      <template v-else-if="phase === 'scanning'">
        <div class="rc-scanning">
          <n-spin size="small" />
          <div class="rc-scan-main">
            <div class="rc-scan-title">正在遍历网盘并与本机清单对比…</div>
            <div class="rc-scan-sub">
              已扫描 <b>{{ progress.foldersScanned }}</b> 个文件夹 · <b>{{ progress.filesScanned }}</b> 个文件 · 本机清单 <b>{{ parsed.entries.length }}</b> 个文件名
            </div>
          </div>
        </div>
        <p class="rc-hint">遍历从扫描范围逐层列出全部子文件夹（3 个文件夹并发，每次 200 条），大网盘可能较慢，可随时取消。尾部 LTX 缺失或多出会按同一文件自动映射。</p>
      </template>

      <!-- 3. 对比结果 -->
      <template v-else-if="phase === 'result' && result">
        <n-alert v-if="result.cancelled" type="warning" :bordered="false" class="rc-alert">已取消扫描，以下为已扫描部分的结果；未扫描到的文件未计入。</n-alert>
        <div class="rc-summary">
          <span>
            本机 <b>{{ result.localCount }}</b> 个文件 · 网盘 <b>{{ result.cloudCount }}</b> 个文件 · 匹配 <b>{{ result.matched.length }}</b>
            <template v-if="ltxMapped.length">（其中 <b>{{ ltxMapped.length }}</b> 对为 LTX 自动映射）</template> ·
            <span class="rc-miss-num">网盘有、本机没有 <b>{{ cloudOnly.length }}</b></span> ·
            本机有、网盘没有 <b>{{ localOnly.length }}</b>
          </span>
          <span class="rc-summary-gap" />
          <template v-if="cloudOnly.length">
            <n-button size="tiny" quaternary @click="selectAllMissing">全选缺失</n-button>
            <n-button size="tiny" quaternary :disabled="!selectedCount" @click="clearSelection">清空选择</n-button>
          </template>
        </div>

        <template v-if="cloudOnly.length">
          <p class="rc-section-title">网盘有、本机没有（{{ cloudOnly.length }} 个）—— 勾选后可直接重新获取链接并发送到 NAS</p>
          <div class="rc-list">
            <div v-for="item in cloudOnly" :key="item.file.id" class="rc-group">
              <n-checkbox
                class="rc-cand"
                :class="{ 'is-picked': selectedIds.includes(item.file.id) }"
                :checked="selectedIds.includes(item.file.id)"
                @update:checked="(checked: boolean) => setChecked(item.file.id, checked)"
              >
                <span class="rc-cand-path" :title="item.path">{{ item.path }}</span>
                <span class="rc-cand-size">{{ formatBytes(Number(item.file.size || 0)) }}</span>
              </n-checkbox>
            </div>
          </div>
        </template>
        <n-alert v-else type="success" :bordered="false" class="rc-alert">
          没有发现「网盘有、本机没有」的文件：按尾部 LTX 归一化后，所选网盘范围内的文件在本机清单里都能对应上。
        </n-alert>

        <details v-if="ltxMapped.length" class="rc-missing">
          <summary>LTX 自动映射 {{ ltxMapped.length }} 对（网盘名与本机名仅差尾部 LTX，已视为同一文件，不报缺失）</summary>
          <div class="rc-missing-names rc-pair-list">
            <div v-for="pair in ltxMapped" :key="pair.cloud.file.id + '|' + pair.local.pathHint" class="rc-pair">
              <span class="rc-pair-cloud" :title="pair.cloud.path">网盘：{{ pair.cloud.path }}</span>
              <span class="rc-pair-arrow">↔</span>
              <span class="rc-pair-local" :title="pair.local.pathHint">本机：{{ pair.local.pathHint }}</span>
            </div>
          </div>
        </details>

        <details v-if="localOnly.length" class="rc-missing">
          <summary>本机有、网盘没有 {{ localOnly.length }} 个（展开查看；可能是多出的本地文件，或不在本次扫描范围内）</summary>
          <div class="rc-missing-names">
            <span
              v-for="entry in localOnly"
              :key="entry.pathHint + '|' + entry.size"
              class="rc-missing-name"
              :title="entry.pathHint"
            >{{ entry.name }}</span>
          </div>
        </details>

        <p class="rc-next-hint">
          确认后会<strong>重新获取所选缺失文件的最新下载链接</strong>并发送到 NAS：下一步打开「批量获取与发送」面板（已跳过筛选），在面板底部「发送到」选择 NAS 的下载器（aria2 / Motrix）即可。LTX 已清洗的文件会以正常视频后缀保存。
        </p>
      </template>

      <!-- 4. 确认是否重新获取 -->
      <template v-else-if="phase === 'confirm'">
        <div class="rc-confirm">
          <div class="rc-confirm-title">是否重新获取这 {{ selectedCount }} 个缺失文件的下载链接并发送到 NAS？</div>
          <p class="rc-confirm-text">
            将重新调用 PikPak file.detail 获取每个文件此刻的最新直链（旧的 403 链接不会复用），并打开「批量获取与发送」面板。
            请在面板底部「发送到」选择 NAS 的下载器（aria2 或 Motrix）完成发送。
          </p>
          <ul class="rc-confirm-list">
            <li v-for="candidate in selectedCandidates.slice(0, 8)" :key="candidate.file.id">{{ candidate.path }}</li>
            <li v-if="selectedCandidates.length > 8">… 以及其余 {{ selectedCandidates.length - 8 }} 个文件</li>
          </ul>
        </div>
      </template>
    </div>

    <template #footer>
      <div class="rc-footer">
        <template v-if="phase === 'input'">
          <n-button size="small" @click="close">取消</n-button>
          <n-button size="small" :disabled="!canStart" @click="startScan">
            开始对比{{ parsed.entries.length ? '（' + parsed.entries.length + ' 个本机文件）' : '' }}
          </n-button>
          <n-button size="small" type="primary" :loading="clipboardBusy" @click="pasteFromClipboard">
            从剪贴板粘贴并对比
          </n-button>
        </template>
        <template v-else-if="phase === 'scanning'">
          <n-button size="small" @click="cancelScan">取消扫描</n-button>
        </template>
        <template v-else-if="phase === 'result'">
          <n-button size="small" @click="backToInput">重新粘贴</n-button>
          <n-button size="small" type="primary" :disabled="!selectedCount" @click="phase = 'confirm'">
            重新获取链接并发送（{{ selectedCount }}）
          </n-button>
        </template>
        <template v-else-if="phase === 'confirm'">
          <n-button size="small" @click="phase = 'result'">返回修改</n-button>
          <n-button size="small" type="primary" :disabled="!selectedCount" @click="confirmSend">
            确认，重新获取并发送
          </n-button>
        </template>
      </div>
    </template>
  </n-modal>
  <folder-picker-dialog
    :show="showFolderPicker"
    title="选择扫描文件夹"
    @update:show="showFolderPicker = $event"
    @pick="onPickFolder"
  />
</template>

<style scoped lang="scss">
.rc-head { display: flex; align-items: baseline; gap: 10px; flex-wrap: wrap; }
.rc-head-title { font-size: 14px; font-weight: 600; color: var(--app-text); }
.rc-head-sub { font-size: 11.5px; color: var(--app-text-3); }
.rc-body { display: flex; flex-direction: column; gap: 10px; max-height: min(70vh, 640px); overflow-y: auto; padding-right: 2px; }
.rc-hint { margin: 0; font-size: 12px; line-height: 1.6; color: var(--app-text-2); }
.rc-hint strong { color: var(--app-text); font-weight: 600; }
.rc-textarea { font-family: var(--font-mono); font-size: 11.5px; }
.rc-textarea :deep(textarea) { font-family: var(--font-mono); font-size: 11.5px; line-height: 1.6; }
.rc-input-meta { font-size: 11.5px; color: var(--app-text-3); }
.rc-input-meta b { color: var(--app-text); }
.rc-warn-text { color: var(--app-warm); }
.rc-alert { font-size: 12px; }
.rc-scope { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--app-text-2); }
.rc-scope-label { font-weight: 500; }
.rc-scope-picked { font-size: 11.5px; color: var(--app-text); overflow-wrap: anywhere; }
.rc-scope-hint { font-size: 11px; color: var(--app-text-3); }
.rc-scope-tip { flex: 1 1 100%; }
.rc-scanning { display: flex; align-items: flex-start; gap: 12px; padding: 14px 0 4px; }
.rc-scan-main { flex: 1; min-width: 0; }
.rc-scan-title { font-size: 13px; font-weight: 600; color: var(--app-text); }
.rc-scan-sub { margin-top: 4px; font-size: 11.5px; color: var(--app-text-2); }
.rc-scan-sub b { color: var(--app-text); font-variant-numeric: tabular-nums; }
.rc-summary { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 12px; color: var(--app-text-2); line-height: 1.7; }
.rc-summary b { color: var(--app-text); font-variant-numeric: tabular-nums; }
.rc-miss-num { color: var(--app-warm); }
.rc-miss-num b { color: var(--app-warm); }
.rc-summary-gap { flex: 1 1 auto; }
.rc-section-title { margin: 0; font-size: 12px; font-weight: 600; color: var(--app-text); }
.rc-list { display: flex; flex-direction: column; gap: 6px; }
.rc-group { border: 1px solid var(--app-border); border-radius: 8px; background: var(--app-surface-muted); padding: 5px 10px; }
.rc-cand { display: flex; align-items: center; width: 100%; padding: 2px 0; }
.rc-cand :deep(.n-checkbox__label) { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; }
.rc-cand-path { flex: 1; min-width: 0; font-size: 11.5px; color: var(--app-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rc-cand.is-picked .rc-cand-path { color: var(--app-text); }
.rc-cand-size { flex: none; font-size: 11px; color: var(--app-text-3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.rc-missing { font-size: 12px; color: var(--app-text-2); border: 1px dashed var(--app-border); border-radius: 8px; padding: 7px 10px; }
.rc-missing summary { cursor: pointer; color: var(--app-warm); }
.rc-missing-names { display: flex; flex-wrap: wrap; gap: 4px 8px; margin-top: 6px; }
.rc-missing-name { font-size: 11px; color: var(--app-text-2); overflow-wrap: anywhere; }
.rc-pair-list { flex-direction: column; gap: 6px; }
.rc-pair { display: flex; align-items: baseline; flex-wrap: wrap; gap: 4px 6px; font-size: 11px; line-height: 1.5; overflow-wrap: anywhere; }
.rc-pair-cloud { color: var(--app-text); }
.rc-pair-arrow { color: var(--app-text-3); }
.rc-pair-local { color: var(--app-text-2); }
.rc-next-hint { margin: 0; font-size: 11.5px; line-height: 1.6; color: var(--app-text-3); }
.rc-next-hint strong { color: var(--app-text-2); font-weight: 600; }
.rc-confirm { display: flex; flex-direction: column; gap: 8px; padding: 4px 0 2px; }
.rc-confirm-title { font-size: 14px; font-weight: 600; color: var(--app-text); line-height: 1.5; }
.rc-confirm-text { margin: 0; font-size: 12px; line-height: 1.65; color: var(--app-text-2); }
.rc-confirm-list { margin: 0; padding-left: 18px; font-size: 11.5px; color: var(--app-text-3); line-height: 1.7; max-height: 150px; overflow-y: auto; overflow-wrap: anywhere; }
.rc-footer { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
@media (max-width: 560px) { .rc-footer { width: 100%; } .rc-footer :deep(.n-button) { flex: 1 1 auto; } }
</style>
