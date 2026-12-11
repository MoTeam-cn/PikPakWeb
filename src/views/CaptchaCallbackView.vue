<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NAlert, NButton, NIcon, NInput, useMessage } from 'naive-ui';
import { CheckmarkCircleOutline } from '@vicons/ionicons5';

/**
 * 人工人机校验的回跳页。
 * 上游 captcha 页在用户过完校验后，会把 captcha_token 拼回我们传给它的 redirect_uri，
 * 所以这个页面只要把 token 存下来，登录页就能直接用它继续登录（不需要手抄）。
 */
const TOKEN_KEY = 'pikpak-edge.captcha-token';

const route = useRoute();
const router = useRouter();
const message = useMessage();

const token = ref('');

const queryToken = computed(() => {
  const source = route.query as Record<string, unknown>;
  const raw =
    source.captcha_token || source.captchaToken || source.token || source.creditkey || '';
  return Array.isArray(raw) ? String(raw[0] || '') : String(raw || '');
});

onMounted(() => {
  token.value = queryToken.value;
  if (token.value) {
    try {
      localStorage.setItem(TOKEN_KEY, token.value);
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
      <div class="pe-row" style="gap: 8px; margin-bottom: 6px">
        <n-icon size="20" color="#18a058"><checkmark-circle-outline /></n-icon>
        <strong>人机校验回调</strong>
      </div>

      <n-alert v-if="token" type="success" :bordered="false" style="margin-bottom: 12px">
        已捕获 captcha_token，回到登录页即可直接用它登录。
      </n-alert>
      <n-alert v-else type="warning" :bordered="false" style="margin-bottom: 12px">
        没有在地址栏里找到 captcha_token。请确认校验已通过，且回跳地址带上了参数。
      </n-alert>

      <n-input v-if="token" v-model:value="token" type="textarea" :autosize="{ minRows: 3, maxRows: 6 }" readonly />

      <div class="pe-row" style="margin-top: 14px; justify-content: flex-end; gap: 8px">
        <n-button v-if="token" secondary @click="copy">复制</n-button>
        <n-button type="primary" @click="back">回到登录页</n-button>
      </div>
    </div>
  </div>
</template>

<style scoped>
.wrap {
  height: 100vh;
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
