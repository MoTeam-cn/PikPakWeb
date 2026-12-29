<script setup lang="ts">
import { computed, onBeforeUnmount, onMounted } from 'vue';
import { RouterView, useRoute, useRouter } from 'vue-router';
import { NButton, NDropdown, NIcon, NMenu, NTag, NTooltip, useMessage, type DropdownGroupOption, type DropdownOption, type MenuOption } from 'naive-ui';
import { ChevronDownOutline, MoonOutline, SunnyOutline } from '@vicons/ionicons5';
import { onAuthExpired } from '@/api/client';
import { useFilesStore } from '@/stores/files';
import { useSessionStore } from '@/stores/session';
import { useUiStore } from '@/stores/ui';
import { formatBytes } from '@/utils/format';

/**
 * 外壳：两行吸顶 —— 上面一行品牌 / 容量 / 账号，下面一行横排导航。
 * 内容区给满宽度、最大 1600 居中，滚动交给窗口（sticky 才能可靠置顶）。
 */
const session = useSessionStore();
const ui = useUiStore();
const files = useFilesStore();
const router = useRouter();
const route = useRoute();
const message = useMessage();

const menuOptions: MenuOption[] = [
  { label: '我的文件', key: 'files' },
  { label: '回收站', key: 'trash' },
  { label: '离线下载', key: 'offline' },
  { label: '账号', key: 'account' },
  { label: '设置', key: 'settings' },
];

const activeKey = computed(() => (typeof route.name === 'string' ? route.name : 'files'));

const userMenu = computed<Array<DropdownOption | DropdownGroupOption>>(() => {
  const entries: DropdownOption[] = session.accounts.map((entry) => ({
    label: (entry.id === session.activeAccountId ? '● ' : '○ ') + session.accountLabel(entry),
    key: 'switch:' + entry.id,
  }));
  return [
    ...(entries.length > 1
      ? [{ type: 'group', key: 'account-switch', label: '切换账号', children: entries } as DropdownGroupOption]
      : []),
    { label: '账号信息', key: 'account' },
    { label: '添加账号', key: 'add-account' },
    { label: '账号管理', key: 'accounts' },
    { label: '设置', key: 'settings' },
    { label: '下载器配置', key: 'settings-downloaders' },
    { type: 'divider', key: 'd1' },
    { label: entries.length > 1 ? '退出当前账号' : '退出登录', key: 'logout' },
  ];
});

const quotaText = computed(() => {
  const quota = session.quota;
  if (!quota) return '';
  return formatBytes(quota.usage) + ' / ' + formatBytes(quota.limit);
});

const vipExpiry = computed(() => {
  const raw = session.vip?.expire;
  if (!raw) return '';
  return String(raw).slice(0, 10);
});

function onMenu(key: string) {
  if (key !== route.name) void router.push({ name: key });
}

function accountLabelOf(id: string): string {
  const entry = session.accounts.find((item) => item.id === id);
  return entry ? session.accountLabel(entry) : '账号';
}

/** 切换/退出账号后，文件列表必须清空重拉，否则会留着上一个账号的目录 */
function reloadAfterSwitch() {
  files.reset();
  if (route.name === 'files') void files.load();
  else void router.replace({ name: 'files' });
}

async function onUserMenu(key: string) {
  if (key === 'logout') {
    const leavingName = session.displayName;
    session.logout();
    if (session.isLoggedIn) {
      message.success('已退出 ' + leavingName + '，当前账号：' + session.displayName);
      reloadAfterSwitch();
      void session.refreshAccount();
    } else {
      message.success('已退出登录');
      files.reset();
      void router.push({ name: 'login' });
    }
    return;
  }
  if (key.startsWith('switch:')) {
    const id = key.slice(7);
    if (id === session.activeAccountId) return;
    const label = accountLabelOf(id);
    await session.switchAccount(id);
    reloadAfterSwitch();
    message.success('已切换到 ' + label);
    return;
  }
  if (key === 'add-account') {
    void router.push({ name: 'login', query: { add: '1', redirect: route.fullPath } });
    return;
  }
  if (key === 'settings-downloaders') {
    void router.push({ name: 'settings', query: { focus: 'downloaders' } });
    return;
  }
  void router.push({ name: key });
}

