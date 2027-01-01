<script setup lang="ts">
/**
 * 按清单找回：粘贴 MoDL 导出的未完成文件清单，遍历 PikPak 文件夹匹配同名文件，
 * 确认后把匹配到的文件交给「批量获取与发送」面板重新取链并发送到 NAS。
 *
 * 纯解析 / 匹配 / 扫描逻辑在 utils/recover.ts，本组件只负责交互与展示。
 */
import { computed, ref, watch } from 'vue';
import { NAlert, NButton, NCheckbox, NInput, NModal, NRadioButton, NRadioGroup, NSpin } from 'naive-ui';
import { api } from '@/api/client';
import FolderPickerDialog from '@/components/dialogs/FolderPickerDialog.vue';
import { formatBytes } from '@/utils/format';
import {
  parseRecoverList,
  scanRecoverMatches,
  type RecoverCandidate,
  type RecoverGroup,
  type RecoverScanProgress,
  type RecoverScanResult,
} from '@/utils/recover';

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
/** all=整个网盘；current=打开弹窗时所在文件夹；custom=用户在文件夹选择器里指定的文件夹 */
type Scope = 'all' | 'current' | 'custom';

const text = ref('');
const scope = ref<Scope>('all');
const pickedFolder = ref<{ id: string; name: string; path: string } | null>(null);
const showFolderPicker = ref(false);
const phase = ref<Phase>('input');
const error = ref('');
const progress = ref<RecoverScanProgress>({ foldersScanned: 0, filesScanned: 0, matchedEntries: 0 });
const result = ref<RecoverScanResult | null>(null);
const selectedIds = ref<string[]>([]);
const clipboardBusy = ref(false);

let runSeq = 0;
let cancelled = false;

const parsed = computed(() => parseRecoverList(text.value));
const atRoot = computed(() => !props.currentFolderId);
const canStart = computed(() => phase.value === 'input' && parsed.value.entries.length > 0);
const matchedGroups = computed<RecoverGroup[]>(() =>
  result.value ? result.value.groups.filter((group) => group.candidates.length > 0) : [],
);
const missingGroups = computed<RecoverGroup[]>(() =>
  result.value ? result.value.groups.filter((group) => group.candidates.length === 0) : [],
);
const candidateCount = computed(() => matchedGroups.value.reduce((sum, group) => sum + group.candidates.length, 0));
const selectedCandidates = computed<RecoverCandidate[]>(() => {
  const wanted = new Set(selectedIds.value);
  const seen = new Set<string>();
  const picked: RecoverCandidate[] = [];
  for (const group of matchedGroups.value) {
    for (const candidate of group.candidates) {
      if (!wanted.has(candidate.file.id) || seen.has(candidate.file.id)) continue;
      seen.add(candidate.file.id);
      picked.push(candidate);
    }
  }
  return picked;
});
const selectedCount = computed(() => selectedCandidates.value.length);
const progressPct = computed(() => {
  const total = parsed.value.entries.length;
  if (!total) return 0;
  return Math.min(100, Math.round((progress.value.matchedEntries / total) * 100));
});

function defaultSelection(groups: RecoverGroup[]): string[] {
  const ids: string[] = [];
  for (const group of groups) {
    if (group.candidates.length) ids.push(group.candidates[0].file.id);
  }
  return ids;
}

function setChecked(id: string, checked: boolean): void {
  const next = new Set(selectedIds.value);
  if (checked) next.add(id);
  else next.delete(id);
  selectedIds.value = Array.from(next);
}

function selectDefaultMatches(): void {
  selectedIds.value = defaultSelection(matchedGroups.value);
}

function selectAllMatches(): void {
  const ids = new Set<string>();
  for (const group of matchedGroups.value) {
    for (const candidate of group.candidates) ids.add(candidate.file.id);
  }
  selectedIds.value = Array.from(ids);
}

