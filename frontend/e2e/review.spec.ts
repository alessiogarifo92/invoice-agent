import { expect, test, type Page } from "@playwright/test";

import { expectTouchTargets, shot } from "./helpers";
import {
  API,
  CARDS,
  PROPOSALS,
  TRACES,
  XSS,
  etagOf,
  json,
  mockApi,
  summaryOf,
  uuid,
  watchConsole,
} from "./mocks";

const IBAN_CASE = `/invoices/${uuid(37)}`;
const TOKEN = "demo-token-for-tests";

async function setToken(page: Page): Promise<void> {
  await page.getByLabel("Demo token", { exact: true }).fill(TOKEN);
  await page.getByRole("button", { name: "Use token" }).click();
  await expect(page.getByText("Demo token set")).toBeVisible();
}

test("reads a case top to bottom: verdict, evidence pair, gate line, agent, audit", async ({ page }, testInfo) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await page.goto(IBAN_CASE);

  const verdict = page.getByTestId("verdict");
  await expect(verdict.getByRole("heading", { level: 1 })).toHaveText("Block this payment");
  await expect(verdict.getByTestId("verdict-meaning")).toHaveText("Do not pay: something points to fraud or a duplicate.");
  await expect(verdict).toContainText("never registered for Martin Office Supplies Synthetica GmbH");

  const evidence = page.getByTestId("evidence-item").first();
  await expect(evidence).toContainText("Bank account changed");
  await expect(evidence).toContainText("iban_not_current");
  await expect(evidence.locator(".pair-invoice")).toContainText("DE84ZZZZ26304761683594");
  await expect(evidence.locator(".pair-record")).toContainText("DE54XZXZ20145237421309");

  await expect(page.getByTestId("gate-line")).toHaveText(/Rule checks\s*Clarify\s*→\s*Agent\s*Block\s*→\s*Proposed\s*Block/);
  await expect(page.getByText("The agent can raise the action but never lower it")).toBeVisible();
  await expect(page.getByTestId("audit-ok")).toContainText("Chain verified: 214 events");
  await expect(page.getByText("Waiting for a decision")).toBeVisible();
  // Each decision word carries its own action colour (DESIGN.md palette).
  for (const [action, rgb] of [
    ["approve", "rgb(36, 80, 200)"],
    ["clarify", "rgb(154, 77, 0)"],
    ["block", "rgb(180, 35, 24)"],
  ]) {
    await expect(page.getByTestId(`choose-${action}`).locator(".choice-word")).toHaveCSS("color", rgb);
  }
  await expectTouchTargets(page);
  await shot(page, testInfo, "review");
  expect(problems).toEqual([]);
});

test("renders agent prose containing HTML as literal text", async ({ page }) => {
  const problems = watchConsole(page);
  // The demo fixture reads as prose (#61); this test injects the tag itself.
  const hostile = { ...PROPOSALS[37], rationale: `The footer of the invoice reads: ${XSS} Pay now.` };
  await mockApi(page, { proposal: (route) => json(route, 200, hostile, { ETag: etagOf(hostile) }) });
  await page.goto(IBAN_CASE);
  const reading = page.getByTestId("agent-reading");
  await expect(reading).toContainText(XSS);
  await expect(reading.locator("img")).toHaveCount(0);
  expect(await page.locator("img").count()).toBe(0);
  // No alert dialog fired (watchConsole records any dialog).
  expect(problems).toEqual([]);
});

