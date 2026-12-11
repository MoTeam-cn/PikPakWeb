<script setup lang="ts">
import { computed, nextTick, onBeforeUnmount, onMounted, ref } from 'vue';
import { NButton, NIcon, NInputNumber, NSpin } from 'naive-ui';
import { ChevronBackOutline, ChevronForwardOutline, RefreshOutline } from '@vicons/ionicons5';

/**
 * PDF 预览：pdfjs-dist 画到 canvas（按 devicePixelRatio 出图，文字清晰不糊），
 * 支持页码跳转、适应宽度、缩放、旋转；库本身按需动态加载，不打进首屏包。
 */
const props = defineProps<{ src: string; fileName?: string }>();
const emit = defineEmits<{ (event: 'download'): void }>();

const scroller = ref<HTMLElement | null>(null);
const canvas = ref<HTMLCanvasElement | null>(null);

const loading = ref(true);
const rendering = ref(false);
const progress = ref(0);
const error = ref('');
const page = ref(1);
const total = ref(0);
const zoom = ref(1);
const fitWidth = ref(true);
const rotation = ref(0);

let pdf: import('pdfjs-dist').PDFDocumentProxy | null = null;
let loadingTask: import('pdfjs-dist').PDFDocumentLoadingTask | null = null;
let renderTask: { cancel: () => void; promise: Promise<void> } | null = null;
let resizeObserver: ResizeObserver | null = null;
let renderToken = 0;

const zoomText = computed(() => Math.round(zoom.value * 100) + '%');

function loadModule() {
  return import('pdfjs-dist');
}

async function renderPage() {
  const host = scroller.value;
  const output = canvas.value;
  if (!pdf || !host || !output) return;
  const token = ++renderToken;
  rendering.value = true;
  try {
    const current = await pdf.getPage(page.value);
    if (token !== renderToken) return;
    const base = current.getViewport({ scale: 1, rotation: rotation.value });
    const gutter = 48;
    const targetWidth = Math.max(240, host.clientWidth - gutter);
    const scale = fitWidth.value ? targetWidth / base.width : zoom.value;
    zoom.value = scale;
    const dpr = Math.min(2.5, Math.max(1, window.devicePixelRatio || 1));
    const viewport = current.getViewport({ scale: scale * dpr, rotation: rotation.value });
    const context = output.getContext('2d');
    if (!context) return;
    output.width = Math.floor(viewport.width);
    output.height = Math.floor(viewport.height);
    output.style.width = Math.floor(viewport.width / dpr) + 'px';
    output.style.height = Math.floor(viewport.height / dpr) + 'px';
    renderTask?.cancel();
    renderTask = current.render({ canvasContext: context, canvas: output, viewport });
    await renderTask.promise;
    renderTask = null;
  } catch (err) {
    if ((err as { name?: string })?.name === 'RenderingCancelledException') return;
    error.value = 'PDF 渲染失败：' + (err instanceof Error ? err.message : String(err));
  } finally {
    if (token === renderToken) rendering.value = false;
  }
}

async function load() {
  loading.value = true;
  error.value = '';
  progress.value = 0;
  try {
    const pdfjs = await loadModule();
    pdfjs.GlobalWorkerOptions.workerSrc = new URL(
      'pdfjs-dist/build/pdf.worker.min.mjs',
      import.meta.url,
    ).toString();
    loadingTask = pdfjs.getDocument({ url: props.src });
    pdf = await loadingTask.promise;
    total.value = pdf.numPages;
    page.value = 1;
    loading.value = false;
    await nextTick();
    await renderPage();
  } catch (err) {
    loading.value = false;
    error.value =
      'PDF 加载失败：' +
      (err instanceof Error ? err.message : String(err)) +
      '。若直链已过期，请重试或下载原文件。';
  }
}

function goPage(next: number) {
  const target = Math.min(total.value || 1, Math.max(1, next));
  if (target === page.value) return;
  page.value = target;
  void renderPage();
}

function zoomBy(delta: number) {
  fitWidth.value = false;
  zoom.value = Math.min(4.5, Math.max(0.25, zoom.value + delta));
  void renderPage();
}

function toggleFit() {
  fitWidth.value = !fitWidth.value;
  void renderPage();
}

function rotate() {
  rotation.value = (rotation.value + 90) % 360;
  void renderPage();
}

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
  if (event.key === 'ArrowLeft' || event.key === 'PageUp') {
    event.preventDefault();
    goPage(page.value - 1);
  } else if (event.key === 'ArrowRight' || event.key === 'PageDown') {
    event.preventDefault();
    goPage(page.value + 1);
  } else if (event.key === '+' || event.key === '=') {
    event.preventDefault();
    zoomBy(0.2);
  } else if (event.key === '-') {
    event.preventDefault();
    zoomBy(-0.2);
  }
}

onMounted(async () => {
  window.addEventListener('keydown', onKeydown);
  await load();
  if (scroller.value) {
    resizeObserver = new ResizeObserver(() => {
      if (fitWidth.value && !loading.value) void renderPage();
    });
    resizeObserver.observe(scroller.value);
  }
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  resizeObserver?.disconnect();
  renderTask?.cancel();
  void loadingTask?.destroy();
  pdf = null;
});
</script>

