<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref, watch } from 'vue';
import { NButton, NDropdown, NIcon, NSlider, NSpin, type DropdownOption } from 'naive-ui';
import {
  ContractOutline,
  ExpandOutline,
  PauseOutline,
  PlayOutline,
  RefreshOutline,
  VolumeHighOutline,
  VolumeMuteOutline,
} from '@vicons/ionicons5';

/**
 * 视频播放器：原生 <video> + 自绘控制条（播放/进度/音量/倍速/画中画/全屏），
 * m3u8 时按需动态加载 hls.js。样式跟随预览舞台的深色系，不引入第二套视觉。
 */
const props = defineProps<{ src: string; poster?: string; fileName?: string; ext?: string }>();
const emit = defineEmits<{ (event: 'download'): void }>();

const root = ref<HTMLElement | null>(null);
const video = ref<HTMLVideoElement | null>(null);

const ready = ref(false);
const playing = ref(false);
const error = ref('');
const current = ref(0);
const duration = ref(0);
const buffered = ref(0);
const volume = ref(0.8);
const muted = ref(false);
const rate = ref(1);
const dragging = ref(false);
const hideBar = ref(false);
const isFullscreen = ref(false);

let hls: { destroy: () => void } | null = null;
let idleTimer: number | null = null;

const RATES: DropdownOption[] = [0.5, 0.75, 1, 1.25, 1.5, 2].map((value) => ({
  label: value + '×',
  key: String(value),
}));

const timeText = computed(() => formatTime(current.value) + ' / ' + formatTime(duration.value));
const progress = computed(() => (duration.value ? Math.min(100, (current.value / duration.value) * 100) : 0));
const bufferedPct = computed(() => (duration.value ? Math.min(100, (buffered.value / duration.value) * 100) : 0));
const volumeIcon = computed(() => (muted.value || volume.value === 0 ? VolumeMuteOutline : VolumeHighOutline));
const unsupportedHint = computed(() => {
  const ext = (props.ext || '').toLowerCase();
  if (['mkv', 'avi', 'wmv', 'flv', 'rmvb', 'rm', 'ts', 'm2ts'].includes(ext)) {
    return '浏览器通常不支持 .' + ext.toUpperCase() + ' 的内封装/编码，建议下载后用本地播放器打开。';
  }
  return '直链加载失败：可能是链接已过期，或需要开启「播放走代理」后重试。';
});

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  const h = Math.floor(total / 3600);
  const m = Math.floor((total % 3600) / 60);
  const s = total % 60;
  const mm = h ? String(m).padStart(2, '0') : String(m);
  return (h ? h + ':' : '') + mm + ':' + String(s).padStart(2, '0');
}

function toggle() {
  const el = video.value;
  if (!el || error.value) return;
  if (el.paused) void el.play().catch((err) => { error.value = String(err?.message || err); });
  else el.pause();
}

function seekToRatio(ratio: number) {
  const el = video.value;
  if (!el || !duration.value) return;
  el.currentTime = Math.min(duration.value, Math.max(0, ratio * duration.value));
  current.value = el.currentTime;
}

function pointerRatio(event: PointerEvent): number {
  const track = event.currentTarget as HTMLElement;
  const rect = track.getBoundingClientRect();
  return rect.width ? (event.clientX - rect.left) / rect.width : 0;
}

function startSeek(event: PointerEvent) {
  dragging.value = true;
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  seekToRatio(pointerRatio(event));
  showBar(true);
}

function moveSeek(event: PointerEvent) {
  if (!dragging.value) return;
  seekToRatio(pointerRatio(event));
}

function endSeek(event: PointerEvent) {
  if (!dragging.value) return;
  dragging.value = false;
  try {
    (event.currentTarget as HTMLElement).releasePointerCapture(event.pointerId);
  } catch {
    /* 指针已释放 */
  }
  showBar(true);
}

function setVolume(value: number) {
  const el = video.value;
  if (!el) return;
  el.volume = Math.min(1, Math.max(0, value));
  volume.value = el.volume;
  if (el.volume > 0 && el.muted) el.muted = false;
}

function toggleMute() {
  const el = video.value;
  if (!el) return;
  el.muted = !el.muted;
  muted.value = el.muted;
}

function setRate(value: string) {
  const el = video.value;
  if (!el) return;
  el.playbackRate = Number(value);
  rate.value = Number(value);
}

async function toggleFullscreen() {
  const el = root.value;
  if (!el) return;
  try {
    if (document.fullscreenElement) await document.exitFullscreen();
    else await el.requestFullscreen();
  } catch {
    /* 某些浏览器/iframe 里不允许 */
  }
}

function onFullscreenChange() {
  isFullscreen.value = Boolean(document.fullscreenElement);
}

async function togglePip() {
  const el = video.value;
  if (!el) return;
  try {
    if (document.pictureInPictureElement) await document.exitPictureInPicture();
    else await el.requestPictureInPicture();
  } catch {
    /* 不支持画中画 */
  }
}

