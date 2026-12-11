<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NAlert,
  NButton,
  NCard,
  NDescriptions,
  NDescriptionsItem,
  NForm,
  NFormItem,
  NRadioButton,
  NRadioGroup,
  NSpace,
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
  <n-space vertical :size="16">
    <n-card size="small" title="外观">
      <n-form label-placement="left" label-width="160" :show-feedback="false">
        <n-form-item label="主题">
          <n-radio-group :value="ui.theme" @update:value="setTheme">
            <n-radio-button value="light">浅色</n-radio-button>
            <n-radio-button value="dark">深色</n-radio-button>
            <n-radio-button value="system">跟随系统</n-radio-button>
          </n-radio-group>
        </n-form-item>
      </n-form>
    </n-card>

    <n-card size="small" title="播放与下载">
      <n-form label-placement="left" label-width="160" :show-feedback="false">
        <n-form-item label="通过边缘节点代理直链">
          <n-switch v-model:value="ui.proxyDownload" />
        </n-form-item>
      </n-form>
      <n-text depth="3" style="font-size: 12px">
        开启后播放 / 下载经 /api/stream 转发，可绕开 CORS 与来源校验；关闭则直接使用上游直链。
      </n-text>
    </n-card>

    <n-card size="small" title="边缘接口">
      <n-descriptions bordered :column="2" size="small" label-placement="left">
        <n-descriptions-item label="服务状态">
          <n-tag v-if="healthInfo" type="success" size="small" :bordered="false">
            {{ healthInfo.service }} v{{ healthInfo.version }}
          </n-tag>
          <n-tag v-else-if="healthError" type="error" size="small" :bordered="false">{{ healthError }}</n-tag>
          <n-tag v-else size="small" :bordered="false">检测中</n-tag>
        </n-descriptions-item>
        <n-descriptions-item label="直链代理">
          <n-tag :type="healthInfo?.proxy_download ? 'success' : 'warning'" size="small" :bordered="false">
            {{ healthInfo?.proxy_download ? '已启用' : '已停用' }}
          </n-tag>
        </n-descriptions-item>
        <n-descriptions-item label="上游代理">
          <n-tag :type="healthInfo?.upstream_proxy ? 'success' : 'default'" size="small" :bordered="false">
            {{ healthInfo?.upstream_proxy ? '已启用（PIKPAK_PROXY）' : '直连' }}
          </n-tag>
        </n-descriptions-item>
        <n-descriptions-item label="访问令牌">
          <n-text depth="3" style="font-family: ui-monospace, monospace">{{ tokenPreview }}</n-text>
        </n-descriptions-item>
        <n-descriptions-item label="令牌到期">{{ expiry }}</n-descriptions-item>
      </n-descriptions>
    </n-card>

    <n-card size="small" title="环境诊断">
      <template #header-extra>
        <n-button size="small" secondary :loading="diagnosing" @click="runDiagnose">运行诊断</n-button>
      </template>
      <n-descriptions :column="1" size="small" label-placement="left">
        <n-descriptions-item label="上游出口地区">
          <n-tag v-if="diagnose" :type="diagnose.country_code === 'CN' ? 'error' : 'success'" size="small" :bordered="false">
            {{ diagnose.country_code || '未受限' }}
          </n-tag>
          <n-text v-else depth="3">未运行</n-text>
        </n-descriptions-item>
        <n-descriptions-item label="人工人机校验">
          <n-tag v-if="diagnose" :type="diagnose.human_captcha_required ? 'warning' : 'success'" size="small" :bordered="false">
            {{ diagnose.human_captcha_required ? '上游要求人工过校验' : '不需要' }}
          </n-tag>
          <n-text v-else depth="3">—</n-text>
        </n-descriptions-item>
        <n-descriptions-item label="登录请求形态">
          <n-text v-if="diagnose">
            {{ diagnose.auth_mode === 'strict' ? 'strict（alist 形态）' : 'legacy（PikPakWeb 原样）' }}
          </n-text>
          <n-text v-else depth="3">—</n-text>
        </n-descriptions-item>
      </n-descriptions>
      <n-alert v-if="diagnose" type="default" :bordered="false" style="margin-top: 12px">
        {{ diagnose.note }}
      </n-alert>
      <n-text v-else depth="3" style="display: block; margin-top: 8px; font-size: 12px">
        诊断只调用一次 captcha init，不涉及账号数据。PikPak 对部分地区的登录请求会直接返回
        invalid_grant: AccessProhibited，这种情况需要更换出口（部署到境外边缘节点或配置 PIKPAK_PROXY）。
      </n-text>
    </n-card>

    <n-card size="small" title="危险操作">
      <n-form label-placement="left" label-width="160" :show-feedback="false">
        <n-form-item label="清除本地数据">
          <n-button size="small" type="error" secondary @click="clearLocal">清除</n-button>
        </n-form-item>
      </n-form>
      <n-text depth="3" style="font-size: 12px">清除本机保存的登录令牌与界面偏好，不会影响 PikPak 账号数据。</n-text>
    </n-card>
  </n-space>
</template>
