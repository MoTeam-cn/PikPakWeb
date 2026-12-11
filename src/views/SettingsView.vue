<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NAlert,
  NButton,
  NIcon,
  NRadioButton,
  NRadioGroup,
  NSwitch,
  NTag,
  useDialog,
  useMessage,
} from 'naive-ui';
import { RefreshOutline } from '@vicons/ionicons5';
import { api, health } from '@/api/client';
import type { DiagnoseResult } from '@/api/types';
import { useSessionStore } from '@/stores/session';
import { useUiStore } from '@/stores/ui';
import type { ThemeMode } from '@/stores/ui';
import { formatDate } from '@/utils/format';

const ui = useUiStore();
const session = useSessionStore();
const message = useMessage();
const dialog = useDialog();

const healthInfo = ref<{
  service: string;
  version: string;
  proxy_download: boolean;
  upstream_proxy?: boolean;
  auth_mode?: string;
} | null>(null);
const healthError = ref('');
const diagnose = ref<DiagnoseResult | null>(null);
const diagnosing = ref(false);

async function runDiagnose() {
  diagnosing.value = true;
  try {
    diagnose.value = await api.diagnose();
  } catch (err) {
    message.error(err instanceof Error ? err.message : '诊断失败');
  } finally {
    diagnosing.value = false;
  }
}

const expiry = computed(() =>
  session.session ? formatDate(new Date(session.session.expires_at).toISOString()) : '—',
);

const tokenPreview = computed(() => {
  const token = session.session?.access_token || '';
  return token ? token.slice(0, 10) + '…' + token.slice(-6) : '—';
});

function setTheme(value: ThemeMode) {
  ui.theme = value;
}

function clearLocal() {
  dialog.warning({
    title: '清除本地数据',
    content: '将清除本机保存的登录令牌与界面偏好，确定继续吗？',
    positiveText: '清除',
    negativeText: '取消',
    onPositiveClick: () => {
      localStorage.clear();
      session.logout();
      message.success('已清除本地数据，请重新登录');
      location.assign('/login');
    },
  });
}

onMounted(async () => {
  try {
    healthInfo.value = await health();
  } catch (err) {
    healthError.value = err instanceof Error ? err.message : '健康检查失败';
  }
});
</script>

