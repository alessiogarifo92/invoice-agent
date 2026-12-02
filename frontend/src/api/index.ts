import { createApi } from "./client";
import { resolveApiUrl } from "./config";

// Runtime config from /config.js (the container image) first, else the build-time API origin
// (the Render URL on Pages), else the compose stack's API.
export const api = createApi(resolveApiUrl(window.__APP_CONFIG__, import.meta.env.VITE_API_URL));
