<script setup lang="ts">
import { computed, onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  NAlert,
  NButton,
  NForm,
  NIcon,
  NInput,
  NStep,
  NSteps,
  NTabPane,
  NTabs,
  NText,
  NTooltip,
  useMessage,
} from 'naive-ui';
import { MoonOutline, SunnyOutline } from '@vicons/ionicons5';
import { ApiError, api } from '@/api/client';
import CaptchaDialog from '@/components/dialogs/CaptchaDialog.vue';
import { useSessionStore } from '@/stores/session';
import { useUiStore } from '@/stores/ui';

const router = useRouter();
const route = useRoute();
const message = useMessage();
const session = useSessionStore();
const ui = useUiStore();
const isDark = computed(() => ui.isDark);
const toggleTheme = () => ui.toggleTheme();

const isAdd = computed(() => route.query.add === '1');
const tab = ref<'login' | 'register'>('login');

const loginForm = reactive({ username: '', password: '' });
const loginLoading = ref(false);
const loginError = ref('');
const captchaUrl = ref('');
const captchaToken = ref('');
const regionBlocked = ref(false);
const diagnoseNote = ref('');
const captchaFromCallback = ref(false);
const captchaDialog = ref(false);
const captchaRedirectUri = ref('');

const CAPTCHA_KEY = 'pikpak-edge.captcha-token';

onMounted(() => {
  try {
    const saved = localStorage.getItem(CAPTCHA_KEY);
    if (saved) {
      captchaToken.value = saved;
      captchaFromCallback.value = true;
      localStorage.removeItem(CAPTCHA_KEY);
    }
  } catch {
    /* 忽略 */
  }
});

const step = ref(0);
const reg = reactive({ email: '', code: '', password: '', verificationId: '', verificationToken: '' });
const regLoading = ref(false);
const regError = ref('');

function go() {
  let target = typeof route.query.redirect === 'string' ? route.query.redirect : '/files';
  // 别把「添加账号」的登录页当成回跳目标，避免登录后自己回到自己
  if (target.startsWith('/login')) target = '/files';
  void router.replace(target);
}

function cancelAdd() {
  let target = typeof route.query.redirect === 'string' ? route.query.redirect : '/files';
  if (target.startsWith('/login')) target = '/files';
  void router.replace(target);
}

async function submitLogin() {
  if (!loginForm.username || !loginForm.password) {
    loginError.value = '请输入账号与密码';
    return;
  }
  loginLoading.value = true;
  loginError.value = '';
  try {
    await session.login(loginForm.username.trim(), loginForm.password, captchaToken.value.trim() || undefined);
    message.success(isAdd.value ? '已添加账号' : '登录成功');
    go();
  } catch (err) {
    loginError.value = err instanceof Error ? err.message : '登录失败';
    regionBlocked.value = false;
    if (err instanceof ApiError) {
      if (err.code === 'E_CAPTCHA_REQUIRED' && err.detail) {
        const detail = err.detail as { captcha_url?: string; redirect_uri?: string } | string;
        captchaUrl.value = typeof detail === 'string' ? detail : detail.captcha_url || '';
        captchaRedirectUri.value = typeof detail === 'string' ? '' : detail.redirect_uri || '';
        if (captchaUrl.value) captchaDialog.value = true;
      }
      // signin 返回 invalid_grant / AccessProhibited：上游按出口地区/风控拒绝，与请求体无关
      const upstreamText = String(err.detail ?? '') + (err.endpoint ?? '');
      regionBlocked.value =
        err.endpoint?.includes('/v1/auth/signin') === true ||
        /AccessProhibited|invalid_grant/.test(upstreamText) ||
        /AccessProhibited/.test(loginError.value);
      if (regionBlocked.value) {
        try {
          const info = await api.diagnose();
          diagnoseNote.value =
            '上游判定出口地区：' + (info.country_code || '未知') + (info.human_captcha_required ? '（要求人工人机校验）' : '');
        } catch {
          diagnoseNote.value = '';
        }
      }
    }
  } finally {
    loginLoading.value = false;
  }
}

async function onCaptchaResolved(value: string) {
  captchaToken.value = value;
  captchaFromCallback.value = true;
  captchaDialog.value = false;
  loginError.value = '';
  // 写进边缘侧缓存：人工过验的 token 全站复用
  try {
    await api.submitCaptcha(value);
  } catch {
    /* 失败不阻断登录 */
  }
  await submitLogin();
}