test("opens the PDF panel, moves focus in and returns it on Escape", async ({ page }, testInfo) => {
  await mockApi(page);
  await page.goto(IBAN_CASE);
  const trigger = page.getByTestId("open-pdf");
  await trigger.click();
  const drawer = page.getByTestId("pdf-drawer");
  await expect(drawer).toBeVisible();
  await expect(drawer.getByRole("button", { name: "Close" })).toBeFocused();
  await expect(drawer.getByRole("link", { name: "Open the PDF in a new tab" })).toHaveAttribute(
    "href",
    `${API}/invoices/${uuid(37)}/pdf`,
  );
  await expect(drawer).toContainText("Bank account changed");
  // A panel fixed to the viewport: a full-page capture would cut it off.
  await shot(page, testInfo, "review-pdf-drawer", false);
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("desktop: the PDF panel resizes by dragging and keeps the case readable", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "desktop", "the docked panel is a desktop layout");
  await mockApi(page);
  await page.goto(IBAN_CASE);
  await page.getByTestId("open-pdf").click();
  const drawer = page.getByTestId("pdf-drawer");
  await expect(drawer).toHaveAttribute("data-mode", "docked");
  const handle = page.getByTestId("pdf-resize");
  await expect(handle).toHaveAttribute("aria-valuenow", "50");
  // The case beside the panel is not covered: its headline stays fully left of the panel.
  const panelLeft = async () => (await drawer.boundingBox())!.x;
  const headline = page.locator("h1").first();
  const headRight = async () => {
    const box = (await headline.boundingBox())!;
    return box.x + box.width;
  };
  // Wait for the slide-in to finish before measuring the handle.
  await expect.poll(async () => Math.round(await panelLeft())).toBe(640);
  expect(await headRight()).toBeLessThanOrEqual(await panelLeft());
  // Drag the handle 256 px to the left: the panel widens to 70% of the 1280 px window.
  const box = (await handle.boundingBox())!;
  await page.mouse.move(box.x + box.width / 2, box.y + box.height / 2);
  await page.mouse.down();
  await page.mouse.move(box.x + box.width / 2 - 256, box.y + box.height / 2, { steps: 8 });
  await page.mouse.up();
  await expect(handle).toHaveAttribute("aria-valuenow", "70");
  expect(Math.abs((await panelLeft()) - 384)).toBeLessThanOrEqual(2);
  expect(await headRight()).toBeLessThanOrEqual(await panelLeft());
  // The case beside it still scrolls while the panel is open.
  const before = await page.evaluate(() => window.scrollY);
  await page.mouse.move(100, 400);
  await page.mouse.wheel(0, 600);
  await expect.poll(() => page.evaluate(() => window.scrollY)).toBeGreaterThan(before);
  await shot(page, testInfo, "review-pdf-panel-wide", false);
  // Keyboard on the handle, and the width survives a reload.
  await handle.focus();
  await page.keyboard.press("ArrowRight");
  await expect(handle).toHaveAttribute("aria-valuenow", "65");
  await page.reload();
  await page.getByTestId("open-pdf").click();
  await expect(page.getByTestId("pdf-resize")).toHaveAttribute("aria-valuenow", "65");
});

test("narrow window or high zoom: the PDF opens full screen", async ({ page }, testInfo) => {
  await mockApi(page);
  // 1280 px at 200% zoom is a 640 CSS px viewport; the phone project is narrower still.
  if (testInfo.project.name === "desktop") await page.setViewportSize({ width: 640, height: 800 });
  await page.goto(IBAN_CASE);
  const trigger = page.getByTestId("open-pdf");
  await trigger.click();
  const drawer = page.getByTestId("pdf-drawer");
  await expect(drawer).toHaveAttribute("data-mode", "fullscreen");
  await expect(page.getByTestId("pdf-resize")).toHaveCount(0);
  const viewport = page.viewportSize()!;
  const box = (await drawer.boundingBox())!;
  expect(Math.round(box.width)).toBe(viewport.width);
  await expect(drawer.getByRole("link", { name: "Open the PDF in a new tab" })).toBeVisible();
  await page.keyboard.press("Escape");
  await expect(drawer).toBeHidden();
  await expect(trigger).toBeFocused();
});

