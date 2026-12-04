import vue from "@vitejs/plugin-vue";
import { defineConfig } from "vitest/config";

export default defineConfig({
  plugins: [vue()],
  // The Evaluation page (#74) bundles ../evals/results.json: let the dev server read it.
  server: {
    fs: { allow: [".", "../evals"] },
  },
  // Unit tests only; the Playwright specs in e2e/ run with `npm run e2e`.
  // `css.include`: let tokens.css through as text, so verdict.test.ts checks contrast on the real tokens.
  test: { environment: "jsdom", include: ["src/**/*.test.ts"], css: { include: [/tokens\.css/] } },
});
