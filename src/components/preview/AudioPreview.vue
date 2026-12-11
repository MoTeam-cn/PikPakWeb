<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted, ref } from 'vue';
import { NDropdown, NIcon, NSlider, type DropdownOption } from 'naive-ui';
import { MusicalNotesOutline, PauseOutline, PlayOutline, RepeatOutline } from '@vicons/ionicons5';

/**
 * 音频预览：原生 <audio> 只负责解码，界面是自绘的播放条 —— 和视频播放器同一套交互语言。
 */
const props = defineProps<{ src: string; title?: string; cover?: string; ext?: string }>();

const audio = ref<HTMLAudioElement | null>(null);
const playing = ref(false);
const current = ref(0);
const duration = ref(0);
const volume = ref(0.8);
const rate = ref(1);
const loop = ref(false);
const error = ref('');

const RATES: DropdownOption[] = [0.75, 1, 1.25, 1.5, 2].map((value) => ({ label: value + '×', key: String(value) }));

const progress = computed(() => (duration.value ? Math.min(100, (current.value / duration.value) * 100) : 0));
const rateLabel = computed(() => rate.value.toFixed(2).replace(/0+$/, '').replace(/\.$/, '') + '×');

function formatTime(seconds: number): string {
  if (!Number.isFinite(seconds) || seconds < 0) return '0:00';
  const total = Math.floor(seconds);
  return Math.floor(total / 60) + ':' + String(total % 60).padStart(2, '0');
}

function toggle() {
  const el = audio.value;
  if (!el || error.value) return;
  if (el.paused) void el.play().catch((err) => (error.value = String(err?.message || err)));
  else el.pause();
}

function seekByRatio(ratio: number) {
  const el = audio.value;
  if (!el || !duration.value) return;
  el.currentTime = Math.min(duration.value, Math.max(0, ratio * duration.value));
}

function pointerRatio(event: PointerEvent): number {
  const rect = (event.currentTarget as HTMLElement).getBoundingClientRect();
  return rect.width ? (event.clientX - rect.left) / rect.width : 0;
}

function startSeek(event: PointerEvent) {
  (event.currentTarget as HTMLElement).setPointerCapture(event.pointerId);
  seekByRatio(pointerRatio(event));
}

function moveSeek(event: PointerEvent) {
  if (event.buttons !== 1) return;
  seekByRatio(pointerRatio(event));
}

function setVolume(next: number) {
  const el = audio.value;
  if (!el) return;
  el.volume = Math.min(1, Math.max(0, next));
  volume.value = el.volume;
}

function setRate(value: string) {
  const el = audio.value;
  if (!el) return;
  el.playbackRate = Number(value);
  rate.value = Number(value);
}

function toggleLoop() {
  const el = audio.value;
  if (!el) return;
  el.loop = !el.loop;
  loop.value = el.loop;
}

function onKeydown(event: KeyboardEvent) {
  const target = event.target as HTMLElement | null;
  if (target && (['INPUT', 'TEXTAREA', 'SELECT'].includes(target.tagName) || target.isContentEditable)) return;
  if (event.code === 'Space') {
    event.preventDefault();
    toggle();
  } else if (event.key === 'ArrowLeft') {
    event.preventDefault();
    if (audio.value) audio.value.currentTime = Math.max(0, audio.value.currentTime - 5);
  } else if (event.key === 'ArrowRight') {
    event.preventDefault();
    if (audio.value) audio.value.currentTime = Math.min(duration.value, audio.value.currentTime + 5);
  }
}

onMounted(() => {
  if (audio.value) {
    audio.value.volume = volume.value;
    void audio.value.play().catch(() => {
      /* 自动播放受限时等用户点击 */
    });
  }
  window.addEventListener('keydown', onKeydown);
});

onBeforeUnmount(() => window.removeEventListener('keydown', onKeydown));
</script>

