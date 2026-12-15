// Spend by vendor (#81): the overview and one vendor's page on the mocked API, desktop and phone.
import { expect, test } from "@playwright/test";

import { expectTouchTargets, shot } from "./helpers";
import { json, mockApi, watchConsole } from "./mocks";
import { spendFor } from "./spendFixture";

test("the overview shows the band, tiles, blocked list, ledger and months", async ({ page }, testInfo) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "Spend", exact: true }).click();
  await expect(page).toHaveURL(/\/spend$/);
  await expect(page).toHaveTitle("Spend by vendor · invoice-agent");

  const data = spendFor();
  await expect(page.getByTestId("spend-band")).toContainText(`Stopped by the checks · ${data.blocked_total} invoices`);
  await expect(page.getByTestId("spend-band")).toContainText("bank account changed (1)");
  await expect(page.getByTestId("tiles").getByRole("listitem")).toHaveCount(3);
  await expect(page.getByTestId("not-counted")).toContainText("Not counted");
  await expect(page.getByTestId("blocked-list").getByRole("link")).toHaveCount(data.blocked_total);
  await expect(page.getByTestId("ledger-row")).toHaveCount(8);
  await expect(page.getByTestId("month-chart")).toBeVisible();
  await expectTouchTargets(page);
  await shot(page, testInfo, "spend");

  await page.getByTestId("more-vendors").click();
  await expect(page.getByTestId("ledger-row")).toHaveCount(12);
  await page.getByTestId("chart-toggle").click();
  await expect(page.getByTestId("month-table")).toContainText("Jan 2026");
  expect(problems).toEqual([]);
});

test("a vendor row opens that vendor's page with its invoices", async ({ page }, testInfo) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await page.goto("/spend");
  const first = spendFor().vendors[0];
  await page.getByTestId("ledger-row").first().click();
  await expect(page).toHaveURL(new RegExp(`/spend/${first.vat_id}$`));
  await expect(page.getByTestId("spend-title")).toHaveText(first.name ?? first.vat_id);
  await expect(page.getByTestId("vendor-invoices").getByTestId("case-card")).toHaveCount(first.count);
  await expectTouchTargets(page);
  await shot(page, testInfo, "spend-vendor");
  await page.getByRole("link", { name: "← All vendors" }).click();
  await expect(page).toHaveURL(/\/spend$/);
  expect(problems).toEqual([]);
});

test("nothing checked yet shows the empty state", async ({ page }) => {
  await mockApi(page, {
    spend: (route) => json(route, 200, { ...spendFor(), currencies: [], vendors: [], months: [], blocked_flags: {}, blocked_invoices: [], blocked_total: 0, years: [] }),
  });
  await page.goto("/spend");
  await expect(page.getByTestId("spend-empty")).toContainText("Nothing to add up yet");
});
