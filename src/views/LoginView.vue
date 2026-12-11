<script setup lang="ts">
import { onMounted, reactive, ref } from 'vue';
import { useRoute, useRouter } from 'vue-router';
import {
  NAlert,
  NButton,
  NCard,
  NFlex,
  NForm,
  NFormItem,
  NIcon,
  NInput,
  NStep,
  NSteps,
  NTabPane,
  NTabs,
  NText,
  useMessage,
} from 'naive-ui';
import { CloudOutline } from '@vicons/ionicons5';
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
    <section class="brand-panel">
      <div class="brand-top">
        <span class="brand-mark">
          <n-icon :size="18"><cloud-outline /></n-icon>
        </span>
        <span class="brand-word">PikPak<em>Edge</em></span>
      </div>

      <div class="brand-body">
        <h1 class="brand-title">PikPak 第三方<br />网页客户端</h1>
        <p class="brand-desc">
          跑在自己的边缘函数上：文件浏览、离线下载、回收站、会员信息，全部经由你的域名转发。
        </p>
        <ul class="brand-list">
          <li>无状态转发，令牌只留在本机浏览器</li>
          <li>Cloudflare Pages 与 EdgeOne Makers 同一份核心</li>
          <li>登录、刷新、直链与官方接口保持一致</li>
        </ul>
      </div>

      <div class="brand-foot">非官方客户端 · 服务端不落库</div>
    </section>

    <section class="form-panel">
      <div class="form-box">
        <header class="form-head">
          <h2 class="form-title">登录</h2>
          <p class="form-sub">使用 PikPak 账号继续</p>
        </header>

        <n-tabs v-model:value="tab" type="line" animated>
          <n-tab-pane name="login" tab="登录">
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
                人机校验已通过，captcha_token 已自动填入。
              </n-alert>

              <n-alert v-if="loginError" type="error" :bordered="false" style="margin-bottom: 12px">
                <div>{{ loginError }}</div>
                <div v-if="regionBlocked" style="margin-top: 8px; line-height: 1.7">
                  <n-text depth="2" style="font-size: 13px">
                    PikPak 的登录接口按出口 IP 所属地区限制，当前环境被判定为受限地区，会返回
                    invalid_grant: AccessProhibited，与账号密码无关。
                  </n-text>
                  <div v-if="diagnoseNote">
                    <n-text depth="3" style="font-size: 12px">{{ diagnoseNote }}</n-text>
                  </div>
                  <n-text depth="3" style="display: block; margin-top: 4px; font-size: 12px">
                    解决方式：部署到境外边缘节点（Cloudflare Pages / EdgeOne Makers），或本地用 PIKPAK_PROXY 指向境外代理。
                  </n-text>
                </div>
                <div v-if="captchaUrl" style="margin-top: 8px">
                  <n-button tag="a" :href="captchaUrl" target="_blank" size="tiny" type="primary" secondary>
                    打开人机校验页
                  </n-button>
                  <n-text depth="3" style="display: block; margin-top: 6px; font-size: 12px">
                    在新标签页过完校验会跳回本站 /captcha-callback 并自动回填 token。
                  </n-text>
                  <n-input v-model:value="captchaToken" size="small" placeholder="captcha_token（可留空）" style="margin-top: 6px" />
                </div>
              </n-alert>

              <n-button type="primary" block :loading="loginLoading" attr-type="submit">登录</n-button>
            </n-form>
          </n-tab-pane>

          <n-tab-pane name="register" tab="注册账号">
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
              <n-flex :size="8">
                <n-button quaternary @click="step = 0">上一步</n-button>
                <n-button type="primary" style="flex: 1" :loading="regLoading" @click="verifyCode">校验验证码</n-button>
              </n-flex>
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
              <n-flex :size="8">
                <n-button quaternary @click="step = 1">上一步</n-button>
                <n-button type="primary" style="flex: 1" :loading="regLoading" @click="submitSignup">完成注册</n-button>
              </n-flex>
            </n-form>

            <n-alert v-if="regError" type="error" :bordered="false" style="margin-top: 12px">
              {{ regError }}
            </n-alert>
          </n-tab-pane>
        </n-tabs>

        <p class="form-foot">密码只经边缘函数转发给 PikPak 官方接口，不写入任何存储。</p>
      </div>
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
  min-height: 100vh;
  background: var(--app-bg);
}

.brand-panel {
  display: grid;
  grid-template-rows: auto 1fr auto;
  width: 46%;
  max-width: 560px;
  padding: 40px 44px;
  background: #0f1a2e;
  border-right: 1px solid rgba(255, 255, 255, 0.06);
  color: #e8eefb;
}

.brand-top {
  display: flex;
  align-items: center;
  gap: 10px;
}

.brand-mark {
  display: grid;
  place-items: center;
  width: 32px;
  height: 32px;
  border-radius: 9px;
  background: #2f6fed;
  color: #fff;
}

.brand-word {
  font-size: 16px;
  font-weight: 600;
  letter-spacing: -0.01em;
}

.brand-word em {
  font-style: normal;
  font-weight: 500;
  font-size: 11px;
  letter-spacing: 0.06em;
  color: #8fa3c7;
  margin-left: 5px;
}

.brand-body {
  align-self: center;
  padding: 24px 0;
}

.brand-title {
  margin: 0 0 18px;
  font-size: 30px;
  line-height: 1.32;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: #f3f7ff;
}

.brand-desc {
  margin: 0 0 26px;
  max-width: 360px;
  font-size: 13.5px;
  line-height: 1.9;
  color: #9db0cf;
}

.brand-list {
  margin: 0;
  padding: 0;
  list-style: none;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.brand-list li {
  position: relative;
  padding-left: 16px;
  font-size: 12.5px;
  line-height: 1.6;
  color: #8fa3c7;
}

.brand-list li::before {
  content: '';
  position: absolute;
  left: 2px;
  top: 7px;
  width: 4px;
  height: 4px;
  border-radius: 50%;
  background: #4c8dff;
}

.brand-foot {
  font-size: 11.5px;
  letter-spacing: 0.02em;
  color: #6d7f9e;
}

.form-panel {
  flex: 1;
  display: flex;
  align-items: center;
  justify-content: center;
  padding: 40px 24px;
}

.form-box {
  width: 356px;
  max-width: 100%;
}

.form-head {
  margin-bottom: 18px;
}

.form-title {
  margin: 0;
  font-size: 22px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--app-text);
}

.form-sub {
  margin: 6px 0 0;
  font-size: 13px;
  color: var(--app-text-3);
}

.form-foot {
  margin: 20px 0 0;
  padding-top: 16px;
  border-top: 1px solid var(--app-border-soft);
  font-size: 12px;
  line-height: 1.7;
  color: var(--app-text-3);
}

html[data-theme='dark'] .brand-panel {
  background: #0b1424;
}

@media (max-width: 900px) {
  .brand-panel {
    display: none;
  }
}
</style>