<template>
  <div class="ap">
    <audio
      ref="audio"
      :src="src"
      preload="metadata"
      @loadedmetadata="duration = audio?.duration || 0"
      @timeupdate="current = audio?.currentTime || 0"
      @play="playing = true"
      @pause="playing = false"
      @ended="playing = false"
      @error="error = '音频加载失败，可能是直链过期或代理未启用。'"
    />

    <div class="ap-card">
      <div class="ap-cover">
        <img v-if="cover" :src="cover" alt="" />
        <n-icon v-else size="34"><musical-notes-outline /></n-icon>
        <span v-if="ext" class="ap-ext">{{ ext.toUpperCase() }}</span>
      </div>

      <div class="ap-body">
        <p class="ap-title">{{ title || '未命名音频' }}</p>
        <p v-if="error" class="ap-error">{{ error }}</p>

        <div class="ap-track" @pointerdown="startSeek" @pointermove="moveSeek">
          <div class="ap-track-rail">
            <div class="ap-track-fill" :style="{ width: progress + '%' }" />
          </div>
          <span class="ap-knob" :style="{ left: progress + '%' }" />
        </div>

        <div class="ap-actions">
          <button class="ap-play" :aria-label="playing ? '暂停' : '播放'" @click="toggle">
            <n-icon size="18"><component :is="playing ? PauseOutline : PlayOutline" /></n-icon>
          </button>
          <span class="ap-time">{{ formatTime(current) }} / {{ formatTime(duration) }}</span>
          <span class="ap-grow" />

          <button class="ap-icon" :class="{ 'is-on': loop }" aria-label="循环" @click="toggleLoop">
            <n-icon size="15"><repeat-outline /></n-icon>
          </button>
          <div class="ap-volume">
            <n-slider :value="volume" :min="0" :max="1" :step="0.01" :tooltip="false" size="small" @update:value="setVolume" />
          </div>
          <n-dropdown :options="RATES" trigger="click" @select="setRate">
            <button class="ap-rate">{{ rateLabel }}</button>
          </n-dropdown>
        </div>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.ap {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 24px;
  background: radial-gradient(90% 120% at 50% 0%, rgba(76, 141, 255, 0.12), transparent 62%), #0b0d12;
}

.ap-card {
  display: flex;
  gap: 22px;
  align-items: center;
  width: min(560px, 100%);
  padding: 22px 24px;
  background: #14171d;
  border: 1px solid #232833;
  border-radius: 14px;
  box-shadow: 0 18px 44px rgba(0, 0, 0, 0.34);
}

.ap-cover {
  position: relative;
  display: flex;
  flex: 0 0 auto;
  align-items: center;
  justify-content: center;
  width: 104px;
  height: 104px;
  overflow: hidden;
  color: #6f7a8e;
  background: linear-gradient(150deg, #1c2029, #11141a);
  border: 1px solid #262c37;
  border-radius: 10px;
}

.ap-cover img {
  width: 100%;
  height: 100%;
  object-fit: cover;
}

.ap-ext {
  position: absolute;
  right: 6px;
  bottom: 5px;
  padding: 1px 5px;
  font-family: var(--font-mono);
  font-size: 9.5px;
  color: #aab2c2;
  background: rgba(8, 9, 12, 0.7);
  border-radius: 4px;
}

.ap-body {
  flex: 1;
  min-width: 0;
}

.ap-title {
  margin: 0 0 12px;
  overflow: hidden;
  font-size: 13.5px;
  font-weight: 600;
  color: #e6e8ee;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.ap-error {
  margin: 0 0 8px;
  font-size: 11.5px;
  color: #e08b8b;
}

.ap-track {
  position: relative;
  height: 16px;
  cursor: pointer;
}

.ap-track-rail {
  position: absolute;
  top: 6px;
  right: 0;
  left: 0;
  height: 3px;
  overflow: hidden;
  background: rgba(255, 255, 255, 0.14);
  border-radius: 99px;
}

.ap-track-fill {
  height: 100%;
  background: #4c8dff;
}

.ap-knob {
  position: absolute;
  top: 2px;
  width: 10px;
  height: 10px;
  margin-left: -5px;
  background: #fff;
  border-radius: 50%;
  opacity: 0;
}

.ap-track:hover .ap-knob {
  opacity: 1;
}

.ap-actions {
  display: flex;
  gap: 10px;
  align-items: center;
  margin-top: 10px;
  color: #9aa3b5;
}

.ap-play {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  color: #0b0d12;
  cursor: pointer;
  background: #e6e8ee;
  border: 0;
  border-radius: 50%;
  transition: transform 0.12s ease;
}

.ap-play:hover {
  transform: scale(1.05);
}

.ap-time {
  font-family: var(--font-mono);
  font-size: 11.5px;
  font-variant-numeric: tabular-nums;
}

.ap-grow {
  flex: 1;
}

.ap-icon {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  width: 26px;
  height: 26px;
  color: #8b93a7;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.ap-icon:hover,
.ap-icon.is-on {
  color: #e6e8ee;
  background: rgba(255, 255, 255, 0.08);
}

.ap-volume {
  width: 66px;
}

.ap-rate {
  min-width: 32px;
  height: 24px;
  padding: 0 5px;
  font-family: var(--font-mono);
  font-size: 11px;
  color: #c6ccd9;
  cursor: pointer;
  background: transparent;
  border: 0;
  border-radius: 6px;
}

.ap-rate:hover {
  background: rgba(255, 255, 255, 0.08);
}

:deep(.n-slider-rail) {
  background: rgba(255, 255, 255, 0.18);
}

:deep(.n-slider-rail__fill) {
  background: #e6e8ee;
}
</style>
