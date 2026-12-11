<script setup lang="ts">
import { computed, h, onBeforeUnmount, onMounted } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import {
  NAvatar,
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
  NText,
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

const menuOptions = computed<MenuOption[]>(() => [
  { label: '我的文件', key: 'files', icon: () => h(NIcon, null, { default: () => h(FolderOpenOutline) }) },
  { label: '离线下载', key: 'offline', icon: () => h(NIcon, null, { default: () => h(CloudDownloadOutline) }) },
  { label: '回收站', key: 'trash', icon: () => h(NIcon, null, { default: () => h(TrashOutline) }) },
  { label: '账号', key: 'account', icon: () => h(NIcon, null, { default: () => h(PersonCircleOutline) }) },
  { label: '设置', key: 'settings', icon: () => h(NIcon, null, { default: () => h(SettingsOutline) }) },
]);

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
  const usage = Number(quota.usage);
  if (!limit) return 0;
  return Math.min(100, Math.round((usage / limit) * 100));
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
      :collapsed-width="64"
      :width="240"
      :collapsed="ui.collapsed"
      show-trigger
      :native-scrollbar="false"
      @collapse="ui.collapsed = true"
      @expand="ui.collapsed = false"
    >
      <div class="sider-inner">
        <div class="brand">
          <n-icon :size="26" color="#18a058"><cloud-outline /></n-icon>
          <n-text v-if="!ui.collapsed" strong class="brand-name">PikPak Edge</n-text>
        </div>

        <n-menu
          :value="activeKey"
          :options="menuOptions"
          :collapsed="ui.collapsed"
          :collapsed-width="64"
          :collapsed-icon-size="20"
          @update:value="onMenu"
        />

        <div v-if="!ui.collapsed" class="quota">
          <n-text depth="3" style="font-size: 12px">存储空间</n-text>
          <n-progress
            type="line"
            :percentage="quotaPercent"
            :height="6"
            :border-radius="3"
            :show-indicator="false"
          />
          <n-text depth="3" style="font-size: 12px">{{ quotaText }}</n-text>
        </div>
      </div>
    </n-layout-sider>

    <n-layout>
      <n-layout-header bordered class="header">
        <n-text strong style="font-size: 16px">{{ route.meta.title }}</n-text>
        <n-flex align="center" :size="8">
          <n-tag v-if="session.isVip" type="warning" size="small" :bordered="false">VIP</n-tag>
          <n-tooltip trigger="hover">
            <template #trigger>
              <n-button quaternary circle aria-label="切换主题" @click="ui.toggleTheme()">
                <template #icon>
                  <n-icon><component :is="ui.isDark ? SunnyOutline : MoonOutline" /></n-icon>
                </template>
              </n-button>
            </template>
            {{ ui.isDark ? '切换到浅色模式' : '切换到深色模式' }}
          </n-tooltip>
          <n-dropdown :options="userMenu" trigger="click" @select="onUserMenu">
            <n-button quaternary>
              <template #icon>
                <n-avatar round :size="22" :src="session.avatar || undefined">
                  {{ session.displayName.slice(0, 1).toUpperCase() }}
                </n-avatar>
              </template>
              {{ session.displayName }}
            </n-button>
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
  height: 56px;
  padding: 0 20px;
  flex: none;
}

.brand-name {
  font-size: 15px;
}

.quota {
  display: flex;
  flex-direction: column;
  gap: 6px;
  margin-top: auto;
  padding: 14px 20px 18px;
  border-top: 1px solid var(--n-border-color);
}

.header {
  display: flex;
  align-items: center;
  justify-content: space-between;
  height: 56px;
  padding: 0 20px;
}

.content {
  padding: 16px;
}
</style>