function showBar(sticky = false) {
  hideBar.value = false;
  if (idleTimer !== null) window.clearTimeout(idleTimer);
  if (sticky) return;
  idleTimer = window.setTimeout(() => {
    if (playing.value) hideBar.value = true;
  }, 2600);
}

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
  const el = video.value;
  if (!el) return;
  if (event.code === 'Space' || event.key.toLowerCase() === 'k') {
    event.preventDefault();
    toggle();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    el.currentTime = Math.max(0, el.currentTime - 5);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    el.currentTime = Math.min(duration.value, el.currentTime + 5);
  } else if (event.key === 'ArrowUp') {
    event.preventDefault();
    setVolume(el.volume + 0.05);
  } else if (event.key === 'ArrowDown') {
    event.preventDefault();
    setVolume(el.volume - 0.05);
  } else if (event.key.toLowerCase() === 'm') {
    toggleMute();
  } else if (event.key.toLowerCase() === 'f') {
    void toggleFullscreen();
  }
}

function onVideoError() {
  error.value = unsupportedHint.value;
}

function onProgress() {
  const el = video.value;
  if (!el || !el.buffered.length) return;
  buffered.value = el.buffered.end(el.buffered.length - 1);
}

async function setupHls() {
  if (!/\.m3u8(\?|$)/i.test(props.src)) return;
  try {
    const mod = await import('hls.js');
    const Hls = mod.default;
    if (!Hls.isSupported() || !video.value) return;
    const instance = new Hls({ enableWorker: true, lowLatencyMode: false });
    instance.loadSource(props.src);
    instance.attachMedia(video.value);
    hls = instance;
  } catch {
    /* 交给原生 HLS（Safari）或错误态 */
  }
}

watch(
  () => props.src,
  () => {
    error.value = '';
    ready.value = false;
    current.value = 0;
    duration.value = 0;
    buffered.value = 0;
  },
);

onMounted(() => {
  const el = video.value;
  if (el) {
    el.volume = volume.value;
    void el.play().catch(() => {
      /* 自动播放被拦截，展示大播放按钮 */
    });
  }
  void setupHls();
  window.addEventListener('keydown', onKeydown);
  document.addEventListener('fullscreenchange', onFullscreenChange);
});

onBeforeUnmount(() => {
  window.removeEventListener('keydown', onKeydown);
  document.removeEventListener('fullscreenchange', onFullscreenChange);
  if (idleTimer !== null) window.clearTimeout(idleTimer);
  hls?.destroy();
  hls = null;
});
</script>

<template>
  <div
    ref="root"
    class="vp"
    :class="{ 'vp--idle': hideBar }"
    @pointermove="showBar()"
    @pointerleave="showBar(true)"
    @dblclick="toggleFullscreen"
  >
    <video
      ref="video"
      :src="src"
      :poster="poster || undefined"
      playsinline
      preload="metadata"
      @click="toggle"
      @loadedmetadata="(duration = video?.duration || 0), (ready = true)"
      @canplay="ready = true"
      @timeupdate="(current = video?.currentTime || 0), (duration = video?.duration || 0)"
      @progress="onProgress"
      @play="(playing = true), showBar()"
      @pause="(playing = false), showBar(true)"
      @volumechange="(volume = video?.volume ?? 0), (muted = video?.muted ?? false)"
      @ratechange="rate = video?.playbackRate || 1"
      @waiting="ready = true"
      @error="onVideoError"
      @ended="(playing = false), showBar(true)"
    />

    <div v-if="!ready && !error" class="vp-state">
      <n-spin size="small" />
    </div>

    <div v-if="error" class="vp-state vp-state--error">
      <p class="vp-error-title">无法播放</p>
      <p class="vp-error-text">{{ error }}</p>
      <div class="vp-error-actions">
        <n-button size="small" @click="error = ''; video?.load()">
          <template #icon><n-icon><refresh-outline /></n-icon></template>
          重试
        </n-button>
        <n-button size="small" type="primary" @click="emit('download')">下载原文件</n-button>
      </div>
    </div>

    <button v-if="!playing && ready && !error" class="vp-center" aria-label="播放" @click="toggle">
      <n-icon size="26"><play-outline /></n-icon>
    </button>

    <div class="vp-bar" :class="{ 'vp-bar--hidden': hideBar }">
      <div
        class="vp-track"
        @pointerdown="startSeek"
        @pointermove="moveSeek"
        @pointerup="endSeek"
        @pointercancel="endSeek"
      >
        <div class="vp-track-rail">
          <div class="vp-track-buffered" :style="{ width: bufferedPct + '%' }" />
          <div class="vp-track-played" :style="{ width: progress + '%' }" />
        </div>
        <span class="vp-knob" :style="{ left: progress + '%' }" />
      </div>

      <div class="vp-actions">
        <button class="vp-icon" :aria-label="playing ? '暂停' : '播放'" @click="toggle">
          <n-icon size="20"><component :is="playing ? PauseOutline : PlayOutline" /></n-icon>
        </button>
        <span class="vp-time">{{ timeText }}</span>
        <span class="vp-grow" />

        <div class="vp-volume">
          <button class="vp-icon" :aria-label="muted ? '取消静音' : '静音'" @click="toggleMute">
            <n-icon size="18"><component :is="volumeIcon" /></n-icon>
          </button>
          <div class="vp-volume-slider">
            <n-slider
              :value="muted ? 0 : volume"
              :min="0"
              :max="1"
              :step="0.01"
              :tooltip="false"
              size="small"
              @update:value="setVolume"
            />
          </div>
        </div>

        <n-dropdown :options="RATES" trigger="click" @select="setRate">
          <button class="vp-rate">{{ rate.toFixed(2).replace(/0+$/, '').replace(/\.$/, '') }}×</button>
        </n-dropdown>

        <button class="vp-icon" aria-label="画中画" @click="togglePip">
          <n-icon size="18"><svg viewBox="0 0 24 24" fill="none" stroke="currentColor" stroke-width="1.6"><rect x="3" y="5" width="18" height="14" rx="2" /><rect x="12" y="11" width="7" height="6" rx="1" /></svg></n-icon>
        </button>
        <button class="vp-icon" aria-label="全屏" @click="toggleFullscreen">
          <n-icon size="18"><component :is="isFullscreen ? ContractOutline : ExpandOutline" /></n-icon>
        </button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.vp {
  position: relative;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  overflow: hidden;
  background: #08090c;
  user-select: none;
}

