<script setup lang="ts">
import { computed } from 'vue';
import {
  NConfigProvider,
  NDialogProvider,
  NGlobalStyle,
  NLoadingBarProvider,
  NMessageProvider,
  NNotificationProvider,
  darkTheme,
  dateZhCN,
  zhCN,
} from 'naive-ui';
import { themeOverrides } from '@/styles/theme';
import { useUiStore } from '@/stores/ui';

const ui = useUiStore();
const theme = computed(() => (ui.isDark ? darkTheme : null));
const overrides = computed(() => themeOverrides(ui.isDark));
</script>

<template>
  <n-config-provider :theme="theme" :theme-overrides="overrides" :locale="zhCN" :date-locale="dateZhCN">
    <n-global-style />
    <n-loading-bar-provider>
      <n-message-provider :max="4">
        <n-dialog-provider>
          <n-notification-provider :max="3">
            <router-view />
          </n-notification-provider>
        </n-dialog-provider>
      </n-message-provider>
    </n-loading-bar-provider>
  </n-config-provider>
</template>
