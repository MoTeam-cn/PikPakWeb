<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NAlert,
  NButton,
  NRadioButton,
  NRadioGroup,
  NSwitch,
  NTag,
  NText,
  useDialog,
  useMessage,
} from 'naive-ui';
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
  <div class="settings-page">
    <div class="settings-surface">
      <section class="section">
        <header class="section-head">
          <h3 class="section-title">外观</h3>
          <p class="section-desc">界面配色，偏好保存在本机</p>
        </header>
        <div class="field">
          <span class="field-label">主题</span>
          <div class="field-control">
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
          <h3 class="section-title">播放与下载</h3>
          <p class="section-desc">决定媒体直链是否经过边缘节点</p>
        </header>
        <div class="field">
          <span class="field-label">代理直链</span>
          <div class="field-control">
            <n-switch v-model:value="ui.proxyDownload" size="small" />
            <span class="field-hint">
              开启后播放 / 下载经 /api/stream 转发，可绕开 CORS 与来源校验；关闭则直接使用上游直链。
            </span>
          </div>
        </div>
      </section>

      <section class="section">
        <header class="section-head">
          <h3 class="section-title">边缘接口</h3>
          <p class="section-desc">当前部署的健康状态与会话令牌</p>
        </header>

        <div class="field">
          <span class="field-label">服务状态</span>
          <div class="field-control">
            <n-tag v-if="healthInfo" type="success" size="small" :bordered="false">
              {{ healthInfo.service }} v{{ healthInfo.version }}
            </n-tag>
            <n-tag v-else-if="healthError" type="error" size="small" :bordered="false">{{ healthError }}</n-tag>
            <n-tag v-else size="small" :bordered="false">检测中</n-tag>
          </div>
        </div>

        <div class="field">
          <span class="field-label">直链代理</span>
          <div class="field-control">
            <n-tag :type="healthInfo?.proxy_download ? 'success' : 'warning'" size="small" :bordered="false">
              {{ healthInfo?.proxy_download ? '已启用' : '已停用' }}
            </n-tag>
          </div>
        </div>

        <div class="field">
          <span class="field-label">上游代理</span>
          <div class="field-control">
            <n-tag :type="healthInfo?.upstream_proxy ? 'success' : 'default'" size="small" :bordered="false">
              {{ healthInfo?.upstream_proxy ? '已启用（PIKPAK_PROXY）' : '直连' }}
            </n-tag>
          </div>
        </div>

        <div class="field">
          <span class="field-label">访问令牌</span>
          <div class="field-control">
            <span class="mono">{{ tokenPreview }}</span>
            <span class="field-hint">到期 {{ expiry }}</span>
          </div>
        </div>
      </section>

      <section class="section">
        <header class="section-head">
          <h3 class="section-title">环境诊断</h3>
          <p class="section-desc">检查上游出口地区与登录请求形态</p>
          <n-button size="small" secondary :loading="diagnosing" @click="runDiagnose">运行诊断</n-button>
        </header>

        <div class="field">
          <span class="field-label">上游出口地区</span>
          <div class="field-control">
            <n-tag v-if="diagnose" :type="diagnose.country_code === 'CN' ? 'error' : 'success'" size="small" :bordered="false">
              {{ diagnose.country_code || '未受限' }}
            </n-tag>
            <n-text v-else depth="3" class="field-hint">未运行</n-text>
          </div>
        </div>

        <div class="field">
          <span class="field-label">人工人机校验</span>
          <div class="field-control">
            <n-tag v-if="diagnose" :type="diagnose.human_captcha_required ? 'warning' : 'success'" size="small" :bordered="false">
              {{ diagnose.human_captcha_required ? '上游要求人工过校验' : '不需要' }}
            </n-tag>
            <n-text v-else depth="3" class="field-hint">—</n-text>
          </div>
        </div>

        <div class="field">
          <span class="field-label">登录请求形态</span>
          <div class="field-control">
            <span v-if="diagnose" class="field-text">
              {{ diagnose.auth_mode === 'strict' ? 'strict（alist 形态）' : 'legacy（PikPakWeb 原样）' }}
            </span>
            <n-text v-else depth="3" class="field-hint">—</n-text>
          </div>
        </div>

        <n-alert v-if="diagnose" type="default" :bordered="false" class="diagnose-note">
          {{ diagnose.note }}
        </n-alert>
        <p v-else class="section-note">
          诊断只调用一次 captcha init，不涉及账号数据。PikPak 对部分地区的登录请求会直接返回
          invalid_grant: AccessProhibited，这种情况需要更换出口（部署到境外边缘节点或配置 PIKPAK_PROXY）。
        </p>
      </section>

      <section class="section section--danger">
        <header class="section-head">
          <h3 class="section-title section-title--danger">危险操作</h3>
          <p class="section-desc">清除本机保存的登录令牌与界面偏好，不影响 PikPak 账号数据</p>
        </header>
        <div class="field">
          <span class="field-label">本地数据</span>
          <div class="field-control">
            <n-button size="small" type="error" secondary @click="clearLocal">清除本地数据</n-button>
          </div>
        </div>
      </section>
    </div>
  </div>
</template>

<style scoped lang="scss">
.settings-page {
  max-width: 800px;
}

.settings-surface {
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: 10px;
  box-shadow: var(--app-shadow-sm);
  padding: 4px 20px;
}

.section {
  padding: 18px 0 16px;

  & + .section {
    border-top: 1px solid var(--app-border-soft);
  }
}

.section-head {
  display: flex;
  align-items: baseline;
  gap: 10px;
  flex-wrap: wrap;
  margin-bottom: 6px;
}

.section-head > .n-button {
  margin-left: auto;
  align-self: center;
}

.section-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--app-text);
}

.section-title--danger {
  color: #e5484d;
}

.section-desc {
  margin: 0;
  font-size: 12px;
  color: var(--app-text-3);
}

.section-note {
  margin: 8px 0 0;
  font-size: 12px;
  line-height: 1.8;
  color: var(--app-text-3);
}

.field {
  display: flex;
  align-items: flex-start;
  gap: 16px;
  padding: 7px 0;
}

.field-label {
  width: 112px;
  flex: none;
  padding-top: 4px;
  font-size: 12.5px;
  color: var(--app-text-2);
}

.field-control {
  display: flex;
  align-items: center;
  gap: 10px;
  flex-wrap: wrap;
  min-height: 26px;
}

.field-text {
  font-size: 13px;
  color: var(--app-text);
}

.field-hint {
  font-size: 12px;
  color: var(--app-text-3);
  line-height: 1.6;
}

.mono {
  font-family: ui-monospace, SFMono-Regular, Menlo, Consolas, monospace;
  font-size: 12px;
  color: var(--app-text-2);
}

.diagnose-note {
  margin-top: 8px;
}

@media (max-width: 720px) {
  .field {
    flex-direction: column;
    gap: 6px;
  }

  .field-label {
    width: auto;
    padding-top: 0;
  }
}
</style>
