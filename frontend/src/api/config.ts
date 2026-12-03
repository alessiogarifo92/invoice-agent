// Where the API lives. The container image (K1) writes it at start-up into /config.js as
// window.__APP_CONFIG__ = {apiUrl: "..."}, so one image serves any environment; Cloudflare
// Pages ships public/config.js, which sets nothing, and keeps the build-time VITE_API_URL.

export interface AppConfig {
  apiUrl?: string;
}

// The compose stack's API, when neither is set.
export const DEFAULT_API_URL = "http://localhost:8000";

export function resolveApiUrl(runtime: AppConfig | undefined, buildTime: string | undefined): string {
  const fromRuntime = typeof runtime?.apiUrl === "string" ? runtime.apiUrl.trim() : "";
  return fromRuntime || (buildTime ?? DEFAULT_API_URL);
}
