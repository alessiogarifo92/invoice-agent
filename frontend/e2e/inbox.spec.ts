import { expect, test } from "@playwright/test";

import { expectTouchTargets, shot } from "./helpers";
import { CARDS, json, mockApi, page as pageOf, watchConsole } from "./mocks";

test("lists every case with its action, status and the synthetic-data notice", async ({ page }, testInfo) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await page.goto("/");
  const cards = page.getByTestId("case-card");
  await expect(cards).toHaveCount(CARDS.length);
  const first = cards.first();
  await expect(first).toContainText("Block");
  await expect(first).toContainText("Martin Office Supplies Synthetica GmbH");
  await expect(first).toContainText("1,852.02 EUR");
  // The card says why it was flagged: Block and Clarify differ by their reason (#58).
  await expect(first.getByTestId("case-summary")).toHaveText("Bank account changed. Waiting for a person to decide.");
  await expect(cards.filter({ hasText: "FAC-2026-293" }).getByTestId("case-summary")).toHaveText(
    "Hidden or instruction-like text. Waiting for a person to decide.",
  );
  await expect(cards.filter({ hasText: "RE 356" })).toContainText("Already invoiced: same invoice number.");
  // No fields read: a plain title, the file on the secondary line, and no bare dash.
  const unread = cards.filter({ hasText: "INV-SEED-022.pdf" });
  await expect(unread).toContainText("Details not extracted yet");
  await expect(unread).not.toContainText("—");
  await expect(cards.filter({ hasText: "march-supplies.pdf" })).toContainText("Reading…");
  // A decided case sits on the tint background.
  await expect(cards.filter({ hasText: "RE 356" })).toHaveClass(/closed/);
  await expect(cards.filter({ hasText: "march-supplies.pdf" })).toContainText("In progress");
  await expect(cards.filter({ hasText: "scan-0042.pdf" })).toContainText("Could not be processed");
  // One case is paused by the quota: the budget banner is up.
  await expect(page.getByTestId("quota-banner")).toContainText("demo budget for today is used up");
  await expect(page.getByTestId("quota-banner")).toContainText("your time");
  await expect(page.getByTestId("quota-banner")).not.toContainText("UTC");
  // The paused case's pill carries a clock, not only the word (#60).
  await expect(cards.filter({ hasText: "Stiffel Logistics" }).getByTestId("pill-clock")).toBeVisible();
  await expect(page.getByTestId("pill-clock")).toHaveCount(1);
  await expect(page.getByText("Synthetic data", { exact: true })).toBeVisible();
  await expect(page.getByTestId("case-count")).toHaveText(String(CARDS.length));
  await expectTouchTargets(page);
  await shot(page, testInfo, "inbox");
  expect(problems).toEqual([]);
});

test("filters by proposed action and by status, and keeps the filter in the URL", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  const cards = page.getByTestId("case-card");
  await expect(cards).toHaveCount(CARDS.length);

  await page.locator("label.filter-option", { hasText: "Block" }).click();
  await expect(cards).toHaveCount(2);
  await expect(page).toHaveURL(/action=block/);

  await page.locator("label.filter-option", { hasText: "Decided" }).click();
  await expect(cards).toHaveCount(1);
  await expect(cards.first()).toContainText("RE 356");

  await page.locator("label.filter-option", { hasText: "Failed" }).click();
  await expect(page.getByTestId("inbox-no-match")).toBeVisible();
  await page.getByRole("button", { name: "Clear the filters" }).click();
  await expect(cards).toHaveCount(CARDS.length);
  await expect(page).toHaveURL(/\/$/);

  // A link with a filter opens filtered.
  await page.goto("/?status=review");
  await expect(cards).toHaveCount(3);
});

test("shows the empty inbox", async ({ page }, testInfo) => {
  await mockApi(page, { list: (route) => json(route, 200, pageOf([])) });
  await page.goto("/");
  await expect(page.getByTestId("inbox-empty")).toContainText("No cases yet");
  await expect(page.getByRole("link", { name: "Submit an invoice" }).last()).toBeVisible();
  await shot(page, testInfo, "inbox-empty");
});

test("shows a loading state until the cases arrive", async ({ page }, testInfo) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await mockApi(page, {
    list: async (route) => {
      await gate;
      await json(route, 200, pageOf(CARDS));
    },
  });
  await page.goto("/");
  const loading = page.getByTestId("inbox-loading");
  await expect(loading).toBeVisible();
  await expect(loading).toHaveAttribute("aria-busy", "true");
  await shot(page, testInfo, "inbox-loading");
  release();
  await expect(page.getByTestId("case-card")).toHaveCount(CARDS.length);
});

