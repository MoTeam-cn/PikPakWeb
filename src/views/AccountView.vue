<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NAvatar,
  NButton,
  NDescriptions,
  NDescriptionsItem,
  NFlex,
  NForm,
  NFormItem,
  NIcon,
  NInput,
  NProgress,
  NSkeleton,
  NTag,
  NText,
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

const inviteRows = computed(() => {
  const data = session.invite;
  if (!data) return [] as Array<{ label: string; value: string }>;
  const labels: Record<string, string> = {
    add_days: '已获得天数',
    total_days: '累计邀请奖励',
    invite_code: '邀请码',
    code: '邀请码',
    invited_count: '已邀请人数',
  };
  return Object.keys(labels)
    .filter((key) => data[key] !== undefined && data[key] !== null)
    .map((key) => ({ label: labels[key], value: String(data[key]) }));
});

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
  <div class="account-page">
    <section class="profile">
      <n-avatar round :size="54" :src="session.avatar || undefined" class="profile-avatar">
        {{ session.displayName.slice(0, 1).toUpperCase() }}
      </n-avatar>
      <div class="profile-main">
        <div class="profile-name-row">
          <span class="profile-name">{{ session.displayName }}</span>
          <n-tag :type="session.isVip ? 'warning' : 'default'" :bordered="false" size="small">{{ vipLabel }}</n-tag>
        </div>
        <span class="profile-mail">{{ session.user?.email || session.user?.sub || 'PikPak 账号' }}</span>
      </div>
      <n-button quaternary size="small" :loading="refreshing" class="profile-refresh" @click="refresh">
        <template #icon><n-icon><refresh-outline /></n-icon></template>
        刷新账号信息
      </n-button>
    </section>

    <div class="stat-row">
      <div class="stat">
        <span class="stat-label">存储空间</span>
        <div class="stat-value-row">
          <span class="stat-value">{{ session.quota ? formatBytes(session.quota.usage) : '—' }}</span>
          <span class="stat-sub">/ {{ session.quota ? formatBytes(session.quota.limit) : '—' }}</span>
        </div>
        <n-progress
          v-if="session.quota"
          type="line"
          :percentage="quotaPercent"
          :height="5"
          :border-radius="3"
          :show-indicator="false"
          class="stat-bar"
        />
        <n-skeleton v-else text style="width: 100%" />
        <span class="stat-foot">
          {{ session.quota ? '剩余 ' + formatBytes(session.quota.free) + ' · 占用 ' + quotaPercent + '%' : '读取中' }}
        </span>
      </div>

      <div class="stat">
        <span class="stat-label">会员状态</span>
        <div class="stat-value-row">
          <span class="stat-value">{{ vipLabel }}</span>
        </div>
        <span class="stat-foot">
          {{ session.vip?.expire ? '到期 ' + formatDate(session.vip.expire) : '未开通会员' }}
        </span>
      </div>

      <div class="stat">
        <span class="stat-label">回收站占用</span>
        <div class="stat-value-row">
          <span class="stat-value">{{ session.quota ? formatBytes(session.quota.usage_in_trash) : '—' }}</span>
        </div>
        <span class="stat-foot">文件保留 30 天后自动清除</span>
      </div>
    </div>

    <div class="panel-row">
      <section class="panel">
        <header class="panel-head">
          <h3 class="panel-title">会员</h3>
        </header>
        <n-descriptions v-if="session.vip" :column="1" size="small" label-placement="left" :bordered="false" class="panel-rows">
          <n-descriptions-item label="类型">{{ vipLabel }}</n-descriptions-item>
          <n-descriptions-item label="到期时间">
            {{ session.vip.expire ? formatDate(session.vip.expire) : '—' }}
          </n-descriptions-item>
        </n-descriptions>
        <n-skeleton v-else text :repeat="2" />

        <div class="panel-form">
          <n-form @submit.prevent="activate">
            <n-form-item label="兑换会员码" :show-feedback="false">
              <n-flex :size="8" :style="{ width: '100%' }">
                <n-input v-model:value="code" placeholder="输入会员兑换码" @keyup.enter="activate" />
                <n-button type="primary" secondary :loading="activating" @click="activate">兑换</n-button>
              </n-flex>
            </n-form-item>
          </n-form>
        </div>
      </section>

      <section class="panel">
        <header class="panel-head">
          <h3 class="panel-title">会话</h3>
        </header>
        <n-descriptions :column="1" size="small" label-placement="left" :bordered="false" class="panel-rows">
          <n-descriptions-item label="登录方式">邮箱 / 密码</n-descriptions-item>
          <n-descriptions-item label="令牌到期">
            {{ session.session ? formatDate(new Date(session.session.expires_at).toISOString()) : '—' }}
          </n-descriptions-item>
          <n-descriptions-item label="刷新令牌">
            {{ session.session?.refresh_token ? '已持有，自动续期' : '缺失' }}
          </n-descriptions-item>
        </n-descriptions>
        <p class="panel-note">令牌只保存在本机 localStorage，边缘函数不落库。</p>
      </section>
    </div>

    <section class="panel">
      <header class="panel-head">
        <h3 class="panel-title">邀请奖励</h3>
        <n-button size="small" quaternary :loading="inviteLoading" @click="loadInvite">读取邀请数据</n-button>
      </header>
      <n-descriptions v-if="inviteRows.length" :column="3" size="small" label-placement="top" :bordered="false" class="panel-rows">
        <n-descriptions-item v-for="row in inviteRows" :key="row.label" :label="row.label">
          {{ row.value }}
        </n-descriptions-item>
      </n-descriptions>
      <n-text v-else depth="3" class="panel-empty">
        {{ inviteLoaded ? '当前账号没有可读取的邀请数据' : '点击「读取邀请数据」从 PikPak 拉取邀请活动信息' }}
      </n-text>
    </section>
  </div>
