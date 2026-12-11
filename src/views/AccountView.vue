<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NButton,
  NCard,
  NDescriptions,
  NDescriptionsItem,
  NIcon,
  NInput,
  NProgress,
  NSkeleton,
  NTag,
  useMessage,
} from 'naive-ui';
import { RefreshOutline } from '@vicons/ionicons5';
import { api } from '@/api/client';
import { useSessionStore } from '@/stores/session';
import { formatBytes, formatDate } from '@/utils/format';

const session = useSessionStore();
const message = useMessage();

const code = ref('');
const activating = ref(false);
const refreshing = ref(false);
const inviteLoading = ref(false);
const inviteLoaded = ref(false);

const quotaPercent = computed(() => {
  const quota = session.quota;
  if (!quota) return 0;
  const limit = Number(quota.limit);
  if (!limit) return 0;
  return Math.min(100, Math.round((Number(quota.usage) / limit) * 100));
});

const vipLabel = computed(() => {
  const vip = session.vip;
  if (!vip) return '未知';
  return vip.status === 'NON_VIP' || !vip.status ? '普通用户' : 'VIP 会员';
});

const vipExpiry = computed(() => {
  const raw = session.vip?.expire || '';
  return raw ? formatDate(new Date(raw).toISOString()) : '—';
});

const sessionExpiry = computed(() =>
  session.session ? formatDate(new Date(session.session.expires_at).toISOString()) : '—',
);

const usageText = computed(() => {
  const quota = session.quota;
  if (!quota) return '—';
  return formatBytes(quota.usage) + ' / ' + formatBytes(quota.limit);
});

const trashText = computed(() => {
  const quota = session.quota;
  if (!quota?.usage_in_trash) return '—';
  return formatBytes(quota.usage_in_trash);
});

const inviteCode = computed(() => String(session.invite?.invite_code ?? session.invite?.code ?? ''));
const inviteDays = computed(() => Number(session.invite?.add_days ?? session.invite?.total_days ?? 0));
const inviteCount = computed(() => Number(session.invite?.invited_count ?? 0));

async function refresh() {
  refreshing.value = true;
  try {
    await session.refreshAccount();
    message.success('账号信息已刷新');
  } finally {
    refreshing.value = false;
  }
}

async function activate() {
  const value = code.value.trim();
  if (!value) {
    message.warning('请输入会员兑换码');
    return;
  }
  activating.value = true;
  try {
    await api.activate(value);
    message.success('兑换成功');
    code.value = '';
    await session.refreshAccount();
  } catch (err) {
    message.error(err instanceof Error ? err.message : '兑换失败');
  } finally {
    activating.value = false;
  }
}

async function loadInvite() {
  inviteLoading.value = true;
  try {
    await session.loadInvite();
    inviteLoaded.value = true;
  } catch (err) {
    message.error(err instanceof Error ? err.message : '邀请信息读取失败');
  } finally {
    inviteLoading.value = false;
  }
}

onMounted(() => {
  if (!session.quota) void session.refreshAccount();
});
</script>