onMounted(() => {
  if (session.isLoggedIn && !session.quota) void session.refreshAccount();
});

const offAuthExpired = onAuthExpired(() => {
  files.reset();
  if (session.isLoggedIn) {
    // 一个账号的刷新令牌失效时，账本已经切到剩下的账号
    message.warning('当前账号登录已失效，已切换到 ' + session.displayName);
    reloadAfterSwitch();
    void session.refreshAccount();
  } else {
    message.error('登录状态已失效，请重新登录');
    void router.replace({ name: 'login', query: { redirect: route.fullPath } });
  }
});

onBeforeUnmount(offAuthExpired);
</script>

<template>
  <div class="app-shell">
    <header class="app-header">
      <div class="app-header-row">
        <img class="brand-mark" src="/icon-192.png" alt="" width="22" height="22" />
        <strong class="brand-name">PikPak Edge</strong>
        <span class="brand-tag mono">非官方</span>

        <span class="grow" />

        <n-tooltip v-if="quotaText" placement="bottom">
          <template #trigger>
            <span class="quota mono">{{ quotaText }}</span>
          </template>
          存储空间
        </n-tooltip>

        <n-tooltip v-if="session.isVip" placement="bottom">
          <template #trigger>
            <n-tag size="tiny" type="warning" :bordered="false">VIP</n-tag>
          </template>
          {{ vipExpiry ? '到期 ' + vipExpiry : '会员账号' }}
        </n-tooltip>

        <n-tooltip placement="bottom">
          <template #trigger>
            <n-button quaternary circle size="tiny" aria-label="切换主题" @click="ui.toggleTheme()">
              <template #icon>
                <n-icon :size="15"><component :is="ui.isDark ? SunnyOutline : MoonOutline" /></n-icon>
              </template>
            </n-button>
          </template>
          {{ ui.isDark ? '切换到浅色模式' : '切换到深色模式' }}
        </n-tooltip>

        <n-dropdown :options="userMenu" trigger="click" placement="bottom-end" @select="onUserMenu">
          <button class="user-chip" type="button" :title="'已登录 ' + session.accounts.length + ' 个账号'">
            <span class="user-name">{{ session.displayName }}</span>
            <span v-if="session.accounts.length > 1" class="user-count mono">{{ session.accounts.length }}</span>
            <n-icon :size="12" class="user-caret"><chevron-down-outline /></n-icon>
          </button>
        </n-dropdown>
      </div>

      <nav class="app-header-nav">
        <n-menu
          mode="horizontal"
          :value="activeKey"
          :options="menuOptions"
          :responsive="false"
          @update:value="onMenu"
        />
      </nav>
    </header>

    <main class="app-main">
      <router-view />
    </main>
  </div>
</template>

<style scoped lang="scss">
.app-shell {
  display: flex;
  flex-direction: column;
  min-height: 100vh;
}

/*
 * 顶栏照 claude-gateway 的做法：半透明底 + 模糊，滚动时内容从下面穿过去，
 * 只留一条 1px 分隔线；品牌标志不做成彩色圆角色块。
 */
.app-header {
  position: sticky;
  top: 0;
  z-index: 200;
  background: color-mix(in srgb, var(--app-bg) 92%, transparent);
  backdrop-filter: blur(10px);
  border-bottom: 1px solid var(--app-border-soft);
}

.app-header-row {
  display: flex;
  align-items: center;
  gap: 9px;
  max-width: 1600px;
  margin: 0 auto;
  padding: 7px 20px;
  min-width: 0;
}

.brand-mark {
  flex: none;
  width: 22px;
  height: 22px;
  border-radius: 6px;
}