</template>

<style scoped lang="scss">
.account-page {
  display: flex;
  flex-direction: column;
  gap: 14px;
  max-width: 1080px;
}

.profile {
  display: flex;
  align-items: center;
  gap: 14px;
  padding: 4px 2px 2px;
}

.profile-avatar {
  flex: none;
  background: var(--app-brand-soft);
  color: var(--app-brand);
  font-weight: 600;
  font-size: 20px;
}

.profile-main {
  display: flex;
  flex-direction: column;
  gap: 3px;
  min-width: 0;
  flex: 1;
}

.profile-name-row {
  display: flex;
  align-items: center;
  gap: 8px;
}

.profile-name {
  font-size: 18px;
  font-weight: 600;
  letter-spacing: -0.01em;
  color: var(--app-text);
}

.profile-mail {
  font-size: 12.5px;
  color: var(--app-text-3);
}

.profile-refresh {
  flex: none;
}

.stat-row {
  display: grid;
  grid-template-columns: repeat(3, minmax(0, 1fr));
  gap: 12px;
}

.stat {
  display: flex;
  flex-direction: column;
  gap: 6px;
  padding: 14px 16px 13px;
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: 10px;
  box-shadow: var(--app-shadow-sm);
}

.stat-label {
  font-size: 12px;
  color: var(--app-text-2);
}

.stat-value-row {
  display: flex;
  align-items: baseline;
  gap: 6px;
}

.stat-value {
  font-size: 20px;
  font-weight: 600;
  letter-spacing: -0.02em;
  color: var(--app-text);
  font-variant-numeric: tabular-nums;
}

.stat-sub {
  font-size: 12px;
  color: var(--app-text-3);
  font-variant-numeric: tabular-nums;
}

.stat-bar {
  margin: 2px 0;
}

.stat-foot {
  font-size: 12px;
  color: var(--app-text-3);
  font-variant-numeric: tabular-nums;
}

.panel-row {
  display: grid;
  grid-template-columns: repeat(2, minmax(0, 1fr));
  gap: 12px;
}

.panel {
  display: flex;
  flex-direction: column;
  gap: 10px;
  padding: 14px 16px 16px;
  background: var(--app-surface);
  border: 1px solid var(--app-border);
  border-radius: 10px;
  box-shadow: var(--app-shadow-sm);
}

.panel-head {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 12px;
  min-height: 26px;
}

.panel-title {
  margin: 0;
  font-size: 13px;
  font-weight: 600;
  color: var(--app-text);
}

.panel-rows {
  :deep(.n-descriptions-table-header) {
    width: 92px;
    padding: 5px 0;
    color: var(--app-text-3);
    font-weight: 400;
  }

  :deep(.n-descriptions-table-content) {
    padding: 5px 0;
    color: var(--app-text);
    font-variant-numeric: tabular-nums;
  }

  :deep(table) {
    width: 100%;
  }
}

.panel-form {
  padding-top: 10px;
  border-top: 1px solid var(--app-border-soft);
}

.panel-note {
  margin: 2px 0 0;
  font-size: 12px;
  line-height: 1.7;
  color: var(--app-text-3);
}

.panel-empty {
  font-size: 12.5px;
}

@media (max-width: 760px) {
  .stat-row,
  .panel-row {
    grid-template-columns: minmax(0, 1fr);
  }
}
</style>
