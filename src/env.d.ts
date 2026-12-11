/// <reference types="vite/client" />

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<{}, {}, any>;
  export default component;
}

declare module '*/pikpak-core.js' {
  export function handlePikPakRequest(request: Request, env?: Record<string, unknown>): Promise<Response>;
}
