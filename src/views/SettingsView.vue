<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NButton,
  NIcon,
  NRadioButton,
  NRadioGroup,
  NSelect,
  NTag,
  NSwitch,
  useDialog,
  useMessage,
} from 'naive-ui';
import { InformationCircleOutline } from '@vicons/ionicons5';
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

const viewOptions = [
  { label: '列表', value: 'list' },
  { label: '网格', value: 'grid' },
];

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
  <div class="page">
    <div class="card pe-panel">
      <div class="card-title">外观</div>
      <div class="row">
        <span>主题</span>
        <n-radio-group :value="ui.theme" @update:value="setTheme">
          <n-radio-button value="light">浅色</n-radio-button>
          <n-radio-button value="dark">深色</n-radio-button>
          <n-radio-button value="system">跟随系统</n-radio-button>
        </n-radio-group>
      </div>
      <div class="row">
        <span>默认视图</span>
        <n-select v-model:value="ui.view" :options="viewOptions" style="width: 140px" />
      </div>
      <div class="row">
        <span>侧边栏折叠</span>
        <n-switch v-model:value="ui.collapsed" />
      </div>
    </div>

    <div class="card pe-panel">
      <div class="card-title">播放与下载</div>
      <div class="row">
        <div>
          <div>通过边缘节点代理直链</div>
          <div class="pe-muted">开启后播放 / 下载经 /api/stream 转发，可绕开 CORS 与来源校验；关闭则直接用上游直链。</div>
        </div>
        <n-switch v-model:value="ui.proxyDownload" />
      </div>
    </div>

    <div class="card pe-panel">
      <div class="card-title">边缘接口</div>
      <div class="row">
        <span>服务状态</span>
        <n-tag v-if="healthInfo" type="success" :bordered="false">{{ healthInfo.service }} v{{ healthInfo.version }}</n-tag>
        <n-tag v-else-if="healthError" type="error" :bordered="false">{{ healthError }}</n-tag>
        <n-tag v-else :bordered="false">检测中…</n-tag>
      </div>
      <div class="row">
        <span>直链代理</span>
        <n-tag :type="healthInfo?.proxy_download ? 'success' : 'warning'" :bordered="false">
          {{ healthInfo?.proxy_download ? '已启用' : '已停用' }}
        </n-tag>
      </div>
      <div class="row">
        <span>上游代理</span>
        <n-tag :type="healthInfo?.upstream_proxy ? 'success' : 'default'" :bordered="false">
          {{ healthInfo?.upstream_proxy ? '已启用（PIKPAK_PROXY）' : '直连' }}
        </n-tag>
      </div>
      <div class="row">
        <span>访问令牌</span>
        <span class="pe-mono pe-muted">{{ tokenPreview }}</span>
      </div>
      <div class="row">
        <span>令牌到期</span>
        <span class="pe-muted">{{ expiry }}</span>
      </div>
      <div class="row">
        <span>危险操作</span>
        <n-button size="small" type="error" secondary @click="clearLocal">清除本地数据</n-button>
      </div>
    </div>

    <div class="card pe-panel">
      <div class="card-title">
        <span>环境诊断</span>
        <n-button size="tiny" secondary :loading="diagnosing" @click="runDiagnose">运行诊断</n-button>
      </div>
      <div class="row">
        <span>上游出口地区</span>
        <n-tag v-if="diagnose" :type="diagnose.country_code === 'CN' ? 'error' : 'success'" :bordered="false">
          {{ diagnose.country_code || '未受限（未要求人工校验）' }}
        </n-tag>
        <n-tag v-else :bordered="false">未运行</n-tag>
      </div>
      <div class="row">
        <span>人工人机校验</span>
        <n-tag v-if="diagnose" :type="diagnose.human_captcha_required ? 'warning' : 'success'" :bordered="false">
          {{ diagnose.human_captcha_required ? '上游要求人工过校验' : '不需要' }}
        </n-tag>
        <span v-else class="pe-muted">—</span>
      </div>
      <div class="row">
        <span>登录请求形态</span>
        <n-tag v-if="diagnose" :bordered="false">{{ diagnose.auth_mode === 'strict' ? 'strict（alist 形态）' : 'legacy（PikPakWeb 原样）' }}</n-tag>
        <span v-else class="pe-muted">—</span>
      </div>
      <p v-if="diagnose" class="pe-muted about">{{ diagnose.note }}</p>
      <p v-else class="pe-muted about">
        诊断只调用一次 captcha init，不涉及账号数据。它会告诉你上游把当前出口 IP 判成哪个地区——
        PikPak 对部分地区的登录请求会直接返回 <code>invalid_grant: AccessProhibited</code>，
        这种情况和请求体写法无关，换出口（部署到边缘节点或用 <code>PIKPAK_PROXY</code>）才能解决。
      </p>
    </div>

    <div class="card pe-panel">
      <div class="card-title">
        <span><n-icon size="16" style="vertical-align: -3px"><information-circle-outline /></n-icon> 关于</span>
      </div>
      <p class="pe-muted about">
        PikPak Edge 是把 PikPakWeb（PHP 版）的第三方 PikPak 接口请求逻辑移植到边缘运行时的站点平台：
        前端为自写的 Vue 3 + Naive UI 单页应用，后端是一份平台无关的边缘函数（Cloudflare Pages Functions 与
        EdgeOne Makers Cloud Functions 共用同一份 handler）。
      </p>
      <p class="pe-muted about">
        本平台只做接口转发，不存储账号数据；PikPak 服务条款与地区可用性由上游决定，请自行评估使用风险。
      </p>
    </div>
  </div>
</template>

<style scoped lang="scss">
.page {
  height: 100%;
  overflow: auto;
  display: flex;
  flex-direction: column;
  gap: 12px;
}

.card {
  padding: 16px;
}

.card-title {
  font-weight: 600;
  font-size: 14px;
  margin-bottom: 8px;
}

.row {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  padding: 10px 0;
  border-top: 1px solid var(--pe-border);
  font-size: 13px;
}

.row:first-of-type {
  border-top: 0;
}

.about {
  line-height: 1.8;
  margin: 6px 0;
}
</style>