<template>
  <div class="page settings-page">
    <div class="page-head">
      <span class="page-title">设置</span>
      <span class="page-sub">界面偏好与边缘接口状态</span>
    </div>

    <div class="settings">
      <section class="section">
        <header class="section-head">
          <h3>外观</h3>
          <span class="section-desc">主题偏好保存在本机</span>
        </header>
        <div class="setting-row">
          <span class="row-label">主题</span>
          <div class="row-value row-value--tag">
            <n-radio-group :value="ui.theme" size="small" @update:value="setTheme">
              <n-radio-button value="light">浅色</n-radio-button>
              <n-radio-button value="dark">深色</n-radio-button>
              <n-radio-button value="system">跟随系统</n-radio-button>
            </n-radio-group>
          </div>
        </div>
      </section>

      <section class="section">
        <header class="section-head">
          <h3>播放与下载</h3>
          <span class="section-desc">决定播放、预览与下载走哪条链路</span>
        </header>
        <div class="setting-row">
          <span class="row-label">代理直链</span>
          <div class="row-value row-value--tag">
            <n-switch v-model:value="ui.proxyDownload" size="small" />
          </div>
        </div>
        <p class="row-desc">开启后视频、音频、图片、PDF、文档预览与下载都经 /api/stream 转发，可绕开 CORS 与上游来源校验；关闭则直接使用上游直链。下载弹窗里仍可临时切到域名直链或 IP 直链。</p>
      </section>

      <section class="section">
        <header class="section-head">
          <h3>边缘接口</h3>
          <span class="section-desc">当前部署的健康状态与会话令牌</span>
        </header>

        <div class="setting-row">
          <span class="row-label">服务状态</span>
          <div class="row-value row-value--tag">
            <n-tag v-if="healthInfo" type="success" size="tiny" :bordered="false">
              {{ healthInfo.service }} v{{ healthInfo.version }}
            </n-tag>
            <n-tag v-else-if="healthError" type="error" size="tiny" :bordered="false">{{ healthError }}</n-tag>
            <n-tag v-else size="tiny" :bordered="false">检测中</n-tag>
          </div>
        </div>

        <div class="setting-row">
          <span class="row-label">直链代理</span>
          <div class="row-value row-value--tag">
            <n-tag :type="healthInfo?.proxy_download ? 'success' : 'warning'" size="tiny" :bordered="false">
              {{ healthInfo?.proxy_download ? '已启用' : '已停用' }}
            </n-tag>
          </div>
        </div>

        <div class="setting-row">
          <span class="row-label">上游代理</span>
          <div class="row-value row-value--tag">
            <n-tag :type="healthInfo?.upstream_proxy ? 'success' : 'default'" size="tiny" :bordered="false">
              {{ healthInfo?.upstream_proxy ? '已启用（PIKPAK_PROXY）' : '直连' }}
            </n-tag>
          </div>
        </div>

        <div class="setting-row">
          <span class="row-label">访问令牌</span>
          <div class="row-value row-value--tag">
            <span class="row-hint">到期 {{ expiry }}</span>
            <span class="mono">{{ tokenPreview }}</span>
          </div>
        </div>
      </section>

      <section class="section">
        <header class="section-head">
          <h3>环境诊断</h3>
          <span class="section-desc">检查上游出口地区与登录请求形态</span>
          <n-button size="tiny" quaternary :disabled="diagnosing" @click="runDiagnose">
            <template #icon><n-icon :class="{ spin: diagnosing }"><refresh-outline /></n-icon></template>
            运行诊断
          </n-button>
        </header>

        <div class="setting-row">
          <span class="row-label">上游出口地区</span>
          <div class="row-value row-value--tag">
            <n-tag v-if="diagnose" :type="diagnose.country_code === 'CN' ? 'error' : 'success'" size="tiny" :bordered="false">
              {{ diagnose.country_code || '未受限' }}
            </n-tag>
            <span v-else class="row-hint">未运行</span>
          </div>
        </div>

        <div class="setting-row">
          <span class="row-label">人工人机校验</span>
          <div class="row-value row-value--tag">
            <n-tag v-if="diagnose" :type="diagnose.human_captcha_required ? 'warning' : 'success'" size="tiny" :bordered="false">
              {{ diagnose.human_captcha_required ? '上游要求人工过校验' : '不需要' }}
            </n-tag>
            <span v-else class="row-hint">—</span>
          </div>
        </div>

        <div class="setting-row">
          <span class="row-label">登录请求形态</span>
          <div class="row-value row-value--tag">
            <span v-if="diagnose">
              {{ diagnose.auth_mode === 'strict' ? 'strict（alist 形态）' : 'legacy（PikPakWeb 原样）' }}
            </span>
            <span v-else class="row-hint">—</span>
          </div>
        </div>

        <n-alert v-if="diagnose" type="default" :bordered="false" class="diagnose-note">{{ diagnose.note }}</n-alert>
        <p v-else class="section-note">
          诊断只调用一次 captcha init，不涉及账号数据。PikPak 对部分地区的登录请求会直接返回
          invalid_grant: AccessProhibited，这种情况需要更换出口（部署到境外边缘节点或配置 PIKPAK_PROXY）。
        </p>
      </section>

      <section class="section section--danger">
        <header class="section-head">
          <h3>危险操作</h3>
          <span class="section-desc">清除本机保存的登录令牌与界面偏好，不影响 PikPak 账号数据</span>
        </header>
        <div class="setting-row">
          <span class="row-label">本地数据</span>
          <div class="row-value row-value--tag">
            <n-button size="tiny" type="error" quaternary @click="clearLocal">清除本地数据</n-button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped lang="scss">
.page-title {
  font-size: 14px;
  font-weight: 600;
}

.page-sub {
  font-size: 11.5px;
  color: var(--app-text-3);
}

.settings {
  width: 100%;
}

/* 设置不用「一张大卡包所有行」，改成整页宽的发丝线分区 */
.section {
  padding: 16px 0 18px;
  border-bottom: 1px solid var(--app-border-soft);
}

.section:last-child {
  border-bottom: none;
}

/* 分隔线通栏，行内容限制在可读宽度内 */
.section > * {
  max-width: 1120px;
}

.section-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  margin-bottom: 12px;
  flex-wrap: wrap;
}

.section-head h3 {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--app-text);
}

.section-desc {
  font-size: 11.5px;
  color: var(--app-text-3);
}

.section-head :deep(.n-button) {
  margin-left: auto;
}

.setting-row {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 6px 0;
  min-height: 30px;
}

.row-label {
  flex: 0 0 112px;
  font-size: 12.5px;
  color: var(--app-text-3);
  line-height: 30px;
}

.row-value {
  flex: 1 1 auto;
  min-width: 0;
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  font-size: 12.5px;
  line-height: 30px;
}

.row-value--tag {
  justify-content: flex-end;
}

.row-desc {
  margin: 0 0 0 112px;
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--app-text-3);
}

.row-hint {
  font-size: 11.5px;
  line-height: 1.6;
  color: var(--app-text-3);
}

.diagnose-note {
  margin-top: 10px;
  font-size: 12px;
}

.section-note {
  margin: 10px 0 0;
  font-size: 11.5px;
  line-height: 1.7;
  color: var(--app-text-3);
}

.spin {
  animation: spin 0.9s linear infinite;
}

@keyframes spin {
  to {
    transform: rotate(360deg);
  }
}

@media (max-width: 720px) {
  .setting-row {
    flex-direction: column;
    gap: 6px;
  }

  .row-label {
    flex: none;
    line-height: 1.6;
  }

  .row-value {
    line-height: 1.6;
  }
}
</style>