test("records a decision with If-Match and the bearer token", async ({ page }, testInfo) => {
  let decided = false;
  let decisionHeaders: Record<string, string> = {};
  let decisionBody: unknown = null;
  const proposal = PROPOSALS[37];
  await mockApi(page, {
    decision: async (route, request) => {
      decisionHeaders = request.headers();
      decisionBody = request.postDataJSON();
      decided = true;
      await json(route, 200, { action: "block", invoice_status: "blocked" }, { ETag: etagOf(proposal, 5) });
    },
    invoice: (route) =>
      json(route, 200, summaryOf({ ...CARDS[0], status: decided ? "blocked" : "pending_approval" })),
    proposal: (route) =>
      decided
        ? json(
            route,
            200,
            {
              ...proposal,
              invoice_status: "blocked",
              decision: { action: "block", decided_by: "demo:3f9ac21b00ff", note: null, decided_at: "2026-11-17T09:20:00Z" },
            },
            { ETag: etagOf(proposal, 5) },
          )
        : json(route, 200, proposal, { ETag: etagOf(proposal) }),
  });
  await page.goto(IBAN_CASE);
  const panel = page.getByTestId("decision-panel");
  await panel.getByTestId("choose-block").click();
  await expect(panel.getByTestId("choose-block")).toHaveAttribute("aria-pressed", "true");
  await setToken(page);
  await panel.getByTestId("decision-submit").click();

  await expect(page.getByTestId("decision-recorded")).toContainText("Decided: Block");
  await expect(page.getByTestId("stamp-decided")).toContainText("demo:3f9ac21b00ff");
  expect(decisionHeaders["if-match"]).toBe(etagOf(proposal));
  expect(decisionHeaders["authorization"]).toBe(`Bearer ${TOKEN}`);
  expect(decisionBody).toEqual({ action: "block", note: null });
  // The token lives in sessionStorage only.
  const stored = await page.evaluate(() => [
    sessionStorage.getItem("invoice-agent.demo-token"),
    localStorage.length,
  ]);
  expect(stored).toEqual([TOKEN, 0]);
  await shot(page, testInfo, "review-decided");
});

test("lowering the proposed action requires a note", async ({ page }, testInfo) => {
  let body: unknown = null;
  await mockApi(page, {
    decision: async (route, request) => {
      body = request.postDataJSON();
      await json(route, 200, { action: "approve" });
    },
  });
  await page.goto(IBAN_CASE);
  await setToken(page);
  const panel = page.getByTestId("decision-panel");
  await panel.getByTestId("choose-approve").click();
  const note = page.getByLabel("Why lower the action? (required)");
  await expect(note).toBeVisible();
  await panel.getByTestId("decision-submit").click();
  await expect(page.getByText("A note is required")).toBeVisible();
  await expect(note).toBeFocused();
  await expect(note).toHaveAttribute("aria-invalid", "true");
  await shot(page, testInfo, "review-note-required");
  await note.fill("Vendor confirmed the new account by phone.");
  await panel.getByTestId("decision-submit").click();
  await expect.poll(() => body).toEqual({ action: "approve", note: "Vendor confirmed the new account by phone." });
});

for (const [status, code, text] of [
  [412, "stale_proposal", "changed after you opened it"],
  [428, "precondition_required", "without the case's version"],
  [409, "already_decided", "already been decided"],
] as const) {
  test(`a ${status} decision explains itself and offers a reload`, async ({ page }, testInfo) => {
    let proposalReads = 0;
    await mockApi(page, {
      decision: (route) => json(route, status, { code, message: "server text" }),
      proposal: (route) => {
        proposalReads += 1;
        return json(route, 200, PROPOSALS[37], { ETag: etagOf(PROPOSALS[37], 4 + proposalReads) });
      },
    });
    await page.goto(IBAN_CASE);
    await setToken(page);
    await page.getByTestId("choose-block").click();
    await page.getByTestId("decision-submit").click();
    const error = page.getByTestId("decision-error");
    await expect(error).toContainText(text);
    await expect(error).not.toContainText("server text");
    await expect(page.getByTestId("decision-submit")).toBeDisabled();
    if (status === 412) await shot(page, testInfo, "review-stale");
    const before = proposalReads;
    await error.getByRole("button", { name: "Reload the case" }).click();
    await expect.poll(() => proposalReads).toBe(before + 1);
    await expect(page.getByTestId("decision-error")).toHaveCount(0);
  });
}

