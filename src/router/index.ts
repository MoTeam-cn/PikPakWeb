import { createRouter, createWebHashHistory, createWebHistory, type RouteRecordRaw } from 'vue-router';
import { getSession } from '@/api/client';
import AppShell from '@/components/AppShell.vue';

const routes: RouteRecordRaw[] = [
  {
    path: '/login',
    name: 'login',
    component: () => import('@/views/LoginView.vue'),
    meta: { title: '登录', public: true },
  },
  {
    path: '/captcha-callback',
    name: 'captcha-callback',
    component: () => import('@/views/CaptchaCallbackView.vue'),
    meta: { title: '人机校验回调', public: true },
  },
  {
    path: '/',
    component: AppShell,
    children: [
      { path: '', redirect: '/files' },
      { path: 'files', name: 'files', component: () => import('@/views/FilesView.vue'), meta: { title: '我的文件' } },
      { path: 'offline', name: 'offline', component: () => import('@/views/OfflineView.vue'), meta: { title: '离线下载' } },
      { path: 'trash', name: 'trash', component: () => import('@/views/TrashView.vue'), meta: { title: '回收站' } },
      { path: 'account', name: 'account', component: () => import('@/views/AccountView.vue'), meta: { title: '账号' } },
      { path: 'accounts', name: 'accounts', component: () => import('@/views/AccountsView.vue'), meta: { title: '账号管理' } },
      { path: 'settings', name: 'settings', component: () => import('@/views/SettingsView.vue'), meta: { title: '设置' } },
    ],
  },
  { path: '/:pathMatch(.*)*', redirect: '/files' },
];

// 部署目标不保证支持 SPA 回退时，构建加 VITE_ROUTER_MODE=hash 即可切成 hash 路由
declare const __ROUTER_MODE_HASH__: boolean;
const useHash = typeof __ROUTER_MODE_HASH__ !== 'undefined' && __ROUTER_MODE_HASH__;

const router = createRouter({
  history: useHash ? createWebHashHistory() : createWebHistory(),
  routes,
});

router.beforeEach((to) => {
  const loggedIn = Boolean(getSession()?.access_token);
  if (!to.meta.public && !loggedIn) {
    return { name: 'login', query: { redirect: to.fullPath } };
  }
  // 已登录时仍允许用 /login?add=1 添加新账号
  if (to.name === 'login' && loggedIn && to.query.add !== '1') {
    return { name: 'files' };
  }
  return true;
});

router.afterEach((to) => {
  const title = typeof to.meta.title === 'string' ? to.meta.title : '';
  document.title = title ? title + ' · PikPak Edge' : 'PikPak Edge';
});

export default router;
