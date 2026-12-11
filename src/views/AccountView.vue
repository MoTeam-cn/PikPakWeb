<script setup lang="ts">
import { computed, onMounted, ref } from 'vue';
import {
  NAvatar,
  NButton,
  NForm,
  NFormItem,
  NIcon,
  NInput,
  NProgress,
  NSkeleton,
  NTag,
  useMessage,
} from 'naive-ui';
import { GiftOutline, KeyOutline, RefreshOutline } from '@vicons/ionicons5';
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
    <div class="card pe-panel profile">
      <div class="pe-row">
        <n-avatar round :size="56" :src="session.avatar || undefined">
          {{ session.displayName.slice(0, 1).toUpperCase() }}
        </n-avatar>
        <div class="pe-grow">
          <div class="name">{{ session.displayName }}</div>
          <div class="pe-muted">{{ session.user?.email || session.user?.sub || 'PikPak 账号' }}</div>
        </div>
        <n-tag :type="session.isVip ? 'warning' : 'default'" :bordered="false" round>{{ vipLabel }}</n-tag>
        <n-button quaternary circle :loading="refreshing" @click="refresh">
          <template #icon><n-icon><refresh-outline /></n-icon></template>
        </n-button>
      </div>
    </div>

    <div class="grid">
      <div class="card pe-panel">
        <div class="card-title">存储空间</div>
        <template v-if="session.quota">
          <n-progress
            type="line"
            :percentage="quotaPercent"
            :height="10"
            :border-radius="6"
            indicator-placement="outside"
          />
          <div class="kv">
            <span>已使用</span><strong>{{ formatBytes(session.quota.usage) }}</strong>
          </div>
          <div class="kv">
            <span>总容量</span><strong>{{ formatBytes(session.quota.limit) }}</strong>
          </div>
          <div class="kv">
            <span>剩余</span><strong>{{ formatBytes(session.quota.free) }}</strong>
          </div>
          <div v-if="session.quota.usage_in_trash" class="kv">
            <span>回收站占用</span><strong>{{ formatBytes(session.quota.usage_in_trash) }}</strong>
          </div>
        </template>
        <n-skeleton v-else text :repeat="3" />
      </div>

      <div class="card pe-panel">
        <div class="card-title">会员状态</div>
        <template v-if="session.vip">
          <div class="kv"><span>类型</span><strong>{{ vipLabel }}</strong></div>
          <div class="kv">
            <span>到期时间</span>
            <strong>{{ session.vip.expire ? formatDate(session.vip.expire) : '—' }}</strong>
          </div>
        </template>
        <n-skeleton v-else text :repeat="2" />
        <n-form label-placement="top" style="margin-top: 12px" @submit.prevent="activate">
          <n-form-item label="兑换会员码">
            <n-input v-model:value="code" placeholder="输入会员兑换码" @keyup.enter="activate">
              <template #prefix><n-icon><key-outline /></n-icon></template>
            </n-input>
          </n-form-item>
          <n-button type="primary" secondary block :loading="activating" @click="activate">立即兑换</n-button>
        </n-form>
      </div>

      <div class="card pe-panel">
        <div class="card-title">
          邀请奖励
          <n-button size="tiny" quaternary :loading="inviteLoading" @click="loadInvite">读取</n-button>
        </div>
        <template v-if="inviteRows.length">
          <div v-for="row in inviteRows" :key="row.label" class="kv">
            <span>{{ row.label }}</span><strong>{{ row.value }}</strong>
          </div>
        </template>
        <div v-else class="pe-muted">
          <n-icon size="16" style="vertical-align: -3px"><gift-outline /></n-icon>
          点「读取」从 PikPak 拉取当前账号的邀请活动数据。
        </div>
      </div>

      <div class="card pe-panel">
        <div class="card-title">会话</div>
        <div class="kv"><span>登录方式</span><strong>邮箱 / 密码</strong></div>
        <div class="kv">
          <span>令牌到期</span>
          <strong>{{ session.session ? formatDate(new Date(session.session.expires_at).toISOString()) : '—' }}</strong>
        </div>
        <div class="kv">
          <span>刷新令牌</span>
          <strong>{{ session.session?.refresh_token ? '已持有（自动续期）' : '缺失' }}</strong>
        </div>
        <p class="pe-muted" style="margin-top: 10px; line-height: 1.6">
          令牌只保存在本机 localStorage，边缘函数不做持久化；刷新时由边缘侧携带客户端凭据换取新令牌。
        </p>
      </div>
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

.profile .name {
  font-size: 16px;
  font-weight: 600;
  margin-bottom: 2px;
}

.grid {
  display: grid;
  grid-template-columns: repeat(auto-fit, minmax(320px, 1fr));
  gap: 12px;
}

.card-title {
  font-weight: 600;
  font-size: 14px;
  margin-bottom: 12px;
  display: flex;
  align-items: center;
  gap: 8px;
  justify-content: space-between;
}

.kv {
  display: flex;
  align-items: center;
  justify-content: space-between;
  font-size: 13px;
  padding: 6px 0;
}

.kv span {
  color: var(--n-text-color-3, #888);
}
</style>