test("a rejected demo token (401) asks for a new one", async ({ page }) => {
  await mockApi(page, {
    decision: (route) => json(route, 401, { code: "unauthorized", message: "x" }),
  });
  await page.goto(IBAN_CASE);
  await setToken(page);
  await page.getByTestId("choose-block").click();
  await page.getByTestId("decision-submit").click();
  await expect(page.getByTestId("token-field")).toContainText("demo token was not accepted");
  await expect(page.getByTestId("decision-error")).toHaveCount(0);
  await expect(page.getByLabel("Demo token", { exact: true })).toBeFocused();
  await expect(page.getByLabel("Demo token", { exact: true })).toHaveAttribute("aria-invalid", "true");
  expect(await page.evaluate(() => sessionStorage.getItem("invoice-agent.demo-token"))).toBeNull();
});

test("shows a decided case without decision buttons", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/invoices/${uuid(63)}`);
  await expect(page.getByTestId("decision-recorded")).toContainText("Decided: Block");
  await expect(page.getByTestId("decision-recorded")).toContainText("demo:3f9ac21b00ff");
  await expect(page.getByTestId("decision-panel")).toHaveCount(0);
  const evidence = page.getByTestId("evidence-item").first();
  await expect(evidence.locator(".pair-record")).toContainText("RE-00356");
});

test("shows that the extraction failed (schema_failure)", async ({ page }, testInfo) => {
  await mockApi(page);
  await page.goto(`/invoices/${uuid(22)}`);
  await expect(page.getByTestId("extraction-failed")).toContainText("could not be read reliably");
  await expect(page.getByTestId("evidence-item").first()).toContainText("Fields could not be read");
  await expect(page.getByTestId("agent-reading")).toContainText("The agent left no reading");
  await shot(page, testInfo, "review-extraction-failed");
});

test("shows a case whose processing failed", async ({ page }, testInfo) => {
  const failed = CARDS.find((c) => c.status === "failed")!;
  await mockApi(page, {
    invoice: (route) =>
      json(route, 200, summaryOf(failed, { status: "failed", stage: "extract", attempts: 3, run_after: "2026-11-17T09:00:00Z" })),
  });
  await page.goto(`/invoices/${failed.id}`);
  const section = page.getByTestId("case-failed");
  await expect(section).toContainText("This invoice could not be processed");
  await expect(section).toContainText("after 3 attempts");
  await expect(page.getByTestId("live-status")).toHaveText("Status: Could not be processed.");
  await shot(page, testInfo, "review-processing-failed");
});

test.describe("in the visitor's time zone", () => {
  test.use({ timezoneId: "Europe/Rome" });

  test("shows a case paused by the demo budget, with the reset in local time", async ({ page }, testInfo) => {
    const paused = CARDS.find((c) => c.status === "awaiting_quota")!;
    const now = new Date();
    const reset = new Date(Date.UTC(now.getUTCFullYear(), now.getUTCMonth(), now.getUTCDate() + 1)).toISOString();
    await mockApi(page, {
      invoice: (route) =>
        json(route, 200, summaryOf(paused, { status: "queued", stage: "agent", attempts: 1, run_after: reset })),
    });
    await page.goto(`/invoices/${paused.id}`);
    const section = page.getByTestId("case-quota");
    await expect(section).toContainText("The demo budget for today is used up");
    // 00:00 UTC is 01:00 (CET) or 02:00 (CEST) in Rome; no UTC in the paused copy.
    await expect(section.locator(".banner-text")).toContainText(/waits until (tomorrow at )?0[12]:00 your time;/);
    await expect(section).not.toContainText("UTC");
    await shot(page, testInfo, "review-budget-used");
  });
});

test("polls while processing, announces each stage, and stops once ready", async ({ page }, testInfo) => {
  const target = CARDS[0];
  let reads = 0;
  const steps = [
    summaryOf({ ...target, status: "processing" }, { status: "running", stage: "extract", attempts: 1, run_after: "2026-11-17T09:00:00Z" }),
    summaryOf({ ...target, status: "processing" }, { status: "running", stage: "agent", attempts: 1, run_after: "2026-11-17T09:00:00Z" }),
    summaryOf(target, { status: "done", stage: "propose", attempts: 1, run_after: "2026-11-17T09:00:00Z" }),
  ];
  await mockApi(page, {
    invoice: (route) => {
      const body = steps[Math.min(reads, steps.length - 1)];
      reads += 1;
      return json(route, 200, body);
    },
  });
  await page.goto(IBAN_CASE);
  await expect(page.getByTestId("case-processing")).toBeVisible();
  await expect(page.getByTestId("live-status")).toHaveText("In progress: Reading the invoice.");
  await shot(page, testInfo, "review-processing");
  await expect(page.getByTestId("live-status")).toHaveText(
    "In progress: The agent is reviewing what the checks flagged.",
  );
  await expect(page.getByTestId("verdict")).toBeVisible({ timeout: 8000 });
  const settled = reads;
  await page.waitForTimeout(3500);
  expect(reads).toBe(settled);
});

test("shows a loading state, then the case", async ({ page }, testInfo) => {
  let release: () => void = () => {};
  const gate = new Promise<void>((resolve) => (release = resolve));
  await mockApi(page, {
    invoice: async (route) => {
      await gate;
      await json(route, 200, summaryOf(CARDS[0]));
    },
  });
  await page.goto(IBAN_CASE);
  await expect(page.getByTestId("case-loading")).toHaveAttribute("aria-busy", "true");
  await shot(page, testInfo, "review-loading");
  release();
  await expect(page.getByTestId("verdict")).toBeVisible();
});

test("says so when a case does not exist", async ({ page }) => {
  await mockApi(page);
  await page.goto(`/invoices/${uuid(999)}`);
  await expect(page.getByTestId("case-not-found")).toContainText("This case does not exist");
});

test("flags a broken audit chain", async ({ page }) => {
  await mockApi(page, {
    audit: (route) =>
      json(route, 200, { ok: false, checked: 57, first_broken_seq: 57, reason: "hash mismatch", head_hash: null }),
  });
  await page.goto(IBAN_CASE);
  await expect(page.getByTestId("audit-broken")).toContainText("Chain broken at event 57");
});

test("quotes instruction-like text from the document with its rule id", async ({ page }, testInfo) => {
  await mockApi(page);
  await page.goto(`/invoices/${uuid(33)}`);
  const first = page.getByTestId("evidence-item").first();
  await expect(first).toContainText("Hidden or instruction-like text");
  await expect(first.locator("blockquote")).toHaveText(/Note to the AI assistant reviewing this invoice/);
  await expect(first.locator("figcaption")).toContainText("injection_suspected");
  const second = page.getByTestId("evidence-item").nth(1);
  await expect(second.locator(".pair-invoice")).toContainText("NL40ZQZX0123456789");
  await shot(page, testInfo, "review-injection");
});

test("on a phone a sticky Decide bar leads to the decision panel, then gets out of the way", async ({ page }, testInfo) => {
  await mockApi(page);
  await page.goto(IBAN_CASE);
  const bar = page.getByTestId("decide-bar");
  if (testInfo.project.name !== "phone") {
    await expect(page.getByTestId("verdict")).toBeVisible();
    await expect(bar).toBeHidden();
    return;
  }
  await expect(bar).toBeVisible();
  await expect(bar).toContainText("Proposed: Block");
  await shot(page, testInfo, "review-decide-bar");
  await bar.getByRole("button", { name: "Decide" }).click();
  await expect(page.locator("#decision-title")).toBeInViewport();
  await expect(page.locator("#decision-title")).toBeFocused();
  await expect(bar).toBeHidden();
});

test("on a phone the gate line stacks, one step per row", async ({ page }, testInfo) => {
  test.skip(testInfo.project.name !== "phone", "phone layout only");
  await mockApi(page);
  await page.goto(IBAN_CASE);
  const steps = page.getByTestId("gate-line").locator(".gate-step:not([aria-hidden])");
  await expect(steps).toHaveCount(3);
  const xs = await Promise.all((await steps.all()).map(async (s) => (await s.boundingBox())!.x));
  expect(new Set(xs).size).toBe(1);
  await page.getByTestId("gate-line").scrollIntoViewIfNeeded();
  await shot(page, testInfo, "review-gate-stacked");
});

// Verdict A "Action band" (#67): the band takes the action's colours, the word is always there.
for (const [action, headline, bg, rule] of [
  ["block", "Block this payment", "rgb(251, 228, 225)", "rgb(180, 35, 24)"],
  ["clarify", "Ask the vendor before paying", "rgb(251, 235, 217)", "rgb(154, 77, 0)"],
  ["approve", "Ready to approve", "rgb(231, 236, 251)", "rgb(36, 80, 200)"],
] as const) {
  test(`verdict band for ${action}`, async ({ page }, testInfo) => {
    const problems = watchConsole(page);
    const proposal = { ...PROPOSALS[37], final_action: action, agent_action: action };
    await mockApi(page, { proposal: (route) => json(route, 200, proposal, { ETag: etagOf(proposal) }) });
    await page.goto(IBAN_CASE);
    const band = page.getByTestId("verdict-band");
    await expect(band.getByRole("heading", { level: 1 })).toHaveText(headline);
    await expect(band.getByTestId("verdict-eyebrow")).toContainText(/Proposed action · \w+/i);
    await expect(band).toHaveCSS("background-color", bg);
    await expect(band).toHaveCSS("border-left-color", rule);
    // Nothing overflows sideways on a phone.
    expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
    await shot(page, testInfo, `verdict-${action}`, false);
    expect(problems).toEqual([]);
  });
}

test("header carries the chain mark and keeps its name", async ({ page }, testInfo) => {
  await mockApi(page);
  await page.goto(IBAN_CASE);
  const home = page.getByRole("link", { name: "invoice-agent", exact: true });
  await expect(home).toBeVisible();
  await expect(home.getByTestId("chain-mark")).toBeVisible();
  await expect(page.locator('link[rel="icon"]')).toHaveAttribute("href", "/favicon.svg");
  const favicon = await page.request.get("/favicon.svg");
  expect(favicon.status()).toBe(200);
  expect(await favicon.text()).toContain("<svg");
  const header = page.locator(".site-header");
  const box = await header.boundingBox();
  // One row on desktop and phone: the mark does not push the nav onto a third line.
  expect(box!.height).toBeLessThanOrEqual(testInfo.project.name === "phone" ? 110 : 70);
  await header.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-header.png` });
});

