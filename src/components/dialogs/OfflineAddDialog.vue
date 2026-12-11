<script setup lang="ts">
import { computed, ref, watch } from 'vue';
import { NButton, NFlex, NForm, NFormItem, NInput, NModal, NTag, NText } from 'naive-ui';

const props = defineProps<{ show: boolean; folderName?: string; loading?: boolean }>();
const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'submit', urls: string[]): void;
}>();

const text = ref('');

watch(
  () => props.show,
  (visible) => {
    if (visible) text.value = '';
  },
);

const urls = computed(() =>
  text.value
    .split('\n')
    .map((line) => line.trim())
    .filter(Boolean),
);

function submit() {
  if (!urls.value.length) return;
  emit('submit', urls.value);
}
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    title="离线下载"
    style="width: 560px"
    @update:show="emit('update:show', $event)"
  >
    <n-form @submit.prevent="submit">
      <n-form-item label="保存到">
        <n-tag :bordered="false" type="success" size="small">{{ props.folderName || '我的文件' }}</n-tag>
      </n-form-item>
      <n-form-item label="下载链接（每行一条，支持磁力链接 / HTTP / ED2K / 迅雷）">
        <n-input
          v-model:value="text"
          type="textarea"
          :autosize="{ minRows: 5, maxRows: 12 }"
          placeholder="magnet:?xt=urn:btih:...&#10;https://example.com/file.iso"
          autofocus
        />
      </n-form-item>
      <n-text depth="3" style="font-size: 12px">已识别 {{ urls.length }} 条链接</n-text>
    </n-form>
    <template #footer>
      <n-flex justify="end" :size="8">
        <n-button :disabled="props.loading" @click="emit('update:show', false)">取消</n-button>
        <n-button type="primary" :loading="props.loading" :disabled="!urls.length" @click="submit">
          添加 {{ urls.length || '' }} 个任务
        </n-button>
      </n-flex>
    </template>
  </n-modal>
</template>
