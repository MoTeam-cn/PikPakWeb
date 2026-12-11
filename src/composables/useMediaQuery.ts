import { onBeforeUnmount, onMounted, ref, type Ref } from 'vue';

/**
 * 响应式断点：组件里需要按宽度切换结构（而不是只改样式）时用它。
 * 初始值同步读一次 matchMedia，避免首帧按桌面渲染再跳成手机布局。
 */
export function useMediaQuery(query: string): Ref<boolean> {
  const matches = ref(typeof window !== 'undefined' && window.matchMedia ? window.matchMedia(query).matches : false);
  let media: MediaQueryList | null = null;

  function update() {
    matches.value = media ? media.matches : false;
  }

  onMounted(() => {
    media = window.matchMedia(query);
    update();
    media.addEventListener('change', update);
  });

  onBeforeUnmount(() => {
    media?.removeEventListener('change', update);
  });

  return matches;
}