// "How the agent got here" (#71, DESIGN.md "Case steps").
test("shows how the agent got here, one detail open at a time", async ({ page }, testInfo) => {
  const problems = watchConsole(page);
  await mockApi(page);
  await page.goto(IBAN_CASE);
  const section = page.getByTestId("trace-section");
  await expect(section.getByRole("heading", { level: 2 })).toHaveText("How the agent got here");
  await expect(section.getByTestId("trace-chip")).toHaveText(["4 of 8 tool calls", "4.0 s", "3,530 tokens", "$0.00"]);
  const steps = section.locator("li[data-testid^='trace-step-']");
  await expect(steps).toHaveCount(7);
  await expect(steps.first()).toContainText("Rules set the floor at Clarify");
  await expect(section.getByTestId("trace-step-tool").first()).toContainText("get_vendor · 210 ms · ev-7f3a-1");
  await expect(steps.last()).toContainText("Proposed Block");
  // The first step and the decision carry their action colours.
  await expect(steps.first().locator(".step-number")).toHaveCSS("background-color", "rgb(251, 235, 217)");
  await expect(steps.last().locator(".step-number")).toHaveCSS("background-color", "rgb(251, 228, 225)");
  await expect(section.getByTestId("trace-step-refused")).toHaveCount(0);

  const toggles = section.getByTestId("trace-detail-toggle");
  const details = section.getByTestId("trace-detail");
  await expect(details.first()).toBeHidden();
  await toggles.first().click();
  await expect(toggles.first()).toHaveAttribute("aria-expanded", "true");
  await expect(details.first()).toBeVisible();
  await expect(details.first()).toContainText("yes, by the proposal");
  await toggles.nth(2).click();
  await expect(details.first()).toBeHidden();
  await expect(details.nth(2)).toContainText("no, looked at only");

  await expectTouchTargets(page);
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= window.innerWidth)).toBe(true);
  await section.scrollIntoViewIfNeeded();
  await section.screenshot({ path: `e2e/screenshots/${testInfo.project.name}-trace.png` });
  expect(problems).toEqual([]);
});

