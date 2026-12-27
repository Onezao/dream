/** (c) 2024-2026 Topee (https://topee.top). All rights reserved. Proprietary and confidential. */

/// <reference types="vite/client" />
/// <reference types="vite-plugin-pwa/client" />

interface ImportMetaEnv {
  readonly VITE_ICP_NUMBER?: string;
  readonly VITE_PSB_ICP_NUMBER?: string;
}

interface ImportMeta {
  readonly env: ImportMetaEnv;
}

declare const __APP_VERSION__: string;
declare const APP_ENV: 'test' | 'product';

declare module '*.vue' {
  import type { DefineComponent } from 'vue';
  const component: DefineComponent<{}, {}, any>;
  export default component;
}
