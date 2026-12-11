<script setup lang="ts">
import { computed, nextTick, ref, watch } from 'vue';
import { NButton, NFlex, NInput, NModal } from 'naive-ui';
import { parseHashLink } from '@/utils/hashLink';
import { formatBytes } from '@/utils/format';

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

const raw = ref('');
const input = ref<InstanceType<typeof NInput> | null>(null);
const parsed = computed(() => parseHashLink(raw.value));

watch(
  () => props.show,
  (visible) => {
    if (!visible) return;
    raw.value = '';
    void nextTick(() => input.value?.focus());
  },
);

function submit() {
  const result = parsed.value;
  if (!result.ok) return;
  emit('submit', result.value);
}
</script>

<template>
  <n-modal
    :show="props.show"
    preset="card"
    title="秒传导入"
    style="width: min(560px, calc(100vw - 24px))"
    @update:show="emit('update:show', $event)"
  >
    <div class="import-body">
      <p class="import-hint">
        粘贴整段秒传链接即可，不用再分别填文件名、大小和特征码。也识别「特征码 + 大小 + 文件名」的一行文本。
      </p>

      <n-input
        ref="input"
        v-model:value="raw"
        type="textarea"
        :rows="3"
        class="raw-input"
        placeholder="pikpak-edge://import?hash=…&size=…&name=…"
      />

      <div v-if="raw.trim()" class="parsed" :class="{ 'parsed--bad': !parsed.ok }">
        <template v-if="parsed.ok">
          <div class="parsed-row">
            <span class="parsed-label">文件</span>
            <span class="parsed-value" :title="parsed.value.name">{{ parsed.value.name }}</span>
          </div>
          <div class="parsed-row">
            <span class="parsed-label">大小</span>
            <span class="parsed-value mono">{{ formatBytes(parsed.value.size) }}</span>
          </div>
          <div class="parsed-row">
            <span class="parsed-label">特征码</span>
            <span class="parsed-value mono parsed-hash">{{ parsed.value.hash }}</span>
          </div>
        </template>
        <p v-else class="parsed-error">{{ parsed.error }}</p>
      </div>

      <p class="save-to">
        保存到 <span>{{ props.folderName || '我的文件' }}</span>
      </p>
    </div>

    <template #footer>
      <n-flex justify="end" :size="8">
        <n-button :disabled="props.loading" @click="emit('update:show', false)">取消</n-button>
        <n-button type="primary" :loading="props.loading" :disabled="!parsed.ok" @click="submit">导入</n-button>
      </n-flex>
    </template>
  </n-modal>
</template>

<style scoped lang="scss">
.import-body {
  display: flex;
  flex-direction: column;
  gap: 10px;
}

.import-hint {
  margin: 0;
  color: var(--app-text-3);
  font-size: 12px;
  line-height: 1.65;
}

.raw-input :deep(textarea) {
  font-family: var(--font-mono);
  font-size: 11.5px;
  line-height: 1.65;
}

.parsed {
  display: flex;
  flex-direction: column;
  gap: 4px;
  padding: 9px 10px;
  border: 1px solid var(--app-border-soft);
  border-radius: 6px;
  background: var(--app-surface-muted);
}

.parsed--bad {
  border-color: color-mix(in srgb, var(--app-error, #d03050) 34%, transparent);
  background: color-mix(in srgb, var(--app-error, #d03050) 6%, var(--app-surface));
}

.parsed-row {
  display: flex;
  align-items: baseline;
  gap: 8px;
  min-width: 0;
  font-size: 12px;
}

.parsed-label {
  flex: 0 0 40px;
  color: var(--app-text-3);
}

.parsed-value {
  flex: 1 1 auto;
  min-width: 0;
  overflow: hidden;
  text-overflow: ellipsis;
  white-space: nowrap;
}

.parsed-hash {
  font-size: 11px;
  color: var(--app-text-2);
}

.parsed-error {
  margin: 0;
  color: var(--app-error, #d03050);
  font-size: 12px;
  line-height: 1.55;
}

.save-to {
  margin: 0;
  color: var(--app-text-3);
  font-size: 11.5px;
}

.save-to span {
  color: var(--app-text-2);
}
</style>
