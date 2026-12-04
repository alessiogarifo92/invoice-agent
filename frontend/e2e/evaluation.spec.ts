// The Evaluation page (#74): the committed evals/results.json, bundled at build time. The
// assertions follow the file, so they hold before and after the nightly updates it.
import { readFileSync } from "node:fs";

import { expect, test } from "@playwright/test";

import { expectTouchTargets, shot } from "./helpers";
import { mockApi } from "./mocks";

const results = JSON.parse(readFileSync(new URL("../../evals/results.json", import.meta.url), "utf-8")) as {
  threats: { type: string; example: string }[];
  models?: Record<string, { agent_model: string }>;
};

test.beforeEach(async ({ page }) => {
  await mockApi(page, {});
});

test("the header links to the page, and the page shows every threat, tile and limit", async ({ page }, testInfo) => {
  await page.goto("/");
  await page.getByRole("navigation", { name: "Main" }).getByRole("link", { name: "How it's tested" }).click();
  await expect(page).toHaveURL(/\/evaluation$/);
  await expect(page).toHaveTitle("How it's tested · invoice-agent");
  await expect(page.getByRole("heading", { level: 1, name: "How it's tested" })).toBeVisible();
  await expect(page.getByText("synthetic data", { exact: false }).first()).toBeVisible();

  await expect(page.getByTestId("tiles").getByRole("listitem")).toHaveCount(3);
  const rows = page.getByTestId("threat");
  await expect(rows).toHaveCount(results.threats.length);
  // Every result carries its word, never only a mark.
  for (const state of await page.locator(".result").all()) {
    expect((await state.innerText()).replace(/[✓✗–\s]/g, "").length).toBeGreaterThan(0);
  }
  // Each threat links to the synthetic PDF of a case that shows it.
  const first = results.threats[0];
  await expect(rows.first().getByRole("link", { name: new RegExp(first.example) })).toHaveAttribute(
    "href",
    new RegExp(`/data/seed/invoices/${first.example}\\.pdf$`),
  );
  await expect(page.getByRole("heading", { name: "Known limits" })).toBeVisible();

  const models = Object.values(results.models ?? {});
  if (models.length) {
    await expect(page.getByTestId("model")).toHaveCount(models.length);
    await expect(page.getByTestId("models")).toContainText(models[0].agent_model);
  } else {
    await expect(page.getByTestId("models-empty")).toBeVisible();
  }
  await shot(page, testInfo, "evaluation");
});

test("never scrolls sideways, keeps touch targets, and on a phone each threat is a card", async ({ page }, testInfo) => {
  await page.goto("/evaluation");
  await expect(page.getByTestId("threat").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await expectTouchTargets(page);

  const row = page.getByTestId("threat").first();
  const labels = row.locator(".cell-label");
  if (testInfo.project.name === "phone") {
    // A card: bordered box, its own visible labels, the column header row hidden from sight.
    await expect(labels.first()).toBeVisible();
    await expect(labels).toHaveText(["Cases", "Rules", "Agent + gate", "Never approved"]);
    expect(await row.evaluate((el) => getComputedStyle(el).borderTopLeftRadius)).toBe("12px");
    const box = await row.boundingBox();
    expect(box && box.width <= page.viewportSize()!.width).toBe(true);
  } else {
    await expect(labels.first()).toBeHidden();
    await expect(page.getByRole("columnheader", { name: "Agent + gate" })).toBeVisible();
  }
  // The table keeps its column headers for screen readers on every screen size.
  await expect(page.getByRole("columnheader")).toHaveCount(5);
});