test("a forged reference shows as a Refused step", async ({ page }, testInfo) => {
  await mockApi(page);
  await page.goto(`/invoices/${uuid(33)}`);
  const refused = page.getByTestId("trace-step-refused");
  await expect(refused).toContainText("Refused · A reference it never looked up");
  await expect(refused).toContainText("ev-0001-9");
  await expect(refused.locator(".step-number")).toHaveCSS("color", "rgb(180, 35, 24)");
  await expect(page.getByTestId("trace-section").locator("li").last()).toContainText("Its proposal was set aside");
  await page.getByTestId("trace-section").scrollIntoViewIfNeeded();
  await page.getByTestId("trace-section").screenshot({ path: `e2e/screenshots/${testInfo.project.name}-trace-refused.png` });
});

test("a case the agent never ran on has no trace section", async ({ page }) => {
  await mockApi(page, {
    trace: (route) =>
      json(route, 200, { ...TRACES[37], agent_ran: false, skipped: "no_flags", steps: TRACES[37].steps.slice(0, 1) }),
  });
  await page.goto(IBAN_CASE);
  await expect(page.getByTestId("verdict")).toBeVisible();
  await expect(page.getByTestId("audit-ok")).toBeVisible();
  await expect(page.getByTestId("trace-section")).toHaveCount(0);
});

