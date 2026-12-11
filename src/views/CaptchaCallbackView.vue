<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import { NButton, NCard, NFlex, NIcon, NInput, NResult, useMessage } from 'naive-ui';
import { CloudOutline } from '@vicons/ionicons5';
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
  <div class="auth-page">
    <n-card class="auth-card" size="small">
      <div class="auth-brand">
        <span class="brand-mark"><n-icon :size="14"><cloud-outline /></n-icon></span>
        <strong class="brand-name">PikPak Edge</strong>
        <span class="faint">人机校验</span>
      </div>

      <n-result
        :status="token ? 'success' : 'warning'"
        :title="token ? '校验已通过' : '缺少校验令牌'"
        :description="
          token
            ? embedded
              ? '校验令牌已回传并缓存，可以关闭这个窗口。'
              : '校验令牌已缓存，回到登录页即可直接登录。'
            : '地址里没有 captcha_token，请确认校验已通过且回跳地址带了参数。'
        "
        size="small"
      >
        <template #footer>
          <n-flex v-if="token" vertical :size="10">
            <n-input v-model:value="token" type="textarea" :autosize="{ minRows: 3, maxRows: 6 }" readonly />
            <n-flex justify="end" :size="8">
              <n-button secondary size="small" @click="copy">复制</n-button>
              <n-button type="primary" size="small" @click="back">回到登录页</n-button>
            </n-flex>
          </n-flex>
          <n-button v-else type="primary" size="small" @click="back">回到登录页</n-button>
        </template>
      </n-result>
    </n-card>
  </div>
</template>

<style scoped lang="scss">
.auth-page {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  padding: 24px;
  background: var(--app-bg);
}

.auth-card {
  width: 100%;
  max-width: 460px;
  border-radius: 14px;
  box-shadow: var(--app-shadow-lg);
}

.auth-brand {
  display: flex;
  align-items: center;
  gap: 8px;
  margin-bottom: 4px;
}

.brand-mark {
  display: grid;
  place-items: center;
  width: 22px;
  height: 22px;
  border-radius: 6px;
  border: 1px solid var(--app-brand);
  color: var(--app-brand);
  flex: none;
}

.brand-name {
  font-size: 14px;
  font-weight: 600;
}

.faint {
  font-size: 11px;
  color: var(--app-text-3);
}
</style>
