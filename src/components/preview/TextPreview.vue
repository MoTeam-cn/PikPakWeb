<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { NButton, NIcon, NSpin } from 'naive-ui';
import { CopyOutline, RefreshOutline } from '@vicons/ionicons5';
import { useFeedback } from '@/composables/useFeedback';
import { copyText } from '@/utils/download';
import { TEXT_PREVIEW_LIMIT } from '@/utils/preview';

/**
 * 纯文本 / 代码预览：只读取前 512 KB（Range 优先），行号用 CSS counter 计算，
 * 这样即使几千行也不会生成几千个行号节点。
 */
const props = defineProps<{ src: string; ext?: string; fileName?: string }>();

const MAX_LINES = 4000;
const feedback = useFeedback();

const loading = ref(true);
const error = ref('');
const text = ref('');
const truncated = ref(false);
const wrap = ref(false);
const copied = ref(false);

const extLabel = computed(() => (props.ext || 'txt').toUpperCase());
const lineList = computed(() => (text.value ? text.value.split('\n') : []));
const lineCount = computed(() => lineList.value.length);

async function load() {
  loading.value = true;
  error.value = '';
  try {
    let response: Response;
    try {
      response = await fetch(props.src, {
        headers: { range: 'bytes=0-' + (TEXT_PREVIEW_LIMIT - 1) },
        cache: 'no-store',
      });
    } catch {
      response = await fetch(props.src, { cache: 'no-store' });
    }
    if (!response.ok) throw new Error('HTTP ' + response.status);
    const raw = await response.text();
    if (raw.includes('\u0000')) {
      error.value = '该文件看起来是二进制内容，无法按文本预览。';
      loading.value = false;
      return;
    }
    const total = Number((response.headers.get('content-range') || '').split('/')[1] || 0);
    truncated.value = total > TEXT_PREVIEW_LIMIT;
    const rows = raw.replace(/\r\n/g, '\n').split('\n');
    text.value = rows.slice(0, MAX_LINES).join('\n');
    if (rows.length > MAX_LINES) truncated.value = true;
  } catch (err) {
    error.value = '文本加载失败：' + (err instanceof Error ? err.message : String(err)) + '。';
  } finally {
    loading.value = false;
  }
}

async function copyAll() {
  const ok = await copyText(text.value);
  if (!ok) {
    feedback.fail(new Error('复制失败，请手动选择文本'));
    return;
  }
  copied.value = true;
  feedback.ok('已复制全部可见文本');
  window.setTimeout(() => (copied.value = false), 1600);
}

onMounted(load);
</script>

<template>
  <div class="tp">
    <div class="tp-bar">
      <span class="tp-lang">{{ extLabel }}</span>
      <span class="tp-meta">{{ lineCount }} 行 · UTF-8</span>
      <span class="tp-grow" />
      <button class="tp-btn" :class="{ 'is-on': wrap }" @click="wrap = !wrap">自动换行</button>
      <button class="tp-btn" @click="copyAll">
        <n-icon size="14"><copy-outline /></n-icon>
        复制
      </button>
    </div>

    <div class="tp-stage">
      <n-spin v-if="loading" size="small" class="tp-state" />
      <div v-else-if="error" class="tp-state tp-state--error">
        <p>{{ error }}</p>
        <n-button size="small" @click="load">
          <template #icon><n-icon><refresh-outline /></n-icon></template>
          重试
        </n-button>
      </div>
      <div v-else class="tp-code" :class="{ 'tp-code--wrap': wrap }">
        <div v-for="(line, index) in lineList" :key="index" class="tp-line">
          <span class="tp-ln">{{ index + 1 }}</span>
          <span class="tp-lc">{{ line || ' ' }}</span>
        </div>
      </div>
      <p v-if="truncated && !loading && !error" class="tp-truncated">文件较大，这里只显示前 {{ TEXT_PREVIEW_LIMIT / 1024 }} KB，完整内容请下载。</p>
    </div>
  </div>
</template>

<style scoped lang="scss">
.tp {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: #0b0d12;
}

.tp-bar {
  display: flex;
  flex: 0 0 auto;
  gap: 10px;
  align-items: center;
  height: 42px;
  padding: 0 12px;
  background: #101217;
  border-bottom: 1px solid #1d212a;
}

.tp-lang {
  padding: 2px 6px;
  font-family: var(--font-mono);
  font-size: 10px;
  color: #9fb4dd;
  background: rgba(76, 141, 255, 0.14);
  border-radius: 4px;
}

.tp-meta {
  font-family: var(--font-mono);
  font-size: 11px;
  color: #6f7a8e;
}

.tp-grow {
  flex: 1;
}

.tp-btn {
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

.tp-btn:hover,
.tp-btn.is-on {
  color: #e6e8ee;
  background: rgba(255, 255, 255, 0.07);
}

.tp-stage {
  position: relative;
  flex: 1;
  overflow: auto;
  padding: 14px 0;
  scrollbar-gutter: stable;
}

.tp-stage::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.tp-stage::-webkit-scrollbar-thumb {
  background: #2b303b;
  background-clip: padding-box;
  border: 2px solid transparent;
  border-radius: 8px;
}

.tp-stage::-webkit-scrollbar-thumb:hover {
  background: #3a4150;
  background-clip: padding-box;
}

.tp-state {
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  height: 100%;
  color: #8b93a7;
}

.tp-state--error {
  font-size: 12.5px;
}

.tp-code {
  padding: 2px 0 8px;
  font-family: var(--font-mono);
  font-size: 12px;
  line-height: 1.7;
  color: #cfd5e2;
  tab-size: 2;
}

.tp-line {
  display: flex;
  min-width: max-content;
  padding-right: 18px;
}

.tp-ln {
  flex: 0 0 auto;
  width: 48px;
  padding-right: 14px;
  font-size: 11px;
  color: #48505f;
  text-align: right;
  user-select: none;
}

.tp-lc {
  white-space: pre;
}

.tp-code--wrap .tp-line {
  min-width: 0;
}

.tp-code--wrap .tp-lc {
  white-space: pre-wrap;
  word-break: break-word;
}

.tp-truncated {
  margin: 10px 18px 4px;
  padding: 8px 10px;
  font-size: 11.5px;
  color: #a6b0c2;
  background: rgba(76, 141, 255, 0.08);
  border: 1px solid rgba(76, 141, 255, 0.18);
  border-radius: 7px;
}
</style>