<template>
  <div class="page">
    <div class="path-row">
      <span class="page-title">账号</span>
      <span class="faint">资料、存储与会员状态</span>
      <span class="grow" />
      <n-button quaternary circle size="small" :disabled="refreshing" aria-label="刷新账号信息" @click="refresh">
        <template #icon><n-icon :class="{ spin: refreshing }"><refresh-outline /></n-icon></template>
      </n-button>
    </div>

    <div class="account-grid">
      <div class="stack">
        <n-card size="small" title="资料">
          <template #header-extra>
            <n-tag :type="session.isVip ? 'warning' : 'default'" size="tiny" :bordered="false">{{ vipLabel }}</n-tag>
          </template>

          <n-descriptions :column="2" label-placement="left" size="small" class="desc">
            <n-descriptions-item label="昵称">{{ session.displayName }}</n-descriptions-item>
            <n-descriptions-item label="邮箱">{{ session.user?.email || '—' }}</n-descriptions-item>
            <n-descriptions-item label="账号等级">{{ session.user?.level || '—' }}</n-descriptions-item>
            <n-descriptions-item label="会员到期">{{ session.isVip ? vipExpiry : '—' }}</n-descriptions-item>
            <n-descriptions-item label="登录令牌" :span="2">
              <span class="mono faint">{{ session.session?.access_token ? session.session.access_token.slice(0, 10) + '…' : '—' }}</span>
              <span class="faint"> · 到期 {{ sessionExpiry }}</span>
            </n-descriptions-item>
          </n-descriptions>
        </n-card>

        <n-card size="small" title="邀请">
          <template #header-extra>
            <n-button size="tiny" quaternary :disabled="inviteLoading" @click="loadInvite">
              {{ inviteLoaded ? '刷新' : '读取邀请信息' }}
            </n-button>
          </template>

          <n-skeleton v-if="inviteLoading && !inviteLoaded" text :repeat="1" />
          <p v-else-if="inviteLoaded && session.invite" class="invite-line">
            <span>邀请码 <span class="mono invite-code">{{ inviteCode || '—' }}</span></span>
            <span class="sep">·</span>
            <span>已邀请 <span class="mono">{{ inviteCount }}</span> 人</span>
            <span class="sep">·</span>
            <span>已获得 <span class="mono">{{ inviteDays }}</span> 天</span>
          </p>
          <p v-else class="empty-hint">邀请码与奖励数据按需读取，不占用页面首屏请求。</p>
        </n-card>
      </div>

      <div class="stack">
        <n-card size="small" title="存储空间">
          <template #header-extra>
            <span class="mono faint">{{ quotaPercent }}%</span>
          </template>

          <div class="quota-line">
            <span class="mono usage">{{ usageText }}</span>
          </div>
          <n-progress
            type="line"
            :percentage="quotaPercent"
            :height="6"
            :border-radius="3"
            :show-indicator="false"
            class="quota-bar"
          />
          <div class="quota-meta">
            <span>回收站占用 <span class="mono">{{ trashText }}</span></span>
            <span>剩余 <span class="mono">{{ session.quota ? formatBytes(Number(session.quota.limit) - Number(session.quota.usage)) : '—' }}</span></span>
          </div>
        </n-card>

        <n-card size="small" title="兑换会员">
          <div class="redeem">
            <n-input v-model:value="code" placeholder="输入兑换码" size="small" @keyup.enter="activate" />
            <n-button size="small" type="primary" :loading="activating" @click="activate">兑换</n-button>
          </div>
          <p class="empty-hint">兑换成功后会员状态会立即刷新。</p>
        </n-card>
      </div>
    </div>
  </div>
</template>

<style scoped lang="scss">
.path-row {
  display: flex;
  align-items: center;
  gap: 10px;
  min-height: 30px;
  flex-wrap: wrap;
}

.page-title {
  font-size: 14px;
  font-weight: 600;
}

.faint {
  font-size: 11.5px;
}

.account-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 14px;
  align-items: start;
}

.desc :deep(.n-descriptions-table-content) {
  font-size: 12.5px;
}

.usage {
  font-size: 15px;
  color: var(--app-text);
}

.quota-bar {
  margin: 10px 0 8px;
}

.quota-meta {
  display: flex;
  justify-content: space-between;
  gap: 10px;
  font-size: 11.5px;
  color: var(--app-text-3);
}

.redeem {
  display: flex;
  gap: 8px;
}

.redeem :deep(.n-input) {
  flex: 1;
}

.invite-line {
  display: flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 8px;
  margin: 4px 0 0;
  font-size: 12.5px;
  color: var(--app-text-2);
}

.invite-code {
  font-size: 12px;
  color: var(--app-text);
  letter-spacing: 0.02em;
}

.sep {
  color: var(--app-text-3);
  opacity: 0.6;
}

.empty-hint {
  margin: 8px 0 0;
  font-size: 11.5px;
  line-height: 1.6;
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

@media (max-width: 900px) {
  .account-grid {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
