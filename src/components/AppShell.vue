<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import {
  NAvatar,
  NBreadcrumb,
  NBreadcrumbItem,
  NButton,
  NDropdown,
  NFlex,
  NIcon,
  NLayout,
  NLayoutContent,
  NLayoutHeader,
  NLayoutSider,
  NMenu,
  NProgress,
  NTag,
  NTooltip,
  useMessage,
  type DropdownOption,
  type MenuOption,
} from 'naive-ui';
import {
  CloudDownloadOutline,
  CloudOutline,
  FolderOpenOutline,
  LogOutOutline,
  MoonOutline,
  PersonCircleOutline,
  SettingsOutline,
  SunnyOutline,
  TrashOutline,
} from '@vicons/ionicons5';
import { onAuthExpired } from '@/api/client';
import { useFilesStore } from '@/stores/files';
import { useSessionStore } from '@/stores/session';
import { useUiStore } from '@/stores/ui';
import { formatBytes } from '@/utils/format';

const session = useSessionStore();
const ui = useUiStore();
const files = useFilesStore();
const router = useRouter();
const route = useRoute();
const message = useMessage();

const icon = (component: Parameters<typeof h>[0]) => () => h(NIcon, null, { default: () => h(component) });

const menuGroups: MenuOption[] = [
  {
    type: 'group',
    key: 'g-files',
    label: '文件',
    children: [
      { label: '我的文件', key: 'files', icon: icon(FolderOpenOutline) },
      { label: '回收站', key: 'trash', icon: icon(TrashOutline) },
    ],
  },
  {
    type: 'group',
    key: 'g-transfer',
    label: '传输',
    children: [{ label: '离线下载', key: 'offline', icon: icon(CloudDownloadOutline) }],
  },
  {
    type: 'group',
    key: 'g-account',
    label: '账户',
    children: [
      { label: '账号', key: 'account', icon: icon(PersonCircleOutline) },
      { label: '设置', key: 'settings', icon: icon(SettingsOutline) },
    ],
  },
];

const menuOptions = computed<MenuOption[]>(() => {
  if (!ui.collapsed) return menuGroups;
  return menuGroups.flatMap((group) => (group.type === 'group' ? group.children ?? [] : [group]));
});

const activeKey = computed(() => (typeof route.name === 'string' ? route.name : 'files'));

const userMenu: DropdownOption[] = [
  { label: '账号信息', key: 'account' },
  { type: 'divider', key: 'd1' },
  { label: '退出登录', key: 'logout' },
];

const quotaPercent = computed(() => {
  const quota = session.quota;
  if (!quota) return 0;
  const limit = Number(quota.limit);
  if (!limit) return 0;
  return Math.min(100, Math.round((Number(quota.usage) / limit) * 100));
});

