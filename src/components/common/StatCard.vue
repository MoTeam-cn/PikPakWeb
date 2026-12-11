<script setup lang="ts">
defineProps<{ label: string; value: string; hint?: string }>();
</script>

<template>
  <div class="stat pe-panel">
    <div class="label">{{ label }}</div>
    <div class="value">{{ value }}</div>
    <div v-if="hint" class="pe-muted">{{ hint }}</div>
  </div>
</template>

<style scoped lang="scss">
.stat {
  padding: 14px 16px;

  .label {
    font-size: 12px;
    color: var(--n-text-color-3, #888);
    margin-bottom: 4px;
  }

  .value {
    font-size: 20px;
    font-weight: 600;
    font-variant-numeric: tabular-nums;
  }
}
</style>
