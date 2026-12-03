/// <reference types="vite/client" />

declare module "*.vue" {
  import type { DefineComponent } from "vue";
  const component: DefineComponent<object, object, unknown>;
  export default component;
}

// Set by /config.js before the app loads (src/api/config.ts).
interface Window {
  __APP_CONFIG__?: import("./api/config").AppConfig;
}
