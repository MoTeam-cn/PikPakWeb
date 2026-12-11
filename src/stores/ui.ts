import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';

export type ThemeMode = 'light' | 'dark' | 'system';
type ViewStyle = 'list' | 'grid';

const PREFS_KEY = 'pikpak-edge.prefs.v1';

interface Prefs {
  theme: ThemeMode;
  collapsed: boolean;
  view: ViewStyle;
  proxyDownload: boolean;
}

function readPrefs(): Prefs {
  const fallback: Prefs = { theme: 'system', collapsed: false, view: 'list', proxyDownload: true };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    return { ...fallback, ...(JSON.parse(raw) as Partial<Prefs>) };
  } catch {
    return fallback;
  }
}

export const useUiStore = defineStore('ui', () => {
  const prefs = readPrefs();
  const theme = ref<ThemeMode>(prefs.theme);
  const collapsed = ref(prefs.collapsed);
  const view = ref<ViewStyle>(prefs.view);
  const proxyDownload = ref(prefs.proxyDownload);
  const systemDark = ref(false);

  if (typeof window !== 'undefined' && window.matchMedia) {
    const media = window.matchMedia('(prefers-color-scheme: dark)');
    systemDark.value = media.matches;
    media.addEventListener('change', (event) => {
      systemDark.value = event.matches;
    });
  }

  const isDark = computed(() => (theme.value === 'system' ? systemDark.value : theme.value === 'dark'));

  watch(
    [theme, collapsed, view, proxyDownload],
    () => {
      const payload: Prefs = {
        theme: theme.value,
        collapsed: collapsed.value,
        view: view.value,
        proxyDownload: proxyDownload.value,
      };
      try {
        localStorage.setItem(PREFS_KEY, JSON.stringify(payload));
      } catch {
        /* 忽略 */
      }
    },
    { deep: true },
  );

  watch(
    isDark,
    (dark) => {
      document.documentElement.dataset.theme = dark ? 'dark' : 'light';
    },
    { immediate: true },
  );

  function toggleTheme() {
    theme.value = isDark.value ? 'light' : 'dark';
  }

  return { theme, collapsed, view, proxyDownload, isDark, systemDark, toggleTheme };
});
