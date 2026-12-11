<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  NAlert,
  NButton,
  NForm,
  NFormItem,
  NInput,
  NStep,
  NSteps,
  NTabPane,
  NTabs,
  useMessage,
} from 'naive-ui';
import { ApiError, api } from '@/api/client';
import CaptchaDialog from '@/components/dialogs/CaptchaDialog.vue';
import { useSessionStore } from '@/stores/session';

const router = useRouter();
const route = useRoute();
const message = useMessage();
const session = useSessionStore();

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
const captchaRedirectUri = ref("");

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
  const target = typeof route.query.redirect === 'string' ? route.query.redirect : '/files';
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
    message.success('登录成功');
    go();
  } catch (err) {
    loginError.value = err instanceof Error ? err.message : '登录失败';
    regionBlocked.value = false;
    if (err instanceof ApiError) {
      if (err.code === 'E_CAPTCHA_REQUIRED' && err.detail) {
        const detail = err.detail as { captcha_url?: string; redirect_uri?: string } | string;
        captchaUrl.value = typeof detail === 'string' ? detail : detail.captcha_url || '';
        captchaRedirectUri.value = typeof detail === 'string' ? '' : detail.redirect_uri || '';
        if (captchaUrl.value) captchaDialog.value = true; // 直接开应用内弹窗，用户不用切窗口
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
          diagnoseNote.value = '上游判定出口地区：' + (info.country_code || '未知') + (info.human_captcha_required ? '（要求人工人机校验）' : '');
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
    <div class="login-hero">
      <div class="hero-logo">P</div>
      <h1>PikPak Edge</h1>
      <p class="hero-sub">运行在边缘节点的 PikPak 第三方站点平台</p>
      <ul class="hero-list">
        <li>同一份边缘函数代码，可部署到 Cloudflare Pages 或 EdgeOne Makers</li>
        <li>无状态架构：访问令牌只留在浏览器，边缘侧不落库</li>
        <li>全量移植 PikPakWeb 的文件、离线下载、回收站、会员接口</li>
      </ul>
    </div>

    <div class="login-panel">
      <n-tabs v-model:value="tab" type="segment" animated>
        <n-tab-pane name="login" tab="账号登录">
          <n-form label-placement="top" @submit.prevent="submitLogin">
            <n-form-item label="邮箱 / 手机号">
              <n-input v-model:value="loginForm.username" placeholder="you@example.com" autofocus />
            </n-form-item>
            <n-form-item label="密码">
              <n-input
                v-model:value="loginForm.password"
                type="password"
                show-password-on="click"
                placeholder="登录密码"
                @keyup.enter="submitLogin"
              />
            </n-form-item>
            <n-alert v-if="captchaFromCallback" type="success" :bordered="false" style="margin-bottom: 12px">
              人机校验已通过，captcha_token 已自动填入，直接点登录即可。
            </n-alert>
            <n-alert v-if="loginError" type="error" :bordered="false" style="margin-bottom: 12px">
              <div>{{ loginError }}</div>
              <div v-if="regionBlocked" style="margin-top: 8px; line-height: 1.7">
              <strong>这不是账号或密码的问题</strong>：PikPak 的登录接口按出口 IP 所属地区做限制，
              当前环境被判定为受限地区，会直接返回 <code>invalid_grant: AccessProhibited</code>。
              <div v-if="diagnoseNote" class="pe-muted" style="margin-top: 4px">{{ diagnoseNote }}</div>
              <div class="pe-muted" style="margin-top: 4px">
                解决方式：把站点部署到境外边缘节点（Cloudflare Pages / EdgeOne Makers），
                或本地用 <code>PIKPAK_PROXY</code> 指一个境外代理再启动。
              </div>
            </div>
            <div v-if="captchaUrl" style="margin-top: 8px">
                <n-button tag="a" :href="captchaUrl" target="_blank" size="tiny" type="primary" secondary>
                  打开人机校验页
                </n-button>
                <div class="pe-muted" style="margin-top: 6px">
                  在新标签页过完校验后会自动跳回本站 <code>/captcha-callback</code> 并带上 token，
                  再回登录页即可直接登录（也可以手动把地址里的 captcha_token 贴到下面）。
                </div>
                <n-input v-model:value="captchaToken" size="small" placeholder="captcha_token（可留空）" style="margin-top: 6px" />
              </div>
            </n-alert>
            <n-button type="primary" block size="large" :loading="loginLoading" attr-type="submit">
              登录
            </n-button>
          </n-form>
          <p class="pe-muted tip">
            密码只在本站边缘函数中代转发给 PikPak 官方接口，不写入任何存储。
          </p>
        </n-tab-pane>

        <n-tab-pane name="register" tab="注册新账号">
          <n-steps :current="step + 1" size="small" style="margin-bottom: 18px">
            <n-step title="邮箱" />
            <n-step title="验证码" />
            <n-step title="密码" />
          </n-steps>

          <n-form v-if="step === 0" label-placement="top" @submit.prevent="sendCode">
            <n-form-item label="邮箱地址">
              <n-input v-model:value="reg.email" placeholder="you@example.com" autofocus />
            </n-form-item>
            <n-button type="primary" block :loading="regLoading" @click="sendCode">发送验证码</n-button>
          </n-form>

          <n-form v-else-if="step === 1" label-placement="top" @submit.prevent="verifyCode">
            <n-form-item :label="'发送至 ' + reg.email + ' 的 6 位验证码'">
              <n-input v-model:value="reg.code" placeholder="000000" maxlength="6" autofocus @keyup.enter="verifyCode" />
            </n-form-item>
            <div class="pe-row">
              <n-button quaternary @click="step = 0">上一步</n-button>
              <n-button type="primary" class="pe-grow" :loading="regLoading" @click="verifyCode">校验验证码</n-button>
            </div>
          </n-form>

          <n-form v-else label-placement="top" @submit.prevent="submitSignup">
            <n-form-item label="设置登录密码（至少 8 位）">
              <n-input
                v-model:value="reg.password"
                type="password"
                show-password-on="click"
                placeholder="至少 8 位"
                autofocus
                @keyup.enter="submitSignup"
              />
            </n-form-item>
            <div class="pe-row">
              <n-button quaternary @click="step = 1">上一步</n-button>
              <n-button type="primary" class="pe-grow" :loading="regLoading" @click="submitSignup">完成注册</n-button>
            </div>
          </n-form>

          <n-alert v-if="regError" type="error" :bordered="false" style="margin-top: 12px">
            {{ regError }}
          </n-alert>
        </n-tab-pane>
      </n-tabs>
    </div>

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
  height: 100vh;
  display: grid;
  grid-template-columns: minmax(0, 1.05fr) minmax(360px, 0.95fr);
  background: var(--pe-bg);
}

.login-hero {
  padding: 64px 56px;
  background: linear-gradient(160deg, #0c7a43 0%, #18a058 45%, #36ad6a 100%);
  color: #fff;
  display: flex;
  flex-direction: column;
  justify-content: center;
  gap: 12px;
}

.hero-logo {
  width: 52px;
  height: 52px;
  border-radius: 16px;
  background: rgba(255, 255, 255, 0.18);
  display: flex;
  align-items: center;
  justify-content: center;
  font-size: 26px;
  font-weight: 700;
}

.login-hero h1 {
  margin: 8px 0 0;
  font-size: 34px;
  letter-spacing: -0.5px;
}

.hero-sub {
  margin: 0;
  opacity: 0.86;
  font-size: 15px;
}

.hero-list {
  margin: 18px 0 0;
  padding-left: 18px;
  opacity: 0.9;
  line-height: 2;
  font-size: 13px;
}

.login-panel {
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 32px;
}

.login-panel :deep(.n-tabs) {
  width: min(400px, 100%);
}

.tip {
  margin-top: 14px;
  line-height: 1.6;
}

@media (max-width: 900px) {
  .login-page {
    grid-template-columns: 1fr;
  }

  .login-hero {
    display: none;
  }
}
</style>
