<script setup lang="ts">
import { computed, nextTick, onMounted, ref } from 'vue';
import { useRoute } from 'vue-router';
import {
  NAlert,
  NButton,
  NIcon,
  NInput,
  NInputNumber,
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
import type { DownloaderKey, ThemeMode } from '@/stores/ui';
import { formatDate } from '@/utils/format';
import { testDownloader, threadCountOf } from '@/utils/downloaders';

const ui = useUiStore();
const session = useSessionStore();
const route = useRoute();
const message = useMessage();
const dialog = useDialog();

interface TestState {
  loading: boolean;
  ok: boolean;
  message: string;
}

const testState = ref<Record<DownloaderKey, TestState>>({
  gopeed: { loading: false, ok: false, message: '' },
  aria2: { loading: false, ok: false, message: '' },
  motrix: { loading: false, ok: false, message: '' },
});

function downloaderConfig(key: DownloaderKey) {
  const config = ui.downloaders;
  if (key === 'gopeed') return { url: config.gopeedUrl, token: config.gopeedToken, dir: config.gopeedDir };
  if (key === 'aria2') return { url: config.aria2Url, token: config.aria2Secret, dir: config.aria2Dir };
  return { url: config.motrixUrl, token: config.motrixSecret, dir: config.motrixDir };
}

function onThreads(value: number | null) {
  ui.downloaders.threads = threadCountOf(value);
}

function onUserAgent(value: string) {
  ui.downloaders.userAgent = value;
}

async function testOne(key: DownloaderKey) {
  const state = testState.value[key];
  state.loading = true;
  state.ok = false;
  state.message = '';
  try {
    state.message = await testDownloader(key, downloaderConfig(key));
    state.ok = true;
  } catch (err) {
    state.message = err instanceof Error ? err.message : String(err);
  } finally {
    state.loading = false;
  }
}

const healthInfo = ref<{
  service: string;
  version: string;
  proxy_download: boolean;
  upstream_proxy?: boolean;
  auth_mode?: string;
  user_agent?: string;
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
  if (route.query.focus === 'downloaders') {
    await nextTick();
    document.getElementById('downloaders')?.scrollIntoView({ behavior: 'smooth', block: 'start' });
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

      <section id="downloaders" class="section">
        <header class="section-head">
          <h3>下载器</h3>
          <span class="section-desc">批量发送直链到下载器（本机、局域网或公网地址均可）；浏览器直接调用它们的 HTTP 接口，不经过本站服务器</span>
          <n-button size="tiny" quaternary @click="ui.resetDownloaders()">恢复默认地址</n-button>
        </header>

        <div class="dl-setting">
          <div class="dl-setting-head">
            <span class="dl-name">Gopeed</span>
            <span class="dl-hint">在 Gopeed「设置 → 高级 → API」开启接口并设置令牌；默认 127.0.0.1:9999</span>
          </div>
          <div class="dl-fields">
            <n-input v-model:value="ui.downloaders.gopeedUrl" size="small" placeholder="http://127.0.0.1:9999" class="dl-input-url" />
            <n-input
              v-model:value="ui.downloaders.gopeedToken"
              size="small"
              type="password"
              show-password-on="click"
              placeholder="API Token（可留空）"
              class="dl-input-token"
            />
            <n-input
              v-model:value="ui.downloaders.gopeedDir"
              size="small"
              placeholder="保存根目录（可选；留空自动读取默认下载目录）"
              class="dl-input-dir"
            />
            <n-button size="small" :loading="testState.gopeed.loading" @click="testOne('gopeed')">测试连接</n-button>
          </div>
          <p v-if="testState.gopeed.message" class="dl-result" :class="testState.gopeed.ok ? 'is-ok' : 'is-bad'">
            {{ testState.gopeed.message }}
          </p>
        </div>

        <div class="dl-setting">
          <div class="dl-setting-head">
            <span class="dl-name">aria2</span>
            <span class="dl-hint">需以 --enable-rpc --rpc-allow-origin-all=true 启动；设了 --rpc-secret 就把同一个值填到右边</span>
          </div>
          <div class="dl-fields">
            <n-input v-model:value="ui.downloaders.aria2Url" size="small" placeholder="http://127.0.0.1:6800/jsonrpc" class="dl-input-url" />
            <n-input
              v-model:value="ui.downloaders.aria2Secret"
              size="small"
              type="password"
              show-password-on="click"
              placeholder="RPC 密钥 / secret（可留空）"
              class="dl-input-token"
            />
            <n-input v-model:value="ui.downloaders.aria2Dir" size="small" placeholder="保存根目录 / dir（可选）" class="dl-input-dir" />
            <n-button size="small" :loading="testState.aria2.loading" @click="testOne('aria2')">测试连接</n-button>
          </div>
          <p v-if="testState.aria2.message" class="dl-result" :class="testState.aria2.ok ? 'is-ok' : 'is-bad'">
            {{ testState.aria2.message }}
          </p>
        </div>

        <div class="dl-setting">
          <div class="dl-setting-head">
            <span class="dl-name">Motrix</span>
            <span class="dl-hint">Motrix 内置 aria2 RPC，默认端口 16800；在「设置 → 高级设置 → RPC」复制随机生成的 RPC 密钥填到右边</span>
          </div>
          <div class="dl-fields">
            <n-input v-model:value="ui.downloaders.motrixUrl" size="small" placeholder="http://127.0.0.1:16800/jsonrpc" class="dl-input-url" />
            <n-input
              v-model:value="ui.downloaders.motrixSecret"
              size="small"
              type="password"
              show-password-on="click"
              placeholder="RPC 密钥 / secret（可留空）"
              class="dl-input-token"
            />
            <n-input v-model:value="ui.downloaders.motrixDir" size="small" placeholder="保存根目录 / dir（可选）" class="dl-input-dir" />
            <n-button size="small" :loading="testState.motrix.loading" @click="testOne('motrix')">测试连接</n-button>
          </div>
          <p v-if="testState.motrix.message" class="dl-result" :class="testState.motrix.ok ? 'is-ok' : 'is-bad'">
            {{ testState.motrix.message }}
          </p>
        </div>

        <div class="dl-setting">
          <div class="dl-setting-head">
            <span class="dl-name">发送选项</span>
            <span class="dl-hint">下载线程数与下载请求 UA 对所有下载器生效</span>
          </div>
          <div class="dl-fields">
            <label class="dl-inline">
              <span class="dl-inline-label">下载线程数</span>
              <n-input-number
                :value="ui.downloaders.threads"
                size="small"
                :min="1"
                :max="256"
                :step="1"
                class="dl-input-num"
                @update:value="onThreads"
              />
            </label>
            <n-input
              :value="ui.downloaders.userAgent"
              size="small"
              placeholder="下载 User-Agent（留空 = 自动使用本站 PikPak API UA）"
              class="dl-input-ua"
              @update:value="onUserAgent"
            />
          </div>
          <p class="dl-result">
            当前站点 PikPak API UA：{{ healthInfo?.user_agent || '读取中…' }}。留空时发送会自动带上这个 UA（aria2/Motrix 写 user-agent，Gopeed 写 req.extra.header）。
            线程数写入 Gopeed connections、aria2/Motrix split + max-connection-per-server；发送前会先探测下载器支持的参数，不支持的选项自动跳过。
          </p>
        </div>

        <p class="section-note">
          地址与密钥只保存在本机浏览器。地址可以是本机、局域网或公网（例如 NAS 的 Gopeed / aria2）。
          Chrome 142+ 首次从 HTTPS 页面访问本机或局域网接口时会弹出「允许访问本地网络」的提示，请选允许；
          若曾拒绝，请在地址栏左侧的网站设置里允许「本地网络 / Loopback network」。HTTPS 页面访问公网 http 地址会被浏览器拦截。
          aria2 需要 <code>--rpc-allow-origin-all=true</code>；aria2 与 Motrix 不处理 OPTIONS 预检，页面已自动改用
          <code>text/plain</code> 简单请求。Gopeed v2 已内置跨域。批量发送前可先点「测试连接」。
          保存根目录用于「发送时保留目录结构」：Gopeed 留空会自动读取其默认下载目录；aria2 / Motrix 留空则用其默认 dir。
        </p>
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

.section-note code {
  padding: 0 4px;
  border-radius: 4px;
  background: var(--app-hover);
  font-family: var(--font-mono);
  font-size: 11px;
}

.dl-setting {
  padding: 9px 0 10px;
  border-top: 1px solid var(--app-border-soft);
}

.dl-setting:first-of-type {
  border-top: 0;
  padding-top: 0;
}

.dl-setting-head {
  display: flex;
  align-items: baseline;
  flex-wrap: wrap;
  gap: 4px 10px;
  margin-bottom: 7px;
}

.dl-name {
  flex: none;
  font-size: 12.5px;
  font-weight: 600;
  color: var(--app-text);
}

.dl-hint {
  font-size: 11.5px;
  color: var(--app-text-3);
  line-height: 1.6;
}

.dl-fields {
  display: flex;
  align-items: center;
  flex-wrap: wrap;
  gap: 8px;
}

.dl-input-url {
  width: 270px;
  max-width: 100%;
}

.dl-input-token {
  width: 210px;
  max-width: 100%;
}

.dl-input-dir {
  width: 300px;
  max-width: 100%;
}

.dl-inline {
  display: flex;
  align-items: center;
  gap: 6px;
}

.dl-inline-label {
  flex: none;
  font-size: 11.5px;
  color: var(--app-text-3);
}

.dl-input-num {
  width: 110px;
}

.dl-input-ua {
  width: 380px;
  max-width: 100%;
}

.dl-result {
  margin: 6px 0 0;
  font-size: 11.5px;
  line-height: 1.65;
  color: var(--app-text-2);
  word-break: break-word;
}

.dl-result.is-ok {
  color: var(--app-success, #18a058);
}

.dl-result.is-bad {
  color: var(--app-error, #d03050);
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

  .dl-fields {
    flex-direction: column;
    align-items: stretch;
  }

  .dl-input-url,
  .dl-input-token,
  .dl-input-dir,
  .dl-input-ua {
    width: 100%;
  }

  .dl-inline {
    width: 100%;
  }

  .dl-input-num {
    flex: 1 1 auto;
    width: auto;
  }
}
</style>
