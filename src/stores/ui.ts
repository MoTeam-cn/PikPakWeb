import { defineStore } from 'pinia';
import { computed, reactive, ref, watch } from 'vue';

export type ThemeMode = 'light' | 'dark' | 'system';

/** 下载源：站点代理（/api/stream）、域名直链、IP 直链 */
export type DownloadSource = 'proxy' | 'domain' | 'ip';

const PREFS_KEY = 'pikpak-edge.prefs.v1';

/** 外部下载器：地址可以是本机、局域网或公网 HTTP(S) 接口（由浏览器直连） */
export type DownloaderKey = 'gopeed' | 'aria2' | 'motrix';

export interface DownloaderSettings {
  gopeedUrl: string;
  gopeedToken: string;
  /** 保存根目录（可选）。Gopeed 留空时自动读取它的默认下载目录 */
  gopeedDir: string;
  aria2Url: string;
  aria2Secret: string;
  aria2Dir: string;
  motrixUrl: string;
  motrixSecret: string;
  motrixDir: string;
  /** 下载线程数：Gopeed connections / aria2 split + max-connection-per-server；默认 64 */
  threads: number;
  /** 下载请求 User-Agent；留空自动使用请求 PikPak API 的 UA（/api/health.user_agent） */
  userAgent: string;
}

export const DEFAULT_DOWNLOADERS: DownloaderSettings = {
  gopeedUrl: 'http://127.0.0.1:9999',
  gopeedToken: '',
  gopeedDir: '',
  aria2Url: 'http://127.0.0.1:6800/jsonrpc',
  aria2Secret: '',
  aria2Dir: '',
  motrixUrl: 'http://127.0.0.1:16800/jsonrpc',
  motrixSecret: '',
  motrixDir: '',
  threads: 64,
  userAgent: '',
};

interface Prefs {
  theme: ThemeMode;
  collapsed: boolean;
  proxyDownload: boolean;
  downloadSource: DownloadSource;
  downloaders: DownloaderSettings;
}

function readPrefs(): Prefs {
  const fallback: Prefs = {
    theme: 'dark',
    collapsed: false,
    proxyDownload: true,
    downloadSource: 'proxy',
    downloaders: { ...DEFAULT_DOWNLOADERS },
  };
  try {
    const raw = localStorage.getItem(PREFS_KEY);
    if (!raw) return fallback;
    const parsed = JSON.parse(raw) as Partial<Prefs> & { downloaders?: Partial<DownloaderSettings> };
    return {
      ...fallback,
      ...parsed,
      downloaders: { ...DEFAULT_DOWNLOADERS, ...(parsed.downloaders || {}) },
    };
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
  const downloaders = reactive<DownloaderSettings>({ ...prefs.downloaders });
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
    [theme, collapsed, proxyDownload, downloadSource, downloaders],
    () => {
      const payload: Prefs = {
        theme: theme.value,
        collapsed: collapsed.value,
        proxyDownload: proxyDownload.value,
        downloadSource: downloadSource.value,
        downloaders: { ...downloaders },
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

  function resetDownloaders() {
    Object.assign(downloaders, DEFAULT_DOWNLOADERS);
  }

  return {
    theme,
    collapsed,
    proxyDownload,
    downloadSource,
    downloaders,
    isDark,
    systemDark,
    toggleTheme,
    setDownloadSource,
    resetDownloaders,
  };
});