video {
  width: 100%;
  height: 100%;
  object-fit: contain;
  background: #08090c;
  cursor: pointer;
}

.vp-state {
  position: absolute;
  inset: 0;
  display: flex;
  flex-direction: column;
  gap: 10px;
  align-items: center;
  justify-content: center;
  color: #9aa3b5;
  text-align: center;
}

.vp-state--error {
  padding: 24px;
  background: radial-gradient(120% 90% at 50% 20%, rgba(76, 141, 255, 0.06), transparent 60%);
}

.vp-error-title {
  margin: 0;
  font-size: 14px;
  font-weight: 600;
  color: #e6e8ee;
}

.vp-error-text {
  max-width: 460px;
  margin: 0;
  font-size: 12.5px;
  line-height: 1.6;
  color: #8b93a7;
}

.vp-error-actions {
  display: flex;
  gap: 8px;
  margin-top: 6px;
}

.vp-center {
  position: absolute;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 64px;
  height: 64px;
  color: #fff;
  cursor: pointer;
  background: rgba(12, 14, 19, 0.62);
  border: 1px solid rgba(255, 255, 255, 0.16);
  border-radius: 50%;
  backdrop-filter: blur(6px);
  transition: transform 0.15s ease, background 0.15s ease;
}

.vp-center:hover {
  transform: scale(1.04);
  background: rgba(12, 14, 19, 0.78);
}

.vp-bar {
  position: absolute;
  right: 0;
  bottom: 0;
  left: 0;
  padding: 34px 14px 12px;
  background: linear-gradient(to top, rgba(5, 6, 9, 0.88), rgba(5, 6, 9, 0.34) 62%, transparent);
  transition: opacity 0.18s ease;
}

.vp-bar--hidden {
  opacity: 0;
  pointer-events: none;
}

.vp-track {
  position: relative;
  height: 16px;
  cursor: pointer;
}

.vp-track-rail {
  position: absolute;
  top: 6px;
  right: 0;
  left: 0;
  height: 3px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.2);
  border-radius: 99px;
}

.vp-track-buffered {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  background: rgba(255, 255, 255, 0.22);
}

.vp-track-played {
  position: absolute;
  top: 0;
  bottom: 0;
  left: 0;
  background: #4c8dff;
}

.vp-knob {
  position: absolute;
  top: 2px;
  width: 11px;
  height: 11px;
  margin-left: -5px;
  background: #fff;
  border-radius: 50%;
  opacity: 0;
  transition: opacity 0.12s ease;
}

.vp-track:hover .vp-knob {
  opacity: 1;
}

.vp-actions {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-top: 2px;
  color: #cdd3e0;
}

.vp-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 30px;
  height: 30px;
  color: #e6e8ee;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 7px;
  opacity: 0.88;
}

.vp-icon:hover {
  background: rgba(255, 255, 255, 0.1);
  opacity: 1;
}

.vp-time {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
  color: #aab2c2;
}

.vp-grow {
  flex: 1;
}

.vp-volume {
  display: flex;
  gap: 2px;
  align-items: center;
}

.vp-volume-slider {
  width: 72px;
}

.vp-rate {
  min-width: 34px;
  height: 26px;
  padding: 0 6px;
  font-family: var(--font-mono);
  font-size: 11.5px;
  color: #e6e8ee;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.vp-rate:hover {
  background: rgba(255, 255, 255, 0.1);
}

:deep(.n-slider-rail) {
  background: rgba(255, 255, 255, 0.22);
}

:deep(.n-slider-rail__fill) {
  background: #e6e8ee;
}
</style>
