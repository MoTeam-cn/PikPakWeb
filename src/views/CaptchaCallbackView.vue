<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NAlert, NButton, NIcon, NInput, useMessage } from 'naive-ui';
import { api } from '@/api/client';
import { CheckmarkCircleOutline } from '@vicons/ionicons5';

/**
 * 人工人机校验的回跳页。
 * 上游校验页过完后会把 captcha_token 拼回我们传过去的 redirect_uri，
 * 所以这个页面只要把 token 交回去即可：
 *   - 被登录页弹窗 iframe 嵌着：postMessage 给父页面（用户零操作）
 *   - 独立打开：存进 localStorage，登录页自动填入
 */
const TOKEN_KEY = 'pikpak-edge.captcha-token';

const route = useRoute();
const router = useRouter();
const message = useMessage();

const embedded = window.parent !== window;
const token = ref('');

const queryToken = computed(() => {
  const source = route.query as Record<string, unknown>;
  const raw = source.captcha_token || source.captchaToken || source.token || '';
  return Array.isArray(raw) ? String(raw[0] || '') : String(raw || '');
});

onMounted(async () => {
  token.value = queryToken.value;
  if (!token.value) return;
  try {
    localStorage.setItem(TOKEN_KEY, token.value);
  } catch {
    /* 忽略 */
  }
  // 写进边缘侧缓存：之后所有请求复用这枚 token，不再触发 init（init 限流很紧）
  try {
    await api.submitCaptcha(token.value);
  } catch {
    /* 边缘侧写失败不影响本地兜底（localStorage 仍在） */
  }
  if (embedded) {
    try {
      window.parent.postMessage({ type: 'pikpak-edge-captcha', captcha_token: token.value }, window.location.origin);
    } catch {
      /* 忽略 */
    }
  }
});

async function copy() {
  try {
    await navigator.clipboard.writeText(token.value);
    message.success('已复制到剪贴板');
  } catch {
    message.warning('复制失败，请手动选中复制');
  }
}

function back() {
  void router.replace({ name: 'login' });
}
</script>

<template>
  <div class="wrap">
    <div class="card">
      <div class="pe-row" style="gap: 8px; margin-bottom: 10px">
        <n-icon size="20" color="#18a058"><checkmark-circle-outline /></n-icon>
        <strong>人机校验回调</strong>
      </div>

      <n-alert v-if="token && embedded" type="success" :bordered="false">
        校验已通过，token 已回传并缓存，可以直接关闭这个窗口。
      </n-alert>
      <n-alert v-else-if="token" type="success" :bordered="false">
        已捕获 captcha_token 并缓存，回到登录页即可直接登录。
      </n-alert>
      <n-alert v-else type="warning" :bordered="false">
        地址里没有 captcha_token。请确认校验已通过，且回跳地址带了参数。
      </n-alert>

      <n-input
        v-if="token"
        v-model:value="token"
        type="textarea"
        :autosize="{ minRows: 3, maxRows: 6 }"
        readonly
        style="margin-top: 12px"
      />

      <div class="pe-row" style="margin-top: 14px; justify-content: flex-end; gap: 8px">
        <n-button v-if="token" secondary @click="copy">复制</n-button>
        <n-button type="primary" @click="back">回到登录页</n-button>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.wrap {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  background: var(--pe-bg);
  padding: 24px;
}

.card {
  width: min(560px, 100%);
  background: var(--pe-panel);
  border: 1px solid var(--pe-border);
  border-radius: 16px;
  padding: 20px;
}
</style>