function resetState(): void {
  phase.value = 'input';
  result.value = null;
  error.value = '';
  selectedIds.value = [];
  progress.value = { foldersScanned: 0, filesScanned: 0, matchedEntries: 0 };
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

async function startScan(): Promise<void> {
  const entries = parsed.value.entries;
  if (!entries.length) return;
  const seq = ++runSeq;
  cancelled = false;
  error.value = '';
  result.value = null;
  selectedIds.value = [];
  phase.value = 'scanning';
  progress.value = { foldersScanned: 0, filesScanned: 0, matchedEntries: 0 };
  let roots: Array<{ id: string; path: string }>;
  if (scope.value === 'custom' && pickedFolder.value) {
    roots = [{ id: pickedFolder.value.id, path: pickedFolder.value.path }];
  } else if (scope.value === 'current' && !atRoot.value) {
    roots = [{ id: props.currentFolderId, path: props.currentFolderPath }];
  } else {
    roots = [{ id: '', path: '' }];
  }
  try {
    const res = await scanRecoverMatches({
      roots,
      entries,
      listFiles: (parentId, pageToken) =>
        api.listFiles({ parent_id: parentId, page_size: 200, page_token: pageToken || undefined }),
      onProgress: (next) => {
        if (seq === runSeq) progress.value = next;
      },
      isCancelled: () => seq !== runSeq || cancelled,
    });
    if (seq !== runSeq) return;
    result.value = res;
    selectedIds.value = defaultSelection(res.groups.filter((group) => group.candidates.length > 0));
    phase.value = 'result';
  } catch (err) {
    if (seq !== runSeq) return;
    error.value = err instanceof Error ? err.message : String(err);
    phase.value = 'input';
  }
}

/** 一键读取剪贴板里的 MoDL 失败文件清单，识别到文件名后直接开始扫描。 */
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
      error.value = '剪贴板里没有文本；请先在 MoDL 失败页点「导出失败文件」';
      return;
    }
    text.value = raw;
    if (!parsed.value.entries.length) {
      error.value = '剪贴板中的内容没有可识别的文件名，请确认复制的是 MoDL 导出的失败文件清单';
      return;
    }
    await startScan();
  } catch {
    error.value = '无法读取剪贴板（浏览器可能未授权），请直接点输入框后按 Ctrl+V 粘贴';
  } finally {
    clipboardBusy.value = false;
  }
}

/** 文件夹选择器返回：把选中的文件夹设为本次扫描的起点。 */
function onPickFolder(id: string, name: string, path: string): void {
  pickedFolder.value = { id, name, path };
  scope.value = 'custom';
  showFolderPicker.value = false;
}

