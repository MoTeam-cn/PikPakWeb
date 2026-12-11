<script setup lang="ts">
import { ref, watch } from 'vue';
import { NButton, NFlex, NForm, NFormItem, NInput, NModal, NText } from 'naive-ui';

export interface HashPayload {
  name: string;
  size: string;
  hash: string;
}

const props = defineProps<{ show: boolean; folderName?: string; loading?: boolean }>();
const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'submit', payload: HashPayload): void;
}>();

const form = ref<HashPayload>({ name: '', size: '', hash: '' });

watch(
  () => props.show,
  (visible) => {
    if (visible) form.value = { name: '', size: '', hash: '' };
  },
);

function submit() {
  const name = form.value.name.trim();
  const size = form.value.size.trim();
  const hash = form.value.hash.trim().toUpperCase();
  if (!name || !size || !hash) return;
  emit('submit', { name, size, hash });
}
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    title="秒传导入（特征码）"
    style="width: 520px"
    @update:show="emit('update:show', $event)"
  >
    <n-form label-placement="top" @submit.prevent="submit">
      <n-form-item label="保存到">
        <n-text depth="3">{{ props.folderName || '我的文件' }}</n-text>
      </n-form-item>
      <n-form-item label="文件名（含扩展名）">
        <n-input v-model:value="form.name" placeholder="例如：某部电影.mp4" />
      </n-form-item>
      <n-form-item label="文件大小（字节）">
        <n-input v-model:value="form.size" placeholder="例如：1073741824" />
      </n-form-item>
      <n-form-item label="Gcid（SHA1 特征码）">
        <n-input v-model:value="form.hash" placeholder="40 位十六进制" />
      </n-form-item>
      <n-text depth="3" style="font-size: 12px">上游存在同 hash 文件时会立即完成，不消耗流量。</n-text>
    </n-form>
    <template #footer>
      <n-flex justify="end" :size="8">
        <n-button :disabled="props.loading" @click="emit('update:show', false)">取消</n-button>
        <n-button type="primary" :loading="props.loading" @click="submit">导入</n-button>
      </n-flex>
    </template>
  </n-modal>
</template>