const quotaText = computed(() => {
  const quota = session.quota;
  if (!quota) return '容量读取中';
  return formatBytes(quota.usage) + ' / ' + formatBytes(quota.limit);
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

const offAuthExpired = onAuthExpired(() => {
  message.error('登录状态已失效，请重新登录');
  files.reset();
  void router.replace({ name: 'login', query: { redirect: route.fullPath } });
});

onBeforeUnmount(offAuthExpired);
</script>

<template>
  <n-layout has-sider position="absolute">
    <n-layout-sider
      bordered
      collapse-mode="width"
      :width="236"
      :collapsed-width="68"
      :collapsed="ui.collapsed"
      show-trigger
      :native-scrollbar="false"
      @collapse="ui.collapsed = true"
      @expand="ui.collapsed = false"
    >
      <div class="sider-inner">
        <div class="brand">
          <div class="brand-mark">
            <n-icon :size="17"><cloud-outline /></n-icon>
          </div>
          <div v-if="!ui.collapsed" class="brand-text">
            <span class="brand-name">PikPak</span>
            <span class="brand-suffix">Edge</span>
          </div>
        </div>

        <n-menu
          class="nav"
          :value="activeKey"
          :options="menuOptions"
          :collapsed="ui.collapsed"
          :collapsed-width="68"
          :collapsed-icon-size="19"
          @update:value="onMenu"
        />

        <div v-if="!ui.collapsed" class="storage">
          <div class="storage-head">
            <span class="storage-label">存储空间</span>
            <span class="storage-pct">{{ quotaPercent }}%</span>
          </div>
          <n-progress
            type="line"
            :percentage="quotaPercent"
            :height="5"
            :border-radius="3"
            :show-indicator="false"
          />
          <span class="storage-text">{{ quotaText }}</span>
        </div>
      </div>
    </n-layout-sider>

    <n-layout class="main">
      <n-layout-header bordered class="topbar">
        <div class="topbar-title">
          <n-breadcrumb v-if="route.name === 'files'" class="crumb">
            <n-breadcrumb-item v-for="(crumb, index) in files.stack" :key="crumb.id || 'root'">
              <span v-if="index === files.stack.length - 1" class="crumb-current">{{ crumb.name }}</span>
              <a v-else class="crumb-link" @click="files.goto(index)">{{ crumb.name }}</a>
            </n-breadcrumb-item>
          </n-breadcrumb>
          <span v-else class="page-title">{{ route.meta.title }}</span>
        </div>

        <n-flex align="center" :size="6">
          <n-tag v-if="session.isVip" type="warning" size="small" :bordered="false" class="vip-tag">VIP</n-tag>
          <n-tooltip trigger="hover" placement="bottom">
            <template #trigger>
              <n-button quaternary circle aria-label="切换主题" @click="ui.toggleTheme()">
                <template #icon>
                  <n-icon><component :is="ui.isDark ? SunnyOutline : MoonOutline" /></n-icon>
                </template>
              </n-button>
            </template>
            {{ ui.isDark ? '切换到浅色模式' : '切换到深色模式' }}
          </n-tooltip>
          <n-dropdown :options="userMenu" trigger="click" placement="bottom-end" @select="onUserMenu">
            <button class="user-chip" type="button">
              <n-avatar round :size="24" :src="session.avatar || undefined" class="user-avatar">
                {{ session.displayName.slice(0, 1).toUpperCase() }}
              </n-avatar>
              <span class="user-name">{{ session.displayName }}</span>
            </button>
          </n-dropdown>
        </n-flex>
      </n-layout-header>

      <n-layout-content class="content">
        <router-view />
      </n-layout-content>
    </n-layout>
  </n-layout>
</template>

<style scoped lang="scss">
.sider-inner {
  display: flex;
  flex-direction: column;
  height: 100%;
}

.brand {
  display: flex;
  align-items: center;
  gap: 10px;
  height: 60px;
  padding: 0 18px;
  flex: none;
}

.brand-mark {
  display: grid;
  place-items: center;
  width: 27px;
  height: 27px;
  border-radius: 8px;
  background: var(--app-brand);
  color: #fff;
  flex: none;
}

.brand-text {
  display: flex;
  align-items: baseline;
  gap: 5px;
  min-width: 0;
}

.brand-name {
  font-size: 15px;
  font-weight: 650;
  letter-spacing: -0.01em;
  color: var(--app-text);
}

.brand-suffix {
  font-size: 11px;
  font-weight: 500;
  letter-spacing: 0.04em;
  color: var(--app-text-3);
}

.nav {
  flex: 1;
  padding: 2px 10px;
}

.storage {
  margin: 4px 10px 14px;
  padding: 11px 12px 12px;
  border: 1px solid var(--app-border-soft);
  border-radius: 10px;
  background: var(--app-surface-muted);
  display: flex;
  flex-direction: column;
  gap: 7px;
}

.storage-head {
  display: flex;
  align-items: baseline;
  justify-content: space-between;
}

.storage-label {
  font-size: 12px;
  color: var(--app-text-2);
}

.storage-pct {
  font-size: 12px;
  font-weight: 600;
  color: var(--app-brand);
  font-variant-numeric: tabular-nums;
}

.storage-text {
  font-size: 11px;
  color: var(--app-text-3);
  font-variant-numeric: tabular-nums;
}

.topbar {
  display: flex;
  align-items: center;
  justify-content: space-between;
  gap: 16px;
  height: 56px;
  padding: 0 24px 0 24px;
}

.topbar-title {
  min-width: 0;
  display: flex;
  align-items: center;
}

.page-title {
  font-size: 15px;
  font-weight: 600;
  color: var(--app-text);
  letter-spacing: -0.01em;
}

.crumb {
  max-width: 52vw;
  overflow: hidden;
}

.crumb-current {
  font-size: 14px;
  font-weight: 600;
  color: var(--app-text);
}

.crumb-link {
  font-size: 14px;
  color: var(--app-text-3);
  cursor: pointer;
  transition: color 0.15s ease;
}

.crumb-link:hover {
  color: var(--app-brand);
}

.vip-tag {
  margin-right: 2px;
}

.user-chip {
  display: flex;
  align-items: center;
  gap: 8px;
  height: 34px;
  padding: 0 8px 0 5px;
  border: 1px solid transparent;
  border-radius: 9px;
  background: transparent;
  cursor: pointer;
  transition: background 0.15s ease, border-color 0.15s ease;
}

.user-chip:hover {
  background: var(--app-hover);
  border-color: var(--app-border-soft);
}

.user-name {
  font-size: 13px;
  color: var(--app-text-2);
  max-width: 120px;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.content {
  padding: 20px 24px 24px;
}
</style>
