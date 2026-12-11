/**
 * 表格内高。
 *
 * 列表页不能让表格自己长——几百行会把整页撑长，顶栏和页头被推走。
 * 这里按视口算一个固定最大高度，让表格内部纵向滚动；offset 是「表格以外」占掉的高度
 * （顶栏 + 页头 + 指标条 + 卡头 + 卡底 + 底部留白），min 保证小窗口下至少还有几行可见。
 */
import { computed, onMounted, onUnmounted, ref } from 'vue';

export function useTableHeight(offset = 360, min = 200) {
  const vh = ref(typeof window === 'undefined' ? 900 : window.innerHeight);

  function onResize(): void {
    vh.value = window.innerHeight;
  }

  onMounted(() => window.addEventListener('resize', onResize));
  onUnmounted(() => window.removeEventListener('resize', onResize));

  return computed(() => Math.max(min, vh.value - offset));
}
