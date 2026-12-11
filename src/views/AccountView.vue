<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NAvatar,
  NButton,
  NCard,
  NDescriptions,
  NDescriptionsItem,
  NFlex,
  NForm,
  NFormItem,
  NGi,
  NGrid,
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
  <n-grid cols="1 m:2" responsive="screen" :x-gap="16" :y-gap="16">
    <n-gi>
      <n-card size="small" title="账号信息">
        <template #header-extra>
          <n-button quaternary circle size="small" :loading="refreshing" @click="refresh">
            <template #icon><n-icon><refresh-outline /></n-icon></template>
          </n-button>
        </template>
        <n-flex align="center" :size="12">
          <n-avatar round :size="48" :src="session.avatar || undefined">
            {{ session.displayName.slice(0, 1).toUpperCase() }}
          </n-avatar>
          <div style="min-width: 0">
            <n-text strong style="font-size: 15px">{{ session.displayName }}</n-text>
            <n-text depth="3" style="display: block; font-size: 12px">
              {{ session.user?.email || session.user?.sub || 'PikPak 账号' }}
            </n-text>
          </div>
          <n-tag :type="session.isVip ? 'warning' : 'default'" :bordered="false" size="small">{{ vipLabel }}</n-tag>
        </n-flex>
      </n-card>
    </n-gi>

    <n-gi>
      <n-card size="small" title="存储空间">
        <template v-if="session.quota">
          <n-progress type="line" :percentage="quotaPercent" :height="8" :border-radius="4" :show-indicator="false" />
          <n-descriptions :column="2" size="small" label-placement="left" style="margin-top: 12px">
            <n-descriptions-item label="已使用">{{ formatBytes(session.quota.usage) }}</n-descriptions-item>
            <n-descriptions-item label="总容量">{{ formatBytes(session.quota.limit) }}</n-descriptions-item>
            <n-descriptions-item label="剩余">{{ formatBytes(session.quota.free) }}</n-descriptions-item>
            <n-descriptions-item label="回收站占用">{{ formatBytes(session.quota.usage_in_trash) }}</n-descriptions-item>
          </n-descriptions>
        </template>
        <n-skeleton v-else text :repeat="3" />
      </n-card>
    </n-gi>

    <n-gi>
      <n-card size="small" title="会员">
        <template v-if="session.vip">
          <n-descriptions :column="1" size="small" label-placement="left">
            <n-descriptions-item label="类型">{{ vipLabel }}</n-descriptions-item>
            <n-descriptions-item label="到期时间">
              {{ session.vip.expire ? formatDate(session.vip.expire) : '—' }}
            </n-descriptions-item>
          </n-descriptions>
        </template>
        <n-skeleton v-else text :repeat="2" />
        <n-form label-placement="top" style="margin-top: 12px" @submit.prevent="activate">
          <n-form-item label="兑换会员码" :show-feedback="false">
            <n-input v-model:value="code" placeholder="输入会员兑换码" @keyup.enter="activate" />
          </n-form-item>
          <n-button type="primary" secondary block :loading="activating" @click="activate">立即兑换</n-button>
        </n-form>
      </n-card>
    </n-gi>

    <n-gi>
      <n-card size="small" title="邀请奖励">
        <template #header-extra>
          <n-button size="small" quaternary :loading="inviteLoading" @click="loadInvite">读取</n-button>
        </template>
        <n-descriptions v-if="inviteRows.length" :column="1" size="small" label-placement="left">
          <n-descriptions-item v-for="row in inviteRows" :key="row.label" :label="row.label">
            {{ row.value }}
          </n-descriptions-item>
        </n-descriptions>
        <n-text v-else depth="3" style="font-size: 12px">
          {{ inviteLoaded ? '当前账号没有可读取的邀请数据' : '点击「读取」从 PikPak 拉取邀请活动数据' }}
        </n-text>
      </n-card>
    </n-gi>

    <n-gi>
      <n-card size="small" title="会话">
        <n-descriptions :column="1" size="small" label-placement="left">
          <n-descriptions-item label="登录方式">邮箱 / 密码</n-descriptions-item>
          <n-descriptions-item label="令牌到期">
            {{ session.session ? formatDate(new Date(session.session.expires_at).toISOString()) : '—' }}
          </n-descriptions-item>
          <n-descriptions-item label="刷新令牌">
            {{ session.session?.refresh_token ? '已持有，自动续期' : '缺失' }}
          </n-descriptions-item>
        </n-descriptions>
        <n-text depth="3" style="display: block; margin-top: 8px; font-size: 12px">
          令牌只保存在本机 localStorage，边缘函数不落库。
        </n-text>
      </n-card>
    </n-gi>
  </n-grid>
</template>
