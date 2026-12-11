import { defineStore } from 'pinia';
import { computed, ref } from 'vue';
import { api, getSession, setSession } from '@/api/client';
import { onSessionChange } from '@/api/client';
import type { QuotaResult, Session, UserProfile, VipResult } from '@/api/types';

export const useSessionStore = defineStore('session', () => {
  const session = ref<Session | null>(getSession());
  const pending = ref(false);
  const quota = ref<QuotaResult | null>(null);
  const vip = ref<VipResult | null>(null);
  const invite = ref<Record<string, unknown> | null>(null);

  onSessionChange((next) => {
    session.value = next;
  });

  const isLoggedIn = computed(() => Boolean(session.value?.access_token));
  const user = computed<UserProfile | null>(() => session.value?.user ?? null);
  const displayName = computed(() => user.value?.name || user.value?.email || 'PikPak 用户');
  const avatar = computed(() => user.value?.picture || '');
  const isVip = computed(() => Boolean(vip.value && vip.value.status && vip.value.status !== 'NON_VIP'));

  async function login(username: string, password: string, captchaToken?: string) {
    pending.value = true;
    // 先丢掉本地可能残留的旧会话：新登录和旧令牌不该有任何交集
    if (getSession()) setSession(null);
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
      setSession({ ...getSession()!, user: profile });
    } catch {
      /* 资料拉取失败不阻断 */
    }
  }

  function logout() {
    setSession(null);
    quota.value = null;
    vip.value = null;
    invite.value = null;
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
    pending,
    quota,
    vip,
    invite,
    isLoggedIn,
    user,
    displayName,
    avatar,
    isVip,
    login,
    loginWithTokens,
    logout,
    refreshAccount,
    loadInvite,
  };
});