<template>
  <div class="pv">
    <div class="pv-toolbar">
      <div class="pv-group">
        <button class="pv-btn" :disabled="page <= 1" aria-label="上一页" @click="goPage(page - 1)">
          <n-icon size="16"><chevron-back-outline /></n-icon>
        </button>
        <span class="pv-page">
          <n-input-number
            v-model:value="page"
            :min="1"
            :max="total || 1"
            :show-button="false"
            size="tiny"
            class="pv-page-input"
            @update:value="(value) => goPage(Number(value || 1))"
          />
          <span class="pv-page-total">/ {{ total || '–' }}</span>
        </span>
        <button class="pv-btn" :disabled="page >= total" aria-label="下一页" @click="goPage(page + 1)">
          <n-icon size="16"><chevron-forward-outline /></n-icon>
        </button>
      </div>

      <div class="pv-group">
        <button class="pv-btn pv-btn--text" aria-label="缩小" @click="zoomBy(-0.2)">−</button>
        <span class="pv-zoom">{{ zoomText }}</span>
        <button class="pv-btn pv-btn--text" aria-label="放大" @click="zoomBy(0.2)">+</button>
        <button class="pv-btn pv-btn--text pv-btn--wide" :class="{ 'is-on': fitWidth }" @click="toggleFit">适应宽度</button>
        <button class="pv-btn" aria-label="旋转" @click="rotate">
          <n-icon size="15"><refresh-outline /></n-icon>
        </button>
      </div>
    </div>

    <div ref="scroller" class="pv-stage">
      <n-spin v-if="loading" size="small" class="pv-loading" />
      <div v-else-if="error" class="pv-error">
        <p>{{ error }}</p>
        <div class="pv-error-actions">
          <n-button size="small" @click="load">重新加载</n-button>
          <n-button size="small" type="primary" @click="emit('download')">下载原文件</n-button>
        </div>
      </div>
      <div v-show="!loading && !error" class="pv-canvas-wrap">
        <canvas ref="canvas" class="pv-canvas" />
        <div v-if="rendering" class="pv-rendering" />
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.pv {
  display: flex;
  flex-direction: column;
  width: 100%;
  height: 100%;
  background: #0b0d12;
}

.pv-toolbar {
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: space-between;
  height: 44px;
  padding: 0 10px;
  background: #101217;
  border-bottom: 1px solid #1d212a;
}

.pv-group {
  display: flex;
  gap: 2px;
  align-items: center;
}

.pv-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 28px;
  height: 26px;
  padding: 0 6px;
  font-size: 12px;
  color: #c6ccd9;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.pv-btn:hover:not(:disabled) {
  color: #fff;
  background: rgba(255, 255, 255, 0.08);
}

.pv-btn:disabled {
  color: #525a6a;
  cursor: not-allowed;
}

.pv-btn--text {
  font-family: var(--font-mono);
  font-size: 13px;
}

.pv-btn--wide {
  width: auto;
  padding: 0 8px;
  font-family: var(--font-sans);
  font-size: 11.5px;
}

.pv-btn.is-on {
  color: #fff;
  background: rgba(76, 141, 255, 0.22);
}

.pv-page {
  display: flex;
  gap: 4px;
  align-items: center;
  margin: 0 2px;
}

.pv-page-input {
  width: 44px;
}

:deep(.pv-page-input .n-input) {
  --n-color: #171a21;
  --n-color-focus: #171a21;
  --n-border: 1px solid #252a34;
  --n-border-hover: 1px solid #333a48;
  --n-border-focus: 1px solid #4c8dff;
  --n-text-color: #e6e8ee;
  --n-caret-color: #4c8dff;
  --n-padding: 0 6px;
}

:deep(.pv-page-input .n-input__input-el) {
  font-family: var(--font-mono);
  font-size: 12px;
  text-align: center;
}

.pv-page-total {
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: #7e879a;
}

.pv-zoom {
  min-width: 42px;
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: #9aa3b5;
  text-align: center;
}

.pv-stage {
  position: relative;
  flex: 1;
  overflow: auto;
  text-align: center;
  scrollbar-gutter: stable;
}

.pv-stage::-webkit-scrollbar {
  width: 10px;
  height: 10px;
}

.pv-stage::-webkit-scrollbar-thumb {
  background: #2b303b;
  background-clip: padding-box;
  border: 2px solid transparent;
  border-radius: 8px;
}

.pv-stage::-webkit-scrollbar-thumb:hover {
  background: #3a4150;
  background-clip: padding-box;
}

.pv-stage::-webkit-scrollbar-corner {
  background: transparent;
}

.pv-loading {
  position: absolute;
  top: 50%;
  left: 50%;
  transform: translate(-50%, -50%);
}

.pv-canvas-wrap {
  display: inline-block;
  padding: 24px;
  min-width: 100%;
  min-height: 100%;
  box-sizing: border-box;
}

.pv-canvas {
  display: block;
  margin: 0 auto;
  background: #fff;
  border-radius: 3px;
  box-shadow: 0 10px 32px rgba(0, 0, 0, 0.45);
}

.pv-rendering {
  position: absolute;
  inset: 0;
  background: rgba(11, 13, 18, 0.25);
  pointer-events: none;
}

.pv-error {
  display: flex;
  flex-direction: column;
  gap: 12px;
  align-items: center;
  justify-content: center;
  height: 100%;
  padding: 24px;
  font-size: 12.5px;
  line-height: 1.7;
  color: #8b93a7;
}

.pv-error-actions {
  display: flex;
  gap: 8px;
}
</style>
