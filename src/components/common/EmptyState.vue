<script setup lang="ts">
import { NButton, NEmpty } from 'naive-ui';

defineProps<{ text: string }>();
</script>

<template>
  <div class="state">
    <n-empty :description="text">
      <template v-if="$slots.default" #extra>
        <slot />
      </template>
    </n-empty>
  </div>
</template>

<style scoped lang="scss">
.state {
  padding: 56px 0;
}
</style>