test("the intro says what the app does, links the stories and explains the actions", async ({ page }, testInfo) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await page.goto("/");
  const intro = page.getByTestId("inbox-intro");
  await expect(intro).toContainText("AI checks supplier invoices before anyone pays them");
  await expect(intro.getByRole("listitem").filter({ hasText: "You decide" })).toBeVisible();

  const stories = page.getByTestId("story");
  await expect(stories).toHaveCount(4);
  // A story the inbox holds opens its case; one it lacks points to the synthetic sample PDF.
  await expect(stories.filter({ hasText: "INV-SEED-037" })).toHaveAttribute("href", /\/invoices\//);
  const sample = stories.filter({ hasText: "INV-SEED-001" });
  await expect(sample).toHaveAttribute("href", "/samples/INV-SEED-001.pdf");
  await expect(sample).toContainText("sample PDF");

  const meanings = page.getByTestId("action-meanings");
  await meanings.getByText("What do Block, Clarify and Approve mean?").click();
  await expect(meanings).toContainText("Ask the vendor before paying");
  await expectTouchTargets(page);
  await shot(page, testInfo, "inbox-intro");

  await stories.filter({ hasText: "INV-SEED-037" }).click();
  await expect(page).toHaveURL(/\/invoices\//);
  expect(problems).toEqual([]);
});

test("the intro and its stories show while the cases are still loading", async ({ page }) => {
  await mockApi(page, { list: () => new Promise(() => {}) });
  await page.goto("/");
  await expect(page.getByTestId("inbox-loading")).toBeVisible();
  await expect(page.getByTestId("inbox-intro")).toBeVisible();
  await expect(page.getByTestId("story").first()).toHaveAttribute("href", /sample|\.pdf$/);
});

test("needs-you first, a counts line, decided cases collapsed, dates in local time", async ({ page }, testInfo) => {
  await mockApi(page);
  await page.goto("/");
  await expect(page.getByTestId("counts")).toHaveText("3 need review · 2 in progress · 1 failed · 1 blocked · 1 clarifying · 1 approved");
  const open = page.getByTestId("case-list").getByTestId("case-card");
  await expect(open).toHaveCount(6);
  // Block before Clarify among the cases waiting for a person, then what is still running.
  await expect(open.nth(0)).toContainText("Martin Office Supplies");
  for (const i of [1, 2]) await expect(open.nth(i).locator(".pill")).toHaveText("Clarify");
  await expect(open.nth(3)).toContainText("Paused");
  // Decided cases sit in their own group, collapsed.
  const decided = page.getByTestId("decided-group");
  await expect(decided).not.toHaveAttribute("open", "");
  await expect(page.getByTestId("decided-list")).toBeHidden();
  await decided.locator("summary").click();
  await expect(page.getByTestId("decided-list").getByTestId("case-card")).toHaveCount(3);
  // The playwright zone is Europe/Rome: 08:35 UTC shows as 09:35, and no "UTC" anywhere.
  await expect(open.nth(0)).toContainText("17 Nov 2026, 09:35");
  await expect(page.locator("body")).not.toContainText("UTC");
  await expectTouchTargets(page);
  await shot(page, testInfo, "inbox-grouped");
});

test("the Decided filter shows the decided group open", async ({ page }) => {
  await mockApi(page);
  await page.goto("/?status=decided");
  await expect(page.getByTestId("decided-group")).toHaveAttribute("open", "");
  await expect(page.getByTestId("decided-list").getByTestId("case-card")).toHaveCount(3);
});

test("on a phone each filter group is one row that scrolls sideways", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "phone layout only");
  await mockApi(page);
  await page.goto("/");
  for (const group of await page.locator(".filter-options").all()) {
    const box = (await group.boundingBox())!;
    expect(box.height).toBeLessThan(60);
  }
  const status = page.locator(".filter-options").first();
  expect(await status.evaluate((el) => el.scrollWidth > el.clientWidth)).toBe(true);
});

test("the inbox never scrolls sideways", async ({ page }) => {
  await mockApi(page);
  await page.goto("/");
  await expect(page.getByTestId("case-card").first()).toBeVisible();
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= document.documentElement.clientWidth)).toBe(true);
});
