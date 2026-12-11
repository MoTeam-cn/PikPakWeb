<script setup lang="ts">
import { NButton, NIcon, NSpace } from 'naive-ui';
import { ArrowBackOutline } from '@vicons/ionicons5';
import { useRouter } from 'vue-router';

defineProps<{ title: string; subtitle?: string; back?: boolean }>();
</script>

<template>
  <div class="header pe-panel">
    <n-button v-if="back" quaternary circle size="small" @click="useRouter().back()">
      <template #icon><n-icon><arrow-back-outline /></n-icon></template>
    </n-button>
    <div>
      <div class="title">{{ title }}</div>
      <div v-if="subtitle" class="pe-muted">{{ subtitle }}</div>
    </div>
    <n-space v-if="$slots.actions" style="margin-left: auto" :wrap="false">
      <slot name="actions" />
    </n-space>
  </div>
</template>

<style scoped lang="scss">
@use '@/styles/variables' as *;
@use '@/styles/mixins' as *;

.header {
  @include flex-row(12px);
  padding: 12px 16px;

  .title {
    font-size: 16px;
    font-weight: 600;
    line-height: 1.2;
  }
}
</style>
