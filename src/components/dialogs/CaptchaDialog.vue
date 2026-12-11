<script setup lang="ts">
import { onBeforeUnmount, ref, watch } from 'vue';
import { NAlert, NButton, NIcon, NInput, NModal, NSpin } from 'naive-ui';
import { OpenOutline } from '@vicons/ionicons5';

/**
 * 应用内人机校验弹窗。
 * 上游校验页可以 iframe 内嵌（实测没有 X-Frame-Options / CSP 限制），
 * 过完校验后它会跳到我们传给它的 redirect_uri（本站 /captcha-callback），
 * 那个页面是同源的，于是两种方式都能自动把 captcha_token 交回来：
 *   1. postMessage（首选）
 *   2. 轮询 iframe 的 location.href（同源后即可读）
 * 都不行时退回「新窗口打开 + 手动粘贴」。
 */
const props = defineProps<{ show: boolean; url: string; redirectUri?: string }>();
const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'resolved', token: string): void;
}>();

const frame = ref<HTMLIFrameElement | null>(null);
const manual = ref('');
const loading = ref(true);
const waited = ref(0);
let timer: number | undefined;

function tokenFromUrl(raw: string): string {
  try {
    const url = new URL(raw, window.location.href);
    return url.searchParams.get('captcha_token') || url.searchParams.get('captchaToken') || '';
  } catch {
    return '';
  }
}

function finish(token: string) {
  if (!token) return;
  stop();
  emit('resolved', token);
  emit('update:show', false);
}

function onMessage(event: MessageEvent) {
  if (event.origin !== window.location.origin) return;
  const data = event.data as Record<string, unknown> | null;
  if (!data) return;
  const token = String((data.captcha_token as string) || (data.token as string) || '');
  if (data.type === 'pikpak-edge-captcha' || token) finish(token);
}

function poll() {
  const win = frame.value?.contentWindow;
  if (!win) return;
  try {
    const href = win.location.href;
    if (href && href.startsWith(window.location.origin)) {
      const token = tokenFromUrl(href);
      if (token) finish(token);
    }
  } catch {
    /* 还在上游域名下，跨域读不到，属正常 */
  }
}

function start() {
  manual.value = '';
  loading.value = true;
  waited.value = 0;
  window.addEventListener('message', onMessage);
  if (timer) window.clearInterval(timer);
  timer = window.setInterval(() => {
    waited.value += 1;
    poll();
  }, 600);
}

function stop() {
  window.removeEventListener('message', onMessage);
  if (timer) window.clearInterval(timer);
  timer = undefined;
}

function openExternal() {
  window.open(props.url, '_blank', 'noopener');
}

watch(
  () => props.show,
  (visible) => {
    if (visible) start();
    else stop();
  },
);

onBeforeUnmount(stop);
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    title="完成人机校验"
    style="width: min(560px, 94vw)"
    :mask-closable="false"
    @update:show="emit('update:show', $event)"
  >
    <n-alert type="info" :bordered="false" style="margin-bottom: 10px">
      PikPak 需要先完成一次人机校验。校验通过后会自动回传，无需手动复制。
    </n-alert>

    <div class="frame-wrap">
      <n-spin v-if="loading" style="position: absolute; inset: 0; display: flex; align-items: center; justify-content: center" />
      <iframe
        ref="frame"
        :src="props.url"
        class="frame"
        allow="clipboard-write; autoplay"
        referrerpolicy="no-referrer-when-downgrade"
        @load="loading = false"
      />
    </div>

    <div v-if="props.redirectUri" class="redirect-hint pe-muted">
      过完校验会回到：<code>{{ props.redirectUri }}</code>
    </div>
    <n-alert v-if="waited > 100" type="warning" :bordered="false" style="margin-top: 8px">
      一直没收到回传？可能是校验页在 iframe 里被限制，或回跳地址指向了别的端口。
      点左下角「在新窗口打开」完成，然后把地址里的 <code>captcha_token</code> 粘贴到下面。
    </n-alert>

    <div class="manual">
      <n-input v-model:value="manual" size="small" placeholder="或手动粘贴 captcha_token" />
      <n-button size="small" type="primary" :disabled="!manual.trim()" @click="finish(manual.trim())">使用</n-button>
    </div>

    <template #footer>
      <div class="pe-row" style="justify-content: space-between">
        <n-button quaternary size="small" @click="openExternal">
          <template #icon><n-icon><open-outline /></n-icon></template>
          在新窗口打开
        </n-button>
        <n-button @click="emit('update:show', false)">取消</n-button>
      </div>
    </template>
  </n-modal>
</template>

<style scoped lang="scss">
.frame-wrap {
  position: relative;
  height: min(58vh, 480px);
  border: 1px solid var(--pe-border);
  border-radius: 10px;
  overflow: hidden;
  background: rgba(128, 128, 128, 0.06);
}

.frame {
  width: 100%;
  height: 100%;
  border: 0;
}

.manual {
  display: flex;
  gap: 8px;
  margin-top: 10px;
}

.redirect-hint {
  margin-top: 8px;
  font-size: 12px;
  word-break: break-all;
}
</style>
