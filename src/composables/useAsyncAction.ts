import { ref } from 'vue';

/** 统一管理"提交中"状态，避免每个视图手写 busy + try/finally */
export function useAsyncAction() {
  const busy = ref(false);

  async function run<T>(fn: () => Promise<T>, onDone?: (result: T) => void): Promise<void> {
    busy.value = true;
    try {
      const result = await fn();
      onDone?.(result);
    } finally {
      busy.value = false;
    }
  }

  return { busy, run };
}
