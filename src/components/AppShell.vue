<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import {
  NAvatar,
  NButton,
  NDropdown,
  NIcon,
  NLayout,
  NLayoutContent,
  NLayoutHeader,
  NLayoutSider,
  NMenu,
  NTag,
  NTooltip,
  useMessage,
  type MenuOption,
} from 'naive-ui';
import {
  CloudDownloadOutline,
  FolderOpenOutline,
  LogOutOutline,
  MoonOutline,
  PersonCircleOutline,
  SettingsOutline,
  SunnyOutline,
  TrashOutline,
} from '@vicons/ionicons5';
import { onAuthExpired } from '@/api/client';
import { useSessionStore } from '@/stores/session';
import { useUiStore } from '@/stores/ui';
import { useFilesStore } from '@/stores/files';
import { formatBytes } from '@/utils/format';

const session = useSessionStore();
const ui = useUiStore();
const files = useFilesStore();
const router = useRouter();
const route = useRoute();
const message = useMessage();

const menuOptions = computed<MenuOption[]>(() => [
  { label: '我的文件', key: 'files', icon: () => h(NIcon, null, { default: () => h(FolderOpenOutline) }) },
  { label: '离线下载', key: 'offline', icon: () => h(NIcon, null, { default: () => h(CloudDownloadOutline) }) },
  { label: '回收站', key: 'trash', icon: () => h(NIcon, null, { default: () => h(TrashOutline) }) },
  { label: '账号', key: 'account', icon: () => h(NIcon, null, { default: () => h(PersonCircleOutline) }) },
  { label: '设置', key: 'settings', icon: () => h(NIcon, null, { default: () => h(SettingsOutline) }) },
]);

const activeKey = computed(() => (typeof route.name === 'string' ? route.name : 'files'));

const userMenu = [
  { label: '账号信息', key: 'account' },
  { label: '退出登录', key: 'logout' },
];

const quotaText = computed(() => {
  if (!session.quota) return '容量读取中…';
  return formatBytes(session.quota.usage) + ' / ' + formatBytes(session.quota.limit);
});

const quotaPercent = computed(() => {
  if (!session.quota) return 0;
  const limit = Number(session.quota.limit);
  const usage = Number(session.quota.usage);
  if (!limit) return 0;
  return Math.min(100, Math.round((usage / limit) * 100));
});

function onMenu(key: string) {
  void router.push({ name: key });
}

function onUserMenu(key: string) {
  if (key === 'logout') {
    session.logout();
    files.reset();
    message.success('已退出登录');
    void router.push({ name: 'login' });
    return;
  }
  void router.push({ name: key });
}

onMounted(() => {
  if (session.isLoggedIn && !session.quota) void session.refreshAccount();
});

// 刷新令牌被拒时，边缘侧已经清空会话，这里把用户送回登录页
const offAuthExpired = onAuthExpired(() => {
  message.error('登录状态已失效，请重新登录');
  files.reset();
  void router.replace({ name: 'login', query: { redirect: route.fullPath } });
});

onBeforeUnmount(offAuthExpired);
</script>

<template>
  <n-layout has-sider style="height: 100vh">
    <n-layout-sider
      bordered
      collapse-mode="width"
      :collapsed-width="64"
      :width="228"
      :collapsed="ui.collapsed"
      show-trigger
      @collapse="ui.collapsed = true"
      @expand="ui.collapsed = false"
    >
      <div class="brand">
        <div class="brand-logo">P</div>
        <div v-if="!ui.collapsed" class="brand-text">
          <div class="brand-title">PikPak Edge</div>
          <div class="pe-muted">边缘站点平台</div>
        </div>
      </div>
      <n-menu
        :value="activeKey"
        :options="menuOptions"
        :collapsed="ui.collapsed"
        :collapsed-width="64"
        :collapsed-icon-size="20"
        @update:value="onMenu"
      />
    </n-layout-sider>

    <n-layout>
      <n-layout-header bordered class="header">
        <div class="pe-row pe-grow">
          <span class="header-title">{{ route.meta.title || 'PikPak Edge' }}</span>
          <n-tag v-if="session.isVip" type="warning" size="small" round>
            VIP{{ session.vip?.expire ? ' · ' + session.vip.expire.slice(0, 10) : '' }}
          </n-tag>
        </div>
        <div class="pe-row">
          <n-tooltip trigger="hover">
            <template #trigger>
              <div class="quota">
                <div class="quota-bar"><i :style="{ width: quotaPercent + '%' }" /></div>
                <span class="pe-muted">{{ quotaText }}</span>
              </div>
            </template>
            已用 {{ quotaText }}（{{ quotaPercent }}%）
          </n-tooltip>

          <n-tooltip trigger="hover">
            <template #trigger>
              <n-button quaternary circle @click="ui.toggleTheme()">
                <template #icon>
                  <n-icon><component :is="ui.isDark ? SunnyOutline : MoonOutline" /></n-icon>
                </template>
              </n-button>
            </template>
            {{ ui.isDark ? '切换到浅色' : '切换到深色' }}
          </n-tooltip>

          <n-dropdown :options="userMenu" trigger="click" @select="onUserMenu">
            <div class="user">
              <n-avatar round size="small" :src="session.avatar || undefined">
                {{ session.displayName.slice(0, 1).toUpperCase() }}
              </n-avatar>
              <span v-if="!ui.collapsed" class="user-name pe-ellipsis">{{ session.displayName }}</span>
            </div>
          </n-dropdown>

          <n-button quaternary circle title="退出登录" @click="onUserMenu('logout')">
            <template #icon><n-icon><LogOutOutline /></n-icon></template>
          </n-button>
        </div>
      </n-layout-header>

      <n-layout-content class="content">
        <router-view />
      </n-layout-content>
    </n-layout>
  </n-layout>
</template>

<style scoped lang="scss">
.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  padding: 16px 16px 12px;
}

$primary: #18a058;
$primary-hover: #36ad6a;

.brand-logo {
  width: 34px;
  height: 34px;
  border-radius: 10px;
  background: linear-gradient(135deg, $primary, $primary-hover);
  color: #fff;
  font-weight: 700;
  font-size: 18px;
  display: flex;
  align-items: center;
  justify-content: center;
  flex: none;
}

.brand-title {
  font-weight: 600;
  font-size: 15px;
  line-height: 1.2;
}

.header {
  height: 60px;
  display: flex;
  align-items: center;
  gap: 12px;
  padding: 0 16px;
}

.header-title {
  font-weight: 600;
  font-size: 16px;
}

.quota {
  display: flex;
  flex-direction: column;
  gap: 4px;
  min-width: 132px;
}

.quota-bar {
  height: 6px;
  border-radius: 999px;
  background: rgba(128, 128, 128, 0.2);
  overflow: hidden;
}

.quota-bar i {
  display: block;
  height: 100%;
  border-radius: 999px;
  background: linear-gradient(90deg, #18a058, #36ad6a);
  transition: width 0.3s ease;
}

.user {
  display: flex;
  align-items: center;
  gap: 8px;
  cursor: pointer;
  padding: 4px 8px;
  border-radius: 10px;
}

.user:hover {
  background: rgba(128, 128, 128, 0.12);
}

.user-name {
  max-width: 140px;
  font-size: 13px;
}

.content {
  height: calc(100vh - 60px);
  padding: 16px;
  overflow: hidden;
  box-sizing: border-box;
}
</style>