async function sendCode() {
  const email = reg.email.trim();
  if (!/^[^@\s]+@[^@\s]+\.[^@\s]+$/.test(email)) {
    regError.value = '请输入有效的邮箱地址';
    return;
  }
  regLoading.value = true;
  regError.value = '';
  try {
    const result = await api.sendVerification(email);
    reg.verificationId = result.verification_id;
    step.value = 1;
    message.success('验证码已发送，请查收邮箱');
  } catch (err) {
    regError.value = err instanceof Error ? err.message : '验证码发送失败';
  } finally {
    regLoading.value = false;
  }
}

async function verifyCode() {
  if (!reg.code.trim()) {
    regError.value = '请输入邮箱验证码';
    return;
  }
  regLoading.value = true;
  regError.value = '';
  try {
    const result = await api.verifyCode(reg.verificationId, reg.code.trim());
    reg.verificationToken = result.verification_token;
    step.value = 2;
  } catch (err) {
    regError.value = err instanceof Error ? err.message : '验证码校验失败';
  } finally {
    regLoading.value = false;
  }
}

async function submitSignup() {
  if (reg.password.length < 8) {
    regError.value = '密码至少 8 位';
    return;
  }
  regLoading.value = true;
  regError.value = '';
  try {
    const tokens = await api.signup(reg.email.trim(), reg.password, reg.verificationToken);
    await session.loginWithTokens(tokens);
    message.success('注册成功，已自动登录');
    go();
  } catch (err) {
    regError.value = err instanceof Error ? err.message : '注册失败';
  } finally {
    regLoading.value = false;
  }
}
</script>

<template>
  <div class="login-page">
    <section class="login-card">
      <header class="login-brand">
        <img class="brand-mark" src="/icon-192.png" alt="" width="18" height="18" />
        <strong class="brand-name">PikPak Edge</strong>
        <span class="brand-tag mono">非官方</span>
        <span class="grow" />
        <n-tooltip placement="bottom">
          <template #trigger>
            <n-button quaternary circle size="tiny" aria-label="切换主题" @click="toggleTheme">
              <template #icon>
                <n-icon :size="15"><component :is="isDark ? SunnyOutline : MoonOutline" /></n-icon>
              </template>
            </n-button>
          </template>
          {{ isDark ? '切换到浅色模式' : '切换到深色模式' }}
        </n-tooltip>
      </header>

      <p class="login-tagline">第三方网页客户端 · 令牌只留在本机浏览器</p>

      <div v-if="isAdd" class="login-add">
        <span>正在添加一个新的 PikPak 账号，原有账号不会被退出</span>
        <n-button quaternary size="tiny" @click="cancelAdd">取消</n-button>
      </div>

      <n-tabs v-model:value="tab" type="line" animated class="login-tabs">
        <n-tab-pane name="login" tab="登录">
          <n-form @submit.prevent="submitLogin">
            <n-input
              v-model:value="loginForm.username"
              size="large"
              placeholder="邮箱 / 手机号"
              autofocus
              class="login-input"
            />
            <n-input
              v-model:value="loginForm.password"
              type="password"
              show-password-on="click"
              size="large"
              placeholder="密码"
              class="login-input"
              @keyup.enter="submitLogin"
            />

            <n-alert v-if="captchaFromCallback" type="success" :bordered="false" class="login-alert">
              人机校验已通过，captcha_token 已自动填入。
            </n-alert>

            <n-alert v-if="loginError" type="error" :bordered="false" class="login-alert">
              <div>{{ loginError }}</div>
              <div v-if="regionBlocked" class="region-note">
                <n-text depth="2">
                  PikPak 的登录接口按出口 IP 所属地区限制，当前环境被判定为受限地区，会返回
                  invalid_grant: AccessProhibited，与账号密码无关。
                </n-text>
                <div v-if="diagnoseNote" class="region-sub">{{ diagnoseNote }}</div>
                <div class="region-sub">
                  解决方式：部署到境外边缘节点（Cloudflare Pages / EdgeOne Makers），或本地用 PIKPAK_PROXY 指向境外代理。
                </div>
              </div>
              <div v-if="captchaUrl" class="captcha-note">
                <n-button tag="a" :href="captchaUrl" target="_blank" size="tiny" type="primary" secondary>
                  打开人机校验页
                </n-button>
                <span class="region-sub">在新标签页过完校验会跳回本站 /captcha-callback 并自动回填 token。</span>
                <n-input v-model:value="captchaToken" size="small" placeholder="captcha_token（可留空）" />
              </div>
            </n-alert>

            <n-button type="primary" size="large" block :loading="loginLoading" attr-type="submit">{{ isAdd ? '登录并添加' : '登录' }}</n-button>
          </n-form>
        </n-tab-pane>

        <n-tab-pane name="register" tab="注册账号">
          <n-steps :current="step + 1" size="small" class="reg-steps">
            <n-step title="邮箱" />
            <n-step title="验证码" />
            <n-step title="密码" />
          </n-steps>

          <n-form v-if="step === 0" @submit.prevent="sendCode">
            <n-input v-model:value="reg.email" size="large" placeholder="邮箱地址" autofocus class="login-input" />
            <n-button type="primary" size="large" block :loading="regLoading" @click="sendCode">发送验证码</n-button>
          </n-form>

          <n-form v-else-if="step === 1" @submit.prevent="verifyCode">
            <p class="reg-hint">发送至 {{ reg.email }} 的 6 位验证码</p>
            <n-input
              v-model:value="reg.code"
              size="large"
              placeholder="000000"
              maxlength="6"
              autofocus
              class="login-input"
              @keyup.enter="verifyCode"
            />
            <div class="reg-actions">
              <n-button quaternary @click="step = 0">上一步</n-button>
              <n-button type="primary" class="grow" :loading="regLoading" @click="verifyCode">校验验证码</n-button>
            </div>
          </n-form>

          <n-form v-else @submit.prevent="submitSignup">
            <n-input
              v-model:value="reg.password"
              type="password"
              show-password-on="click"
              size="large"
              placeholder="设置登录密码（至少 8 位）"
              autofocus
              class="login-input"
              @keyup.enter="submitSignup"
            />
            <div class="reg-actions">
              <n-button quaternary @click="step = 1">上一步</n-button>
              <n-button type="primary" class="grow" :loading="regLoading" @click="submitSignup">完成注册</n-button>
            </div>
          </n-form>

          <n-alert v-if="regError" type="error" :bordered="false" class="login-alert">{{ regError }}</n-alert>
        </n-tab-pane>
      </n-tabs>

      <p class="login-foot">密码只经边缘函数转发给 PikPak 官方接口，不写入任何存储。</p>
    </section>

    <captcha-dialog
      v-model:show="captchaDialog"
      :url="captchaUrl"
      :redirect-uri="captchaRedirectUri"
      @resolved="onCaptchaResolved"
    />
  </div>
