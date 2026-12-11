<script setup lang="ts">
import { ref, watch } from 'vue';
import { NButton, NFlex, NForm, NFormItem, NInput, NModal } from 'naive-ui';

const props = defineProps<{ show: boolean; loading?: boolean }>();
const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'submit', name: string): void;
}>();

const name = ref('');
const touched = ref(false);

watch(
  () => props.show,
  (visible) => {
    if (visible) {
      name.value = '';
      touched.value = false;
    }
  },
);

const invalid = () => touched.value && !name.value.trim();

function submit() {
  touched.value = true;
  if (!name.value.trim()) return;
  emit('submit', name.value.trim());
}
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    title="新建文件夹"
    style="width: 420px"
    :mask-closable="!props.loading"
    @update:show="emit('update:show', $event)"
  >
    <n-form @submit.prevent="submit">
      <n-form-item
        label="文件夹名称"
        :validation-status="invalid() ? 'error' : undefined"
        :feedback="invalid() ? '名称不能为空' : undefined"
      >
        <n-input v-model:value="name" placeholder="例如：电影" maxlength="120" show-count autofocus @keyup.enter="submit" />
      </n-form-item>
    </n-form>
    <template #footer>
      <n-flex justify="end" :size="8">
        <n-button :disabled="props.loading" @click="emit('update:show', false)">取消</n-button>
        <n-button type="primary" :loading="props.loading" @click="submit">创建</n-button>
      </n-flex>
    </template>
  </n-modal>
</template>