function onModalShow(value: boolean): void {
  // 文件夹选择器打开时由它自己处理关闭，避免 Esc 连找回弹窗一起关掉。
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
      // 默认跟随当前目录：在子文件夹里只扫该文件夹，在网盘根目录则扫全盘。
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
    :style="{ width: 'min(820px, 96vw)' }"
    :mask-closable="phase !== 'scanning' && !showFolderPicker"
    :close-on-esc="phase !== 'scanning' && !showFolderPicker"
    @update:show="onModalShow"
  >
    <template #header>
      <div class="rc-head">
        <span class="rc-head-title">按清单找回</span>
        <span class="rc-head-sub">从剪贴板一键粘贴 MoDL 失败文件清单 → 自动匹配网盘文件 → 确认后重新获取链接并发送</span>
      </div>
    </template>

    <div class="rc-body">
      <!-- 1. 粘贴清单 -->
      <template v-if="phase === 'input'">
        <p class="rc-hint">
          在 MoDL 失败页点「导出失败文件」后，直接点下方「从剪贴板粘贴并查找」即可（也可点输入框按 Ctrl+V 手动粘贴）。
          支持 MoDL 导出的 JSON 行、每行一个文件路径或文件名；会按文件名匹配网盘中的文件，清单里的路径和大小用于同名多份时选出最可能的那一个。
        </p>
        <n-input
          v-model:value="text"
          type="textarea"
          :rows="8"
          class="rc-textarea"
          placeholder="粘贴 MoDL 导出的失败文件清单…（或点下方「从剪贴板粘贴并查找」）"
        />
        <div class="rc-input-meta">
          已识别 <b>{{ parsed.entries.length }}</b> 个文件名
          <span v-if="parsed.warnings.length">，<span class="rc-warn-text">{{ parsed.warnings.length }} 行无法解析</span></span>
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
          <span class="rc-scope-hint rc-scope-tip">遍历文件夹会调用 PikPak 列表接口，大网盘需要一点时间</span>
        </div>
        <n-alert v-if="error" type="error" :bordered="false" class="rc-alert">{{ error }}</n-alert>
      </template>

      <!-- 2. 扫描中 -->
      <template v-else-if="phase === 'scanning'">
        <div class="rc-scanning">
          <n-spin size="small" />
          <div class="rc-scan-main">
            <div class="rc-scan-title">正在遍历文件夹并匹配清单…</div>
            <div class="rc-scan-sub">
              已扫描 <b>{{ progress.foldersScanned }}</b> 个文件夹 · <b>{{ progress.filesScanned }}</b> 个文件 · 已匹配
              <b>{{ progress.matchedEntries }}</b> / {{ parsed.entries.length }} 个文件名
            </div>
            <div class="rc-progress"><i :style="{ width: progressPct + '%' }" /></div>
          </div>
        </div>
        <p class="rc-hint">遍历从扫描范围逐层列出全部子文件夹（3 个文件夹并发，每次 200 条），大网盘可能较慢，可随时取消。</p>
      </template>

      <!-- 3. 匹配结果 -->
      <template v-else-if="phase === 'result' && result">
        <n-alert v-if="result.cancelled" type="warning" :bordered="false" class="rc-alert">已取消扫描，以下为已找到的部分结果。</n-alert>
        <n-alert v-if="!matchedGroups.length" type="warning" :bordered="false" class="rc-alert">
          没有找到匹配的文件。请确认清单属于当前登录的 PikPak 账号；若只扫描了当前文件夹，可返回「整个网盘」重试。
        </n-alert>
        <template v-else>
          <div class="rc-summary">
            <span>
              匹配到 <b>{{ matchedGroups.length }}</b> / {{ parsed.entries.length }} 个文件名，共找到
              <b>{{ candidateCount }}</b> 个候选文件<template v-if="missingGroups.length && !result.cancelled">；<span class="rc-miss-num">{{ missingGroups.length }}</span> 个未找到</template><template v-else-if="result.cancelled">；扫描已取消，其余文件名未搜索</template>。
            </span>
            <span class="rc-summary-gap" />
            <n-button size="tiny" quaternary @click="selectDefaultMatches">仅选最佳匹配</n-button>
            <n-button size="tiny" quaternary @click="selectAllMatches">全选</n-button>
          </div>
          <div class="rc-list">
            <div v-for="group in matchedGroups" :key="group.entry.name + '|' + group.entry.pathHint" class="rc-group">
              <div class="rc-group-head">
                <span class="rc-group-name" :title="group.entry.pathHint">{{ group.entry.name }}</span>
                <span v-if="group.ambiguous" class="rc-tag">同名多份，默认选最佳匹配，可改选</span>
              </div>
              <n-checkbox
                v-for="(candidate, index) in group.candidates"
                :key="candidate.file.id"
                class="rc-cand"
                :class="{ 'is-picked': selectedIds.includes(candidate.file.id) }"
                :checked="selectedIds.includes(candidate.file.id)"
                @update:checked="(checked: boolean) => setChecked(candidate.file.id, checked)"
              >
                <span class="rc-cand-path" :title="candidate.path">{{ candidate.path }}</span>
                <span v-if="index === 0 && group.candidates.length > 1" class="rc-cand-badge">最佳</span>
                <span class="rc-cand-size">{{ formatBytes(Number(candidate.file.size || 0)) }}</span>
              </n-checkbox>
            </div>
          </div>
          <details v-if="missingGroups.length && !result.cancelled" class="rc-missing">
            <summary>未找到 {{ missingGroups.length }} 个文件名（展开查看）</summary>
            <div class="rc-missing-names">
              <span
                v-for="group in missingGroups"
                :key="group.entry.name + '|' + group.entry.pathHint"
                class="rc-missing-name"
                :title="group.entry.pathHint"
              >{{ group.entry.name }}</span>
            </div>
          </details>
          <p class="rc-next-hint">
            确认后会<strong>重新获取这些文件的最新下载链接</strong>并发送到 NAS：下一步打开「批量获取与发送」面板（已跳过筛选），在面板底部「发送到」选择 NAS 的下载器（aria2 / Motrix）即可。
          </p>
        </template>
      </template>

      <!-- 4. 确认是否重新获取 -->
      <template v-else-if="phase === 'confirm'">
        <div class="rc-confirm">
          <div class="rc-confirm-title">是否重新获取这 {{ selectedCount }} 个文件的下载链接并发送到 NAS？</div>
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
            开始查找匹配文件{{ parsed.entries.length ? '（' + parsed.entries.length + '）' : '' }}
          </n-button>
          <n-button size="small" type="primary" :loading="clipboardBusy" @click="pasteFromClipboard">
            从剪贴板粘贴并查找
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
.rc-textarea { font-family: var(--font-mono); font-size: 11.5px; }
.rc-textarea :deep(textarea) { font-family: var(--font-mono); font-size: 11.5px; line-height: 1.6; }
.rc-input-meta { font-size: 11.5px; color: var(--app-text-3); }
.rc-input-meta b { color: var(--app-text); }
.rc-warn-text { color: var(--app-warm); }
.rc-alert { font-size: 12px; }
.rc-scope { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; font-size: 12px; color: var(--app-text-2); }
.rc-scope-label { font-weight: 500; }
.rc-scope-root { color: var(--app-text); }
.rc-scope-picked { font-size: 11.5px; color: var(--app-text); overflow-wrap: anywhere; }
.rc-scope-hint { font-size: 11px; color: var(--app-text-3); }
.rc-scope-tip { flex: 1 1 100%; }
.rc-scanning { display: flex; align-items: flex-start; gap: 12px; padding: 14px 0 4px; }
.rc-scan-main { flex: 1; min-width: 0; }
.rc-scan-title { font-size: 13px; font-weight: 600; color: var(--app-text); }
.rc-scan-sub { margin-top: 4px; font-size: 11.5px; color: var(--app-text-2); }
.rc-scan-sub b { color: var(--app-text); font-variant-numeric: tabular-nums; }
.rc-progress { margin-top: 8px; height: 4px; border-radius: 99px; background: var(--app-border-soft); overflow: hidden; }
.rc-progress i { display: block; height: 100%; background: var(--app-brand); border-radius: 99px; transition: width 160ms ease; }
.rc-summary { display: flex; align-items: center; gap: 4px; flex-wrap: wrap; font-size: 12px; color: var(--app-text-2); }
.rc-summary b { color: var(--app-text); font-variant-numeric: tabular-nums; }
.rc-miss-num { color: var(--app-warm); }
.rc-summary-gap { flex: 1 1 auto; }
.rc-list { display: flex; flex-direction: column; gap: 8px; }
.rc-group { border: 1px solid var(--app-border); border-radius: 8px; background: var(--app-surface-muted); padding: 7px 10px 8px; }
.rc-group-head { display: flex; align-items: center; gap: 8px; flex-wrap: wrap; margin-bottom: 2px; }
.rc-group-name { font-size: 12px; font-weight: 600; color: var(--app-text); overflow-wrap: anywhere; }
.rc-tag { font-size: 10.5px; color: var(--app-warm); border: 1px solid var(--app-border); border-radius: 4px; padding: 0 5px; line-height: 17px; }
.rc-cand { display: flex; align-items: center; width: 100%; padding: 3px 0; }
.rc-cand :deep(.n-checkbox__label) { flex: 1; min-width: 0; display: flex; align-items: center; gap: 6px; }
.rc-cand-path { flex: 1; min-width: 0; font-size: 11.5px; color: var(--app-text-2); overflow: hidden; text-overflow: ellipsis; white-space: nowrap; }
.rc-cand.is-picked .rc-cand-path { color: var(--app-text); }
.rc-cand-badge { flex: none; font-size: 10px; color: var(--app-brand); border: 1px solid var(--app-brand); border-radius: 4px; padding: 0 4px; line-height: 16px; }
.rc-cand-size { flex: none; font-size: 11px; color: var(--app-text-3); font-variant-numeric: tabular-nums; white-space: nowrap; }
.rc-missing { font-size: 12px; color: var(--app-text-2); border: 1px dashed var(--app-border); border-radius: 8px; padding: 7px 10px; }
.rc-missing summary { cursor: pointer; color: var(--app-warm); }
.rc-missing-names { display: flex; flex-wrap: wrap; gap: 4px 8px; margin-top: 6px; }
.rc-missing-name { font-size: 11px; color: var(--app-text-2); overflow-wrap: anywhere; }
.rc-next-hint { margin: 0; font-size: 11.5px; line-height: 1.6; color: var(--app-text-3); }
.rc-next-hint strong { color: var(--app-text-2); font-weight: 600; }
.rc-confirm { display: flex; flex-direction: column; gap: 8px; padding: 4px 0 2px; }
.rc-confirm-title { font-size: 14px; font-weight: 600; color: var(--app-text); line-height: 1.5; }
.rc-confirm-text { margin: 0; font-size: 12px; line-height: 1.65; color: var(--app-text-2); }
.rc-confirm-list { margin: 0; padding-left: 18px; font-size: 11.5px; color: var(--app-text-3); line-height: 1.7; max-height: 150px; overflow-y: auto; overflow-wrap: anywhere; }
.rc-footer { display: flex; justify-content: flex-end; gap: 8px; flex-wrap: wrap; }
@media (max-width: 560px) { .rc-footer { width: 100%; } .rc-footer :deep(.n-button) { flex: 1 1 auto; } }
</style>