</template>

<style scoped lang="scss">
.login-page {
  display: flex;
  align-items: center;
  justify-content: center;
  min-height: 100vh;
  padding: 24px;
  background: var(--app-bg);
}

.login-card {
  width: 100%;
  max-width: 424px;
  display: flex;
  flex-direction: column;
  padding: 22px 22px 18px;
  border-radius: 12px;
  border: 1px solid var(--app-border);
  background: var(--app-surface);
  box-shadow: var(--app-shadow-lg);
}

.login-brand {
  display: flex;
  align-items: center;
  gap: 9px;
}

.brand-mark {
  flex: none;
  width: 18px;
  height: 18px;
  border-radius: 5px;
}

.brand-name {
  font-size: 17px;
  font-weight: 600;
  letter-spacing: 0.2px;
}

.brand-tag {
  font-size: 10.5px;
  color: var(--app-text-3);
  border: 1px solid var(--app-border);
  border-radius: 4px;
  padding: 1px 5px;
  line-height: 1.5;
}

.login-tagline {
  margin: 6px 0 2px;
  font-size: 12px;
  color: var(--app-text-3);
}

.login-add {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 8px;
  margin-top: 12px;
  padding: 6px 8px 6px 10px;
  border: 1px solid var(--app-border);
  border-radius: 8px;
  background: var(--app-hover);
  color: var(--app-text-2);
  font-size: 12px;
}

.login-tabs :deep(.n-tabs-nav) {
  margin-top: 12px;
  margin-bottom: 16px;
}

.login-input {
  margin-bottom: 10px;
}

.login-alert {
  margin: 2px 0 12px;
  font-size: 12px;
}

.region-note {
  margin-top: 6px;
  line-height: 1.7;
  font-size: 12px;
}

.region-sub {
  margin-top: 4px;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--app-text-3);
}

.captcha-note {
  display: flex;
  flex-direction: column;
  gap: 6px;
  align-items: flex-start;
  margin-top: 8px;
}

.reg-steps {
  margin-bottom: 16px;
}

.reg-hint {
  margin: 0 0 10px;
  font-size: 12px;
  color: var(--app-text-2);
}

.reg-actions {
  display: flex;
  gap: 8px;
}

.reg-actions .grow {
  flex: 1 1 auto;
}

.login-foot {
  margin: 16px 0 0;
  font-size: 11px;
  line-height: 1.6;
  color: var(--app-text-3);
  text-align: center;
}

@media (max-width: 480px) {
  .login-card {
    padding: 20px 16px 16px;
  }
}
</style>