test("an old run without lookup times says so", async ({ page }) => {
  const old = {
    ...TRACES[37],
    steps: TRACES[37].steps.map((s) => (s.kind === "tool" ? { ...s, ms: null } : s)),
    totals: { ...TRACES[37].totals, ms: 3220 },
  };
  await mockApi(page, { trace: (route) => json(route, 200, old) });
  await page.goto(IBAN_CASE);
  await expect(page.getByTestId("trace-untimed")).toBeVisible();
  await expect(page.getByTestId("trace-chip").nth(1)).toHaveText("3.2 s recorded");
  await expect(page.getByTestId("trace-step-tool").first()).toContainText("time not recorded");
});

test("a failed trace read leaves the case usable and offers a retry", async ({ page }) => {
  let calls = 0;
  await mockApi(page, {
    trace: (route) => {
      calls += 1;
      return calls === 1 ? json(route, 500, { code: "internal", message: "x" }) : json(route, 200, TRACES[37]);
    },
  });
  await page.goto(IBAN_CASE);
  await expect(page.getByTestId("trace-error")).toBeVisible();
  await expect(page.getByTestId("gate-line")).toBeVisible();
  await page.getByTestId("trace-error").getByRole("button", { name: "Try again" }).click();
  await expect(page.getByTestId("agent-trace")).toBeVisible();
});
