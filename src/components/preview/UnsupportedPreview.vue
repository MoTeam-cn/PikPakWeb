<script setup lang="ts">
import { NButton, NIcon } from 'naive-ui';
import { DownloadOutline } from '@vicons/ionicons5';

/** Office / 压缩包 / 未知类型的兜底页：不假装能预览，只给明确出口 */
defineProps<{ ext?: string; reason?: string }>();
const emit = defineEmits<{ (event: 'download'): void }>();
</script>

<template>
  <div class="up">
    <div class="up-icon">{{ (ext || '?').toUpperCase() }}</div>
    <p class="up-title">这类文件暂不支持在线预览</p>
    <p class="up-text">{{ reason || '该格式需要本地应用打开，下载后使用对应软件查看。' }}</p>
    <n-button size="small" type="primary" @click="emit('download')">
      <template #icon><n-icon><download-outline /></n-icon></template>
      下载原文件
    </n-button>
  </div>
</template>

<style scoped lang="scss">
.up {
  display: flex;
  flex-direction: column;
  gap: 8px;
  align-items: center;
  justify-content: center;
  width: 100%;
  height: 100%;
  padding: 24px;
  text-align: center;
  background: #0b0d12;
}

.up-icon {
  display: flex;
  align-items: center;
  justify-content: center;
  width: 58px;
  height: 58px;
  margin-bottom: 4px;
  font-family: var(--font-mono);
  font-size: 13px;
  color: #8fa6cf;
  background: rgba(76, 141, 255, 0.08);
  border: 1px solid rgba(76, 141, 255, 0.2);
  border-radius: 12px;
}

.up-title {
  margin: 0;
  font-size: 13.5px;
  font-weight: 600;
  color: #e6e8ee;
}

.up-text {
  max-width: 380px;
  margin: 0 0 6px;
  font-size: 12.5px;
  line-height: 1.65;
  color: #8b93a7;
}
</style>
