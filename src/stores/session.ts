import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import {
  api,
  getActiveAccountId,
  getSession,
  listAccounts,
  onAccountsChange,
  onSessionChange,
  removeAccount as removeStoredAccount,
  setSession,
  switchAccount as switchStoredAccount,
  updateActiveSession,
  type StoredAccount,
} from '@/api/client';
import type { QuotaResult, Session, UserProfile, VipResult } from '@/api/types';

export const useSessionStore = defineStore('session', () => {
  const session = ref<Session | null>(getSession());
  const accounts = ref<StoredAccount[]>(listAccounts());
  const activeAccountId = ref<string | null>(getActiveAccountId());
  const pending = ref(false);
  const quota = ref<QuotaResult | null>(null);
  const vip = ref<VipResult | null>(null);
  const invite = ref<Record<string, unknown> | null>(null);

  let lastActiveId = getActiveAccountId();

  function syncAccounts() {
    accounts.value = listAccounts();
    activeAccountId.value = getActiveAccountId();
  }

  function clearAccountData() {
    quota.value = null;
    vip.value = null;
    invite.value = null;
  }

  onSessionChange((next) => {
    session.value = next;
    const nextActiveId = getActiveAccountId();
    if (nextActiveId !== lastActiveId) {
      lastActiveId = nextActiveId;
      clearAccountData();
    }
    syncAccounts();
  });
  onAccountsChange(syncAccounts);

  const isLoggedIn = computed(() => Boolean(session.value?.access_token));
  const user = computed<UserProfile | null>(() => session.value?.user ?? null);
  const displayName = computed(() => user.value?.name || user.value?.email || 'PikPak 用户');
  const avatar = computed(() => user.value?.picture || '');
  const isVip = computed(() => Boolean(vip.value && vip.value.status && vip.value.status !== 'NON_VIP'));

  function accountLabel(entry: StoredAccount): string {
    const profile = entry.session.user;
    return profile?.name || profile?.email || profile?.sub || 'PikPak 用户';
  }

  async function login(username: string, password: string, captchaToken?: string) {
    pending.value = true;
    try {
      const result = await api.login(username, password, captchaToken);
      setSession({
        access_token: result.access_token,
        refresh_token: result.refresh_token,
        expires_at: Date.now() + Math.max(60, result.expires_in || 7200) * 1000,
        device_id: result.device_id,
        user: result.user,
      });
      await refreshAccount();
    } finally {
      pending.value = false;
    }
  }

  async function loginWithTokens(tokens: {
    access_token: string;
    refresh_token: string;
    expires_in?: number;
    device_id?: string;
  }) {
    setSession({
      access_token: tokens.access_token,
      refresh_token: tokens.refresh_token,
      expires_at: Date.now() + Math.max(60, tokens.expires_in || 7200) * 1000,
      device_id: tokens.device_id,
      user: null,
    });
    try {
      const profile = await api.me();
      updateActiveSession({ user: profile });
    } catch {
      /* 资料拉取失败不阻断 */
    }
  }

  /** 切到账本里的另一个账号；账号数据由 onSessionChange 里统一清掉 */
  async function switchAccount(id: string) {
    if (id === activeAccountId.value) return;
    if (!switchStoredAccount(id)) return;
    await refreshAccount();
  }

  function removeAccount(id: string) {
    removeStoredAccount(id);
    if (isLoggedIn.value) void refreshAccount();
  }

  /** 退出当前账号（其他已登录账号保留，会自动切到第一个） */
  function logout() {
    if (activeAccountId.value) removeStoredAccount(activeAccountId.value);
    if (isLoggedIn.value) void refreshAccount();
    else clearAccountData();
  }

  async function refreshAccount() {
    if (!isLoggedIn.value) return;
    const [quotaResult, vipResult] = await Promise.allSettled([api.quota(), api.vip()]);
    if (quotaResult.status === 'fulfilled') quota.value = quotaResult.value;
    if (vipResult.status === 'fulfilled') vip.value = vipResult.value;
  }

  async function loadInvite() {
    const result = await api.invite();
    invite.value = result;
    return result;
  }

  return {
    session,
    accounts,
    activeAccountId,
    pending,
    quota,
    vip,
    invite,
    isLoggedIn,
    user,
    displayName,
    avatar,
    isVip,
    accountLabel,
    login,
    loginWithTokens,
    switchAccount,
    removeAccount,
    logout,
    refreshAccount,
    loadInvite,
  };
});
