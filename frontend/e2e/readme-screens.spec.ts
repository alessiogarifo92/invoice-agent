// The README's screenshots (#83), from the mocked API (synthetic data only). Skipped unless
// README_SCREENS=1, so the normal e2e run never rewrites docs/media/screens:
//   README_SCREENS=1 npx playwright test e2e/readme-screens.spec.ts --project desktop
import { test } from "@playwright/test";

import { CARDS, json, mockApi, uuid } from "./mocks";

test.skip(!process.env.README_SCREENS, "set README_SCREENS=1 to regenerate the README screenshots");

const SCREENS: [name: string, path: string, height?: number][] = [
  ["inbox", "/", 1400],
  ["case", `/invoices/${uuid(37)}`],
  ["spend", "/spend"],
  ["evaluation", "/evaluation"],
];

// The README shows a working day, not the "daily budget used up" banner.
const LIST = CARDS.filter((c) => c.status !== "awaiting_quota");

for (const [name, path, height = 860] of SCREENS) {
  test(`README screen: ${name}`, async ({ page }, testInfo) => {
    test.skip(testInfo.project.name !== "desktop", "desktop only");
    await page.setViewportSize({ width: 1280, height });
    await mockApi(page, {
      list: (route) => json(route, 200, { items: LIST, total: LIST.length, limit: 100, offset: 0 }),
    });
    await page.goto(path);
    await page.getByRole("heading", { level: 1 }).first().waitFor();
    await page.waitForLoadState("networkidle");
    await page.evaluate(() => document.fonts.ready);
    await page.screenshot({ path: `../docs/media/screens/${name}.png`, animations: "disabled" });
  });
}
