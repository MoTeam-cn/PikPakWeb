<script setup lang="ts">
import { ref } from 'vue';
import { useRouter } from 'vue-router';
import { NButton, NPopconfirm, NTag, useMessage } from 'naive-ui';
import { AddOutline, CheckmarkCircleOutline } from '@vicons/ionicons5';
import { useSessionStore } from '@/stores/session';
import { useFilesStore } from '@/stores/files';
import type { StoredAccount } from '@/api/client';

const session = useSessionStore();
const files = useFilesStore();
const router = useRouter();
const message = useMessage();
const switching = ref<string | null>(null);

function initials(entry: StoredAccount): string {
  const label = session.accountLabel(entry).trim();
  return label ? label.slice(0, 1).toUpperCase() : '?';
}

function emailOf(entry: StoredAccount): string {
  return entry.session.user?.email || entry.session.user?.sub || '—';
}

function addAccount() {
  void router.push({ name: 'login', query: { add: '1', redirect: '/accounts' } });
}

async function useAccount(entry: StoredAccount) {
  if (entry.id === session.activeAccountId) return;
  switching.value = entry.id;
  try {
    await session.switchAccount(entry.id);
    files.reset();
    message.success('已切换到 ' + session.accountLabel(entry));
    await router.push({ name: 'files' });
  } catch (err) {
    message.error(err instanceof Error ? err.message : '切换账号失败');
  } finally {
    switching.value = null;
  }
}

function removeAccount(entry: StoredAccount) {
  const label = session.accountLabel(entry);
  const wasActive = entry.id === session.activeAccountId;
  session.removeAccount(entry.id);
  files.reset();
  if (!session.isLoggedIn) {
    message.success('已移除 ' + label + '，暂无已登录账号');
    void router.replace({ name: 'login' });
    return;
  }
  message.success(wasActive ? '已移除 ' + label + '，当前账号：' + session.displayName : '已移除 ' + label);
  if (wasActive) void router.push({ name: 'files' });
}
</script>

<template>
  <div class="page accounts-page">
    <div class="page-head">
      <span class="page-title">账号管理</span>
      <span class="page-sub">已登录 {{ session.accounts.length }} 个账号 · 本地保存令牌，切换只影响当前浏览器</span>
      <span class="grow" />
      <n-button type="primary" size="small" @click="addAccount">
        <template #icon><n-icon :size="15"><add-outline /></n-icon></template>
        添加账号
      </n-button>
    </div>

    <div class="acct-list">
      <div
        v-for="entry in session.accounts"
        :key="entry.id"
        class="acct"
        :class="{ 'acct--active': entry.id === session.activeAccountId }"
      >
        <div class="acct-avatar">{{ initials(entry) }}</div>
        <div class="acct-main">
          <div class="acct-name">
            <span class="acct-name-text">{{ session.accountLabel(entry) }}</span>
            <n-tag v-if="entry.id === session.activeAccountId" size="tiny" type="success" :bordered="false">
              当前账号
            </n-tag>
          </div>
          <div class="acct-meta">{{ emailOf(entry) }}</div>
        </div>
        <div class="acct-actions">
          <n-button
            v-if="entry.id !== session.activeAccountId"
            size="small"
            type="primary"
            secondary
            :loading="switching === entry.id"
            @click="useAccount(entry)"
          >
            切换
          </n-button>
          <span v-else class="acct-current">
            <n-icon :size="14"><checkmark-circle-outline /></n-icon>
          </span>
          <n-popconfirm
            positive-text="移除"
            negative-text="取消"
            @positive-click="removeAccount(entry)"
          >
            <template #trigger>
              <n-button size="small" quaternary type="error">移除</n-button>
            </template>
            移除账号「{{ session.accountLabel(entry) }}」？只会删除本机保存的令牌，不影响 PikPak 里的文件。
          </n-popconfirm>
        </div>
      </div>

      <div v-if="!session.accounts.length" class="acct-empty">
        暂无已登录账号。<n-button text type="primary" @click="addAccount">登录一个账号</n-button>
      </div>
    </div>

    <p class="acct-tip">
      账号令牌保存在本浏览器的 localStorage 中。关闭页面后仍保持登录；清除浏览器站点数据即可全部退出。
    </p>
  </div>
</template>

<style scoped lang="scss">
.accounts-page {
  max-width: 860px;
  width: 100%;
  margin: 0 auto;
}

.acct-list {
  display: flex;
  flex-direction: column;
  gap: 8px;
}

.acct {
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 12px 14px;
  border: 1px solid var(--app-border);
  border-radius: 10px;
  background: var(--app-surface);
  min-width: 0;
}

.acct--active {
  border-color: var(--app-brand);
  box-shadow: inset 3px 0 0 var(--app-brand);
}

.acct-avatar {
  flex: none;
  display: flex;
  align-items: center;
  justify-content: center;
  width: 34px;
  height: 34px;
  border-radius: 50%;
  background: var(--app-hover);
  color: var(--app-text-2);
  font-size: 14px;
  font-weight: 600;
}

.acct--active .acct-avatar {
  background: var(--app-brand);
  color: #fff;
}

.acct-main {
  flex: 1 1 auto;
  min-width: 0;
}

.acct-name {
  display: flex;
  align-items: center;
  gap: 6px;
  min-width: 0;
}

.acct-name-text {
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
  font-size: 13.5px;
  font-weight: 600;
}

.acct-meta {
  margin-top: 3px;
  color: var(--app-text-3);
  font-size: 11.5px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.acct-actions {
  flex: none;
  display: flex;
  align-items: center;
  gap: 2px;
}

.acct-current {
  display: inline-flex;
  align-items: center;
  padding: 0 6px;
  color: var(--app-brand);
}

.acct-empty {
  padding: 28px 14px;
  border: 1px dashed var(--app-border);
  border-radius: 10px;
  text-align: center;
  color: var(--app-text-2);
  font-size: 13px;
}

.acct-tip {
  margin: 2px 2px 0;
  color: var(--app-text-3);
  font-size: 11.5px;
  line-height: 1.7;
}

@media (max-width: 720px) {
  .page-sub {
    display: none;
  }

  .acct {
    gap: 9px;
    padding: 10px 10px;
  }

  .acct-avatar {
    width: 30px;
    height: 30px;
  }
}
</style>
