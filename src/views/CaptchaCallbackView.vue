<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NButton, NCard, NFlex, NInput, NResult, useMessage } from 'naive-ui';
import { api } from '@/api/client';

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
    <n-card style="width: min(560px, 100%)">
      <n-result
        :status="token ? 'success' : 'warning'"
        :title="token ? '人机校验已通过' : '缺少校验令牌'"
        :description="
          token
            ? embedded
              ? '校验令牌已回传并缓存，可以关闭这个窗口。'
              : '校验令牌已缓存，回到登录页即可直接登录。'
            : '地址里没有 captcha_token，请确认校验已通过且回跳地址带了参数。'
        "
      >
        <template #footer>
          <n-flex v-if="token" vertical :size="12" style="text-align: left">
            <n-input v-model:value="token" type="textarea" :autosize="{ minRows: 3, maxRows: 6 }" readonly />
            <n-flex justify="end" :size="8">
              <n-button secondary @click="copy">复制</n-button>
              <n-button type="primary" @click="back">回到登录页</n-button>
            </n-flex>
          </n-flex>
          <n-button v-else type="primary" @click="back">回到登录页</n-button>
        </template>
      </n-result>
    </n-card>
  </div>
</template>

<style scoped lang="scss">
.wrap {
  min-height: 100vh;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 24px;
}
</style>
