<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { NIcon, NSpin } from 'naive-ui';
import { AddOutline, ContractOutline, ExpandOutline, RefreshOutline, RemoveOutline } from '@vicons/ionicons5';

/**
 * 图片查看器：滚轮以光标为锚点缩放、拖拽平移、双击放大、旋转 90°，
 * 透明图用棋盘格底衬，右下角常驻缩放比例。
 */
const props = defineProps<{ src: string; alt?: string }>();

const stage = ref<HTMLElement | null>(null);
const scale = ref(1);
const rotation = ref(0);
const offsetX = ref(0);
const offsetY = ref(0);
const loading = ref(true);
const failed = ref(false);
const dragging = ref(false);

const MIN_SCALE = 0.15;
const MAX_SCALE = 8;

let startX = 0;
let startY = 0;
let originX = 0;
let originY = 0;
let pointerId = -1;

const transform = computed(
  () =>
    'translate3d(' + offsetX.value + 'px, ' + offsetY.value + 'px, 0) scale(' + scale.value + ') rotate(' + rotation.value + 'deg)',
);
const percent = computed(() => Math.round(scale.value * 100) + '%');

function clampScale(value: number): number {
  return Math.min(MAX_SCALE, Math.max(MIN_SCALE, value));
}

function zoomAt(next: number, clientX?: number, clientY?: number) {
  const target = clampScale(next);
  const el = stage.value;
  if (el && clientX !== undefined && clientY !== undefined) {
    const rect = el.getBoundingClientRect();
    const cx = rect.left + rect.width / 2;
    const cy = rect.top + rect.height / 2;
    const ratio = target / scale.value;
    offsetX.value = (clientX - cx) * (1 - ratio) + offsetX.value * ratio;
    offsetY.value = (clientY - cy) * (1 - ratio) + offsetY.value * ratio;
  }
  scale.value = target;
}

function zoomBy(delta: number) {
  zoomAt(scale.value + delta);
}

function reset() {
  scale.value = 1;
  rotation.value = 0;
  offsetX.value = 0;
  offsetY.value = 0;
}

function rotate() {
  rotation.value = (rotation.value + 90) % 360;
}

/** 适应窗口：回到 100% 并居中，但保留当前旋转角度 */
function fit() {
  scale.value = 1;
  offsetX.value = 0;
  offsetY.value = 0;
}

function onWheel(event: WheelEvent) {
  event.preventDefault();
  const factor = Math.exp(-event.deltaY * 0.0016);
  zoomAt(scale.value * factor, event.clientX, event.clientY);
}

function onPointerDown(event: PointerEvent) {
  if (scale.value <= 1) return;
  dragging.value = true;
  pointerId = event.pointerId;
  startX = event.clientX;
  startY = event.clientY;
  originX = offsetX.value;
  originY = offsetY.value;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
}

function onPointerMove(event: PointerEvent) {
  if (!dragging.value || event.pointerId !== pointerId) return;
  offsetX.value = originX + (event.clientX - startX);
  offsetY.value = originY + (event.clientY - startY);
}

function onPointerUp(event: PointerEvent) {
  if (!dragging.value) return;
  dragging.value = false;
  try {
    (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
  } catch {
    /* 已释放 */
  }
}

function onDoubleClick(event: MouseEvent) {
  if (scale.value > 1.05) {
    reset();
    return;
  }
  zoomAt(2.5, event.clientX, event.clientY);
}

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
  if (event.key === '+' || event.key === '=') {
    event.preventDefault();
    zoomBy(0.25);
  } else if (event.key === '-') {
    event.preventDefault();
    zoomBy(-0.25);
  } else if (event.key === '0') {
    event.preventDefault();
    reset();
  } else if (event.key.toLowerCase() === 'r') {
    event.preventDefault();
    rotate();
  }
}

onMounted(() => window.addEventListener('keydown', onKeydown));
onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div ref="stage" class="iv" @wheel="onWheel" @pointerdown="onPointerDown" @pointermove="onPointerMove" @pointerup="onPointerUp" @pointercancel="onPointerUp" @dblclick="onDoubleClick">
    <n-spin v-if="loading" size="small" class="iv-loading" />

    <div v-if="failed" class="iv-fallback">
      <p>图片加载失败，可能是直链过期或代理未启用。</p>
    </div>

    <img
      v-show="!failed"
      :src="src"
      :alt="alt || ''"
      class="iv-image"
      :class="{ 'iv-image--dragging': dragging }"
      :style="{ transform }"
      draggable="false"
      @load="loading = false"
      @error="loading = false; failed = true"
    />

    <div class="iv-scale">{{ percent }}</div>

    <div class="iv-tools">
      <button class="iv-btn" aria-label="缩小" @click.stop="zoomBy(-0.25)">
        <n-icon size="16"><remove-outline /></n-icon>
      </button>
      <button class="iv-btn" aria-label="放大" @click.stop="zoomBy(0.25)">
        <n-icon size="16"><add-outline /></n-icon>
      </button>
      <span class="iv-divider" />
      <button class="iv-btn" aria-label="旋转" @click.stop="rotate">
        <n-icon size="16"><refresh-outline /></n-icon>
      </button>
      <button class="iv-btn" aria-label="适应窗口" @click.stop="fit">
        <n-icon size="16"><expand-outline /></n-icon>
      </button>
    </div>
  </div>
</template>

<style scoped lang="scss">
.iv {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background-color: #08090c;
  background-image: linear-gradient(45deg, rgba(255, 255, 255, 0.016) 25%, transparent 25%),
    linear-gradient(-45deg, rgba(255, 255, 255, 0.016) 25%, transparent 25%),
    linear-gradient(45deg, transparent 75%, rgba(255, 255, 255, 0.016) 75%),
    linear-gradient(-45deg, transparent 75%, rgba(255, 255, 255, 0.016) 75%);
  background-size: 16px 16px;
  background-position: 0 0, 0 8px, 8px -8px, -8px 0;
  user-select: none;
}

.iv-loading {
  position: absolute;
}

.iv-image {
  max-width: 100%;
  max-height: 100%;
  object-fit: contain;
  transition: transform 0.06s linear;
  will-change: transform;
}

.iv-image--dragging {
  transition: none;
  cursor: grabbing;
}

.iv-scale {
  position: absolute;
  top: 12px;
  right: 12px;
  padding: 3px 8px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: #aab2c2;
  pointer-events: none;
  background: rgba(10, 12, 17, 0.66);
  border-radius: 6px;
}

.iv-tools {
  position: absolute;
  bottom: 14px;
  left: 50%;
  display: flex;
  gap: 2px;
  align-items: center;
  padding: 4px;
  background: rgba(10, 12, 17, 0.78);
  border: 1px solid rgba(255, 255, 255, 0.08);
  border-radius: 9px;
  backdrop-filter: blur(8px);
  transform: translateX(-50%);
}

.iv-btn {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 26px;
  color: #d5dae5;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.iv-btn:hover {
  color: #fff;
  background: rgba(255, 255, 255, 0.1);
}

.iv-divider {
  width: 1px;
  height: 14px;
  margin: 0 4px;
  background: rgba(255, 255, 255, 0.12);
}

.iv-fallback {
  position: absolute;
  padding: 24px;
  font-size: 12.5px;
  color: #8b93a7;
  text-align: center;
}
</style>
