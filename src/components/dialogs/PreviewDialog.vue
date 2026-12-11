<script setup lang="ts">
import { computed } from 'vue';
import { NButton, NFlex, NModal, NSpin, NText } from 'naive-ui';
import { streamUrl } from '@/api/client';
import type { PikPakFile } from '@/api/types';
import { fileKindOf, formatBytes } from '@/utils/format';
import { pickLink } from '@/utils/links';

const props = defineProps<{ show: boolean; file: PikPakFile | null; proxy: boolean; loading?: boolean }>();
const emit = defineEmits<{ (event: 'update:show', value: boolean): void }>();

const kind = computed(() => (props.file ? fileKindOf(props.file) : 'other'));
const link = computed(() => (props.file ? pickLink(props.file) : ''));
const src = computed(() => {
  if (!link.value) return '';
  return props.proxy ? streamUrl(link.value, props.file?.name) : link.value;
});

function download() {
  if (!link.value || !props.file) return;
  const anchor = document.createElement('a');
  anchor.href = src.value;
  anchor.download = props.file.name;
  anchor.rel = 'noopener';
  document.body.appendChild(anchor);
  anchor.click();
  anchor.remove();
}
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    :title="props.file ? props.file.name : '预览'"
    style="width: min(1080px, 92vw)"
    @update:show="emit('update:show', $event)"
  >
    <div v-if="props.loading" style="padding: 48px; text-align: center">
      <n-spin size="large" />
    </div>
    <template v-else>
      <n-text v-if="!link" depth="3" style="display: block; padding: 32px; text-align: center">
        该文件暂无可用直链（可能是文件夹、未完成的任务或需要 VIP 权限）。
      </n-text>
      <video
        v-else-if="kind === 'video'"
        :src="src"
        controls
        autoplay
        style="width: 100%; max-height: 70vh; border-radius: 6px"
      />
      <audio v-else-if="kind === 'audio'" :src="src" controls style="width: 100%" />
      <img v-else-if="kind === 'image'" :src="src" alt="" style="width: 100%; max-height: 70vh; object-fit: contain" />
      <iframe v-else :src="src" style="width: 100%; height: 70vh; border: 0; border-radius: 6px" />
      <n-flex align="center" justify="space-between" style="margin-top: 12px">
        <n-text depth="3">{{ props.file ? formatBytes(props.file.size) : '' }}</n-text>
        <n-button v-if="link" type="primary" secondary @click="download">下载到本地</n-button>
      </n-flex>
    </template>
  </n-modal>
</template>