.brand-name {
  font-size: 15px;
  font-weight: 600;
  letter-spacing: 0.3px;
  white-space: nowrap;
}

.brand-tag {
  margin-left: 1px;
  padding: 1px 5px;
  border: 1px solid var(--app-border);
  border-radius: 4px;
  color: var(--app-text-3);
  font-size: 10.5px;
  line-height: 1.45;
  letter-spacing: 0.02em;
  white-space: nowrap;
}

.quota {
  color: var(--app-text-2);
  font-size: 11px;
  letter-spacing: 0.01em;
  white-space: nowrap;
}

.user-chip {
  display: inline-flex;
  align-items: center;
  gap: 4px;
  padding: 3px 6px;
  border: 0;
  border-radius: 6px;
  background: transparent;
  color: var(--app-text-2);
  font: inherit;
  font-size: 12.5px;
  cursor: pointer;
}

.user-chip:hover {
  background: var(--app-hover);
  color: var(--app-text);
}

.user-caret {
  color: var(--app-text-3);
}

.user-count {
  display: inline-flex;
  align-items: center;
  justify-content: center;
  min-width: 15px;
  height: 15px;
  padding: 0 4px;
  border-radius: 999px;
  background: var(--app-brand);
  color: #fff;
  font-size: 10px;
  line-height: 1;
}

.app-header-nav {
  max-width: 1600px;
  margin: 0 auto;
  padding: 0 10px;
  overflow-x: auto;
  scrollbar-width: none;
}

.app-header-nav::-webkit-scrollbar {
  display: none;
}

.app-header-nav :deep(.n-menu) {
  --n-item-height: 34px;
  flex-wrap: nowrap;
}

.app-header-nav :deep(.n-menu-item) {
  flex: 0 0 auto;
}

.app-header-nav :deep(.n-menu-item-content-header) {
  white-space: nowrap;
}

/* 选中项只变文字色，不加下划线/底色 —— 下划线是「后台模板」最明显的记号 */
.app-header-nav :deep(.n-menu-item-content--selected) {
  box-shadow: none;
}

.app-main {
  display: flex;
  flex: 1 1 auto;
  flex-direction: column;
  width: 100%;
  max-width: 1600px;
  margin: 0 auto;
  padding: 16px 20px 0;
  min-height: 0;
}

@media (max-width: 720px) {
  .app-header-row {
    gap: 7px;
    padding: 6px 12px;
  }

  .app-header-nav {
    padding: 0 8px;
  }

  .brand-tag,
  .quota {
    display: none;
  }

  .app-main {
    padding: 10px 10px calc(10px + env(safe-area-inset-bottom));
  }
}

/* 窄屏把导航压进一屏：默认 20px 内边距会让「设置」溢出 */
@media (max-width: 480px) {
  .app-header-nav :deep(.n-menu) {
    width: 100%;
    justify-content: space-between;
  }

  .app-header-nav :deep(.n-menu-item-content) {
    padding: 0 11px !important;
  }

  .app-header-nav :deep(.n-menu-item-content-header) {
    font-size: 12.5px;
  }

  .app-header-row {
    padding-left: max(10px, env(safe-area-inset-left));
    padding-right: max(10px, env(safe-area-inset-right));
  }
}

/* 320px 的老机型：5 个导航项按 11px 内边距会溢出 9px，再收一档 */
@media (max-width: 360px) {
  .app-header-row {
    gap: 5px;
  }

  .brand-name {
    font-size: 14px;
  }

  .user-chip {
    padding: 3px 4px;
    font-size: 12px;
    min-width: 0;
  }

  .user-name {
    max-width: 72px;
    overflow: hidden;
    text-overflow: ellipsis;
    white-space: nowrap;
  }

  .app-header-nav :deep(.n-menu-item-content) {
    padding: 0 7px !important;
  }

  .app-header-nav :deep(.n-menu-item-content-header) {
    font-size: 12px;
  }
}
</style>
