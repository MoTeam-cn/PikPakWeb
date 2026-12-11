<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton, NFlex, NModal, NSpin, NText } from 'naive-ui';
import { api } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { encodeHashLink } from '@/utils/hashLink';
import { copyText } from '@/utils/download';
import { formatBytes, isFolder } from '@/utils/format';
import { useFeedback } from '@/composables/useFeedback';

/**
 * 导出秒传：把文件特征码、大小、文件名压成一条链接。
 * 上游列表不一定带 hash，缺的时候逐个走 file.detail 补齐。
 */
interface LinkRow {
  file: PikPakFile;
  link: string;
  error?: string;
}

const props = defineProps<{ show: boolean; files: PikPakFile[] }>();
const emit = defineEmits<{ (event: 'update:show', value: boolean): void }>();

const feedback = useFeedback();
const rows = ref<LinkRow[]>([]);
const loading = ref(false);
let generation = 0;

const targets = computed(() => props.files.filter((file) => !isFolder(file)));
const readyRows = computed(() => rows.value.filter((row) => !!row.link));

async function build() {
  const mine = ++generation;
  loading.value = true;
  rows.value = [];
  const list = targets.value;
  const built = await Promise.all(
    list.map(async (file): Promise<LinkRow> => {
      try {
        const hash = (file.hash || (await api.fileDetail(file.id)).hash || '').trim();
        if (!hash) return { file, link: '', error: '上游没有返回这个文件的特征码' };
        return { file, link: encodeHashLink({ hash, size: String(file.size || ''), name: file.name }) };
      } catch (err) {
        return { file, link: '', error: err instanceof Error ? err.message : '读取特征码失败' };
      }
    }),
  );
  if (mine !== generation) return;
  rows.value = built;
  loading.value = false;
}

watch(
  () => props.show,
  (visible) => {
    if (visible) void build();
  },
);

async function copy(text: string) {
  const ok = await copyText(text);
  if (ok) feedback.ok('秒传链接已复制');
  else feedback.fail(new Error('复制失败，请手动选中链接'));
}

function copyAll() {
  const text = readyRows.value.map((row) => row.link).join('\n');
  if (text) void copy(text);
}
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    title="导出秒传链接"
    class="export-card"
    style="width: min(560px, calc(100vw - 24px))"
    @update:show="emit('update:show', $event)"
  >
    <div class="export-body">
      <p class="export-hint">
        把整段链接发给对方，在「秒传导入」里一次粘贴即可；上游已有同特征码文件时直接完成，不消耗流量。
      </p>

      <div v-if="loading" class="export-loading">
        <n-spin size="small" />
        <span>正在读取特征码…</span>
      </div>

      <div v-else class="link-list">
        <div v-for="row in rows" :key="row.file.id" class="link-item">
          <div class="link-head">
            <span class="link-name" :title="row.file.name">{{ row.file.name }}</span>
            <span class="link-size mono">{{ formatBytes(row.file.size) }}</span>
          </div>
          <div v-if="row.link" class="link-box">
            <code class="link-text">{{ row.link }}</code>
            <n-button size="tiny" secondary class="link-copy" @click="copy(row.link)">复制</n-button>
          </div>
          <p v-else class="link-error">{{ row.error }}，无法生成秒传链接。</p>
        </div>
      </div>

      <n-text v-if="!loading && !rows.length" depth="3" class="export-empty">没有可导出的文件。</n-text>
    </div>

    <template #footer>
      <n-flex justify="end" :size="8">
        <n-button @click="emit('update:show', false)">关闭</n-button>
        <n-button
          v-if="readyRows.length > 1"
          type="primary"
          :disabled="loading"
          @click="copyAll"
        >
          复制 {{ readyRows.length }} 条链接
        </n-button>
        <n-button
          v-else
          type="primary"
          :disabled="loading || !readyRows.length"
          @click="readyRows[0] && copy(readyRows[0].link)"
        >
          复制链接
        </n-button>
      </n-flex>
    </template>
  </n-modal>
</template>

<style scoped lang="scss">
.export-body {
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.export-hint {
  margin: 0;
  color: var(--app-text-3);
  font-size: 12px;
  line-height: 1.65;
}

.export-loading {
  display: flex;
  align-items: center;
  gap: 8px;
  padding: 18px 0;
  color: var(--app-text-3);
  font-size: 12px;
}

.link-list {
  display: flex;
  flex-direction: column;
  gap: 10px;
  max-height: 320px;
  overflow-y: auto;
}

.link-item {
  display: flex;
  flex-direction: column;
  gap: 6px;
}

.link-head {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
}

.link-name {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 12.5px;
}

.link-size {
  flex: none;
  color: var(--app-text-3);
  font-size: 11px;
}

/* 链接本身就是内容，视觉上要像一段可复制的代码而不是输入框 */
.link-box {
  display: flex;
  align-items: flex-start;
  gap: 8px;
  padding: 8px 9px;
  border: 1px solid var(--app-border);
  border-radius: 6px;
  background: var(--app-surface-muted);
}

.link-text {
  flex: 1 1 auto;
  min-width: 0;
  color: var(--app-text-2);
  font-family: var(--font-mono);
  font-size: 11px;
  line-height: 1.55;
  word-break: break-all;
  user-select: all;
}

.link-copy {
  flex: none;
}

.link-error {
  margin: 0;
  color: var(--app-text-3);
  font-size: 11.5px;
}

.export-empty {
  font-size: 12px;
}
</style>
