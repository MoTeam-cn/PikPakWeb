<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NButton,
  NCard,
  NDescriptions,
  NDescriptionsItem,
  NIcon,
  NInput,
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
  return raw ? formatDate(new Date(raw).toISOString()).slice(0, 10) : '—';
});

const vipDays = computed(() => {
  const raw = session.vip?.expire;
  if (!raw) return null;
  return Math.max(0, Math.ceil((new Date(raw).getTime() - Date.now()) / 86400000));
});

const sessionExpiry = computed(() =>
  session.session ? formatDate(new Date(session.session.expires_at).toISOString()) : '—',
);

const usageText = computed(() => {
  const quota = session.quota;
  if (!quota) return '—';
  return formatBytes(quota.usage);
});

const limitText = computed(() => {
  const quota = session.quota;
  if (!quota) return '—';
  return formatBytes(quota.limit);
});

const remainText = computed(() => {
  const quota = session.quota;
  if (!quota) return '—';
  return formatBytes(Math.max(0, Number(quota.limit) - Number(quota.usage)));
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
  } catch {
    /* 指标卡缺数据时显示占位，不打断页面 */
  } finally {
    inviteLoading.value = false;
  }
}

onMounted(() => {
  if (!session.quota) void session.refreshAccount();
  if (!session.invite) void loadInvite();
});
</script>

<template>
  <div class="page">
    <div class="page-head">
      <span class="page-title">账号</span>
      <span class="page-sub">资料、存储与会员状态</span>

      <span class="grow" />

      <n-button quaternary circle size="small" :disabled="refreshing" aria-label="刷新账号信息" @click="refresh">
        <template #icon><n-icon :class="{ spin: refreshing }"><refresh-outline /></n-icon></template>
      </n-button>
    </div>

    <div class="kpi-band">
      <div class="kpi">
        <div class="kpi-label">
          <span>存储空间</span>
          <span class="mono faint">{{ quotaPercent }}%</span>
        </div>
        <div class="kpi-value">
          {{ usageText }}<span class="unit">/ {{ limitText }}</span>
        </div>
        <div class="kpi-track"><i :style="{ width: quotaPercent + '%' }" /></div>
        <div class="kpi-foot">
          <span>回收站 {{ trashText }}</span>
          <span>剩余 {{ remainText }}</span>
        </div>
      </div>

      <div class="kpi">
        <div class="kpi-label">
          <span>会员</span>
          <n-tag :type="session.isVip ? 'warning' : 'default'" size="tiny" :bordered="false">{{ vipLabel }}</n-tag>
        </div>
        <div class="kpi-value">{{ vipExpiry }}</div>
        <div class="kpi-foot">
          <span>{{ session.isVip && vipDays !== null ? '剩余 ' + vipDays + ' 天' : '未开通会员' }}</span>
        </div>
      </div>

      <div class="kpi">
        <div class="kpi-label">
          <span>邀请奖励</span>
          <span class="mono faint" v-if="inviteLoading">读取中</span>
        </div>
        <div class="kpi-value">
          {{ inviteDays }}<span class="unit">天</span>
        </div>
        <div class="kpi-foot">
          <span>已邀请 {{ inviteCount }} 人</span>
          <span v-if="inviteCode" class="mono">邀请码 {{ inviteCode }}</span>
        </div>
      </div>
    </div>

    <div class="account-grid">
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
          <n-descriptions-item label="邀请" :span="2">
            <n-skeleton v-if="inviteLoading && !session.invite" text :repeat="1" style="width: 120px" />
            <span v-else-if="inviteCode" class="invite-line">
              <span class="mono">{{ inviteCode }}</span>
              <span class="faint">· 已邀请 {{ inviteCount }} 人 · 获得 {{ inviteDays }} 天</span>
            </span>
            <span v-else class="faint">暂未读取到邀请信息</span>
          </n-descriptions-item>
        </n-descriptions>
      </n-card>

      <div class="stack">
        <n-card size="small" title="兑换会员">
          <div class="redeem">
            <n-input v-model:value="code" placeholder="输入兑换码" size="small" @keyup.enter="activate" />
            <n-button size="small" type="primary" :loading="activating" @click="activate">兑换</n-button>
          </div>
          <p class="empty-hint">兑换成功后会员状态会立即刷新。</p>
        </n-card>

        <n-card size="small" title="会话">
          <div class="session-row">
            <span class="faint">当前令牌到期</span>
            <span class="mono">{{ sessionExpiry }}</span>
          </div>
          <p class="empty-hint">令牌过期会自动尝试刷新，无需手动续期。</p>
        </n-card>
      </div>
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

.account-grid {
  display: grid;
  grid-template-columns: minmax(0, 1fr) 340px;
  gap: 12px;
  align-items: start;
}

.desc :deep(.n-descriptions-table-content) {
  font-size: 12.5px;
}

.invite-line {
  display: inline-flex;
  flex-wrap: wrap;
  align-items: baseline;
  gap: 6px;
}

.redeem {
  display: flex;
  gap: 8px;
}

.redeem :deep(.n-input) {
  flex: 1;
}

.session-row {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
  gap: 10px;
  font-size: 12.5px;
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
