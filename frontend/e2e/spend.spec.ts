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

test("a blocked invoice without a readable amount is listed but never summed (#84)", async ({ page }, testInfo) => {
  const base = spendFor();
  const unreadable = {
    ...base.blocked_invoices[0],
    invoice_id: "00000000-0000-4000-8000-000000000999",
    vendor_vat_id: null,
    vendor_name: null,
    invoice_number: null,
    issue_date: null,
    total: null,
    currency: null,
    top_flag: "injection_suspected",
  };
  const body = {
    ...base,
    excluded: { ...base.excluded, blocked_unreadable: 1 },
    blocked_flags: { ...base.blocked_flags, injection_suspected: (base.blocked_flags.injection_suspected ?? 0) + 1 },
    blocked_invoices: [unreadable, ...base.blocked_invoices],
    blocked_total: base.blocked_total + 1,
  };
  await mockApi(page, { spend: (route) => json(route, 200, body) });
  await page.goto("/spend");

  const band = page.getByTestId("spend-band");
  await expect(band).toContainText(`Stopped by the checks · ${body.blocked_total} invoices`);
  await expect(band).toContainText("1 invoice with an unreadable amount");
  await expect(page.getByTestId("not-counted")).toContainText(
    "1 blocked without a readable total (listed with the blocked ones)",
  );
  const first = page.getByTestId("blocked-list").getByRole("listitem").first();
  await expect(first).toContainText("Hidden or instruction-like text · unknown vendor");
  await expect(first).toContainText("amount unreadable");
  await page.getByTestId("blocked-list").screenshot({
    path: `../docs/test-evidence/84-spend-blocked-unreadable/blocked-${testInfo.project.name}.png`,
  });
});

test("the vendor ledger downloads as CSV (#88)", async ({ page }) => {
  await mockApi(page);
  await page.goto("/spend");
  const link = page.getByTestId("csv-link");
  await expect(link).toBeVisible();
  const [download] = await Promise.all([page.waitForEvent("download"), link.click()]);
  expect(download.suggestedFilename()).toBe("invoice-agent-spend-all.csv");
  const path = await download.path();
  const text = (await import("node:fs")).readFileSync(path, "utf8").replace(/^﻿/, "");
  const lines = text.split("\r\n");
  expect(lines[0]).toBe(
    "vendor_name,vat_id,known_vendor,currency,approved_amount,approved_count,waiting_amount,waiting_count,blocked_amount,blocked_count,total_amount,total_count",
  );
  expect(lines.length - 2).toBe(spendFor().vendors.length);
});
