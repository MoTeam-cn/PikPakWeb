import { defineStore } from 'pinia';
import { computed, ref, watch } from 'vue';

export type ThemeMode = 'light' | 'dark' | 'system';

/** 下载源：站点代理（/api/stream）、域名直链、IP 直链 */
export type DownloadSource = 'proxy' | 'domain' | 'ip';

const PREFS_KEY = 'pikpak-edge.prefs.v1';

interface Prefs {
  theme: ThemeMode;
  collapsed: boolean;
  proxyDownload: boolean;
  downloadSource: DownloadSource;
}

function readPrefs(): Prefs {
  const fallback: Prefs = { theme: 'dark', collapsed: false, proxyDownload: true, downloadSource: 'proxy' };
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
  const proxyDownload = ref(prefs.proxyDownload);
  const downloadSource = ref<DownloadSource>(prefs.downloadSource);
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
    [theme, collapsed, proxyDownload, downloadSource],
    () => {
      const payload: Prefs = {
        theme: theme.value,
        collapsed: collapsed.value,
        proxyDownload: proxyDownload.value,
        downloadSource: downloadSource.value,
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
      // 手机浏览器地址栏/状态栏跟着主题走，避免深色页面配一条白边
      const meta = document.querySelector('meta[name="theme-color"]');
      if (meta) meta.setAttribute('content', dark ? '#08090c' : '#f7f7f8');
    },
    { immediate: true },
  );

  function toggleTheme() {
    theme.value = isDark.value ? 'light' : 'dark';
  }

  function setDownloadSource(source: DownloadSource) {
    downloadSource.value = source;
  }

  return { theme, collapsed, proxyDownload, downloadSource, isDark, systemDark, toggleTheme, setDownloadSource };
});