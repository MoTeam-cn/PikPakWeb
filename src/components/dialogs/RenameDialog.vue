<script setup lang="ts">
import { ref, watch } from 'vue';
import { NButton, NForm, NFormItem, NInput, NModal } from 'naive-ui';

const props = defineProps<{ show: boolean; initial: string; loading?: boolean }>();
const emit = defineEmits<{
  (event: 'update:show', value: boolean): void;
  (event: 'submit', name: string): void;
}>();

const name = ref('');

watch(
  () => props.show,
  (visible) => {
    if (visible) name.value = props.initial;
  },
);

function submit() {
  const value = name.value.trim();
  if (!value || value === props.initial) {
    emit('update:show', false);
    return;
  }
  emit('submit', value);
}
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    title="重命名"
    style="width: 460px"
    @update:show="emit('update:show', $event)"
  >
    <n-form @submit.prevent="submit">
      <n-form-item label="新名称">
        <n-input v-model:value="name" maxlength="200" show-count autofocus @keyup.enter="submit" />
      </n-form-item>
    </n-form>
    <template #footer>
      <div class="pe-row" style="justify-content: flex-end">
        <n-button :disabled="props.loading" @click="emit('update:show', false)">取消</n-button>
        <n-button type="primary" :loading="props.loading" @click="submit">保存</n-button>
      </div>
    </template>
  </n-modal>
</template>
