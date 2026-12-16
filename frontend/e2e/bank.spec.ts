// Bank change check (#90, DESIGN.md element 10): the case asks for a new account, so Approve
// waits for a call to the vendor record's number. A stateful mock plays the server's rules.
import { expect, test, type Page } from "@playwright/test";

import type { BankCall, BankCheck, BankOutcome, Proposal } from "../src/api/types";
import { expectTouchTargets, shot } from "./helpers";
import { CARDS, PROPOSALS, etagOf, json, mockApi, summaryOf, uuid, watchConsole } from "./mocks";

const CASE = `/invoices/${uuid(37)}`;
const TOKEN = "demo-token-for-tests";
const PHONE = "+49 30 5550 3694";

interface Server {
  calls: BankCall[];
  bodies: unknown[];
  headers: Record<string, string>[];
  finalAction: Proposal["final_action"];
  version: number;
}

function stateOf(calls: BankCall[]): BankCheck["state"] {
  if (calls.some((c) => c.outcome === "denied")) return "denied";
  if (calls.some((c) => c.outcome === "confirmed")) return "confirmed";
  return "open";
}

function proposalOf(server: Server): Proposal {
  const base = PROPOSALS[37];
  return {
    ...base,
    final_action: server.finalAction,
    bank_check: {
      state: stateOf(server.calls),
      ibans: ["DE84ZZZZ26304761683594"],
      vendor_name: "Martin Office Supplies Synthetica GmbH",
      phone: PHONE,
      phone_label: "Accounts receivable",
      phone_since: "2024-01-01",
      current_ibans: ["DE54XZXZ20145237421309"],
      calls: server.calls,
    },
  };
}

async function serve(page: Page): Promise<Server> {
  const server: Server = { calls: [], bodies: [], headers: [], finalAction: "block", version: 4 };
  await mockApi(page, {
    invoice: (route) => json(route, 200, summaryOf(CARDS[0])),
    proposal: (route) => {
      const proposal = proposalOf(server);
      return json(route, 200, proposal, { ETag: etagOf(proposal, server.version) });
    },
    bankCall: async (route, request) => {
      const body = request.postDataJSON() as { outcome: BankOutcome; note: string | null };
      server.bodies.push(body);
      server.headers.push(request.headers());
      server.calls.push({
        id: `c${server.calls.length + 1}`,
        outcome: body.outcome,
        iban: "DE84ZZZZ26304761683594",
        phone: PHONE,
        note: body.note,
        actor: "demo:3f9ac21b00ff",
        created_at: "2026-12-15T09:40:00Z",
      });
      if (body.outcome === "denied") server.finalAction = "block";
      server.version += 1;
      await json(route, 200, { state: stateOf(server.calls) }, { ETag: etagOf(PROPOSALS[37], server.version) });
    },
    decision: (route) => json(route, 200, { action: "approve", invoice_status: "approved_for_payment" }),
  });
  return server;
}

async function setToken(page: Page): Promise<void> {
  const section = page.getByTestId("bank-section");
  await section.getByLabel("Demo token", { exact: true }).fill(TOKEN);
  await section.getByRole("button", { name: "Use token" }).click();
  await expect(section.getByText("Demo token set")).toBeVisible();
}

async function logCall(page: Page, outcome: BankOutcome, note?: string): Promise<void> {
  const section = page.getByTestId("bank-section");
  await section.getByTestId(`bank-outcome-${outcome}`).click();
  if (note) await section.getByTestId("bank-note").fill(note);
  await section.getByTestId("bank-submit").click();
}

test("an IBAN change holds Approve and names the number to call", async ({ page }, testInfo) => {
  const errors = watchConsole(page);
  await serve(page);
  await page.goto(CASE);
  const section = page.getByTestId("bank-section");
  await expect(section.getByRole("heading", { name: "Before paying: call the vendor" })).toBeVisible();
  await expect(section.getByTestId("bank-invoice-card")).toContainText("DE84ZZZZ26304761683594");
  await expect(section.getByTestId("bank-invoice-card")).toContainText("Never call a number printed on the invoice");
  const phone = section.getByTestId("bank-phone");
  await expect(phone).toHaveText(PHONE);
  await expect(phone).toHaveAttribute("href", "tel:+493055503694");
  await expect(section.getByTestId("bank-record-card")).toContainText("on file since 2024");

  const approve = page.getByTestId("decision-panel").getByTestId("choose-approve");
  await expect(approve).toBeDisabled();
  await expect(approve).toContainText("Approve · needs the call");
  await expect(page.getByTestId("decision-panel").getByTestId("choose-clarify")).toBeEnabled();
  await section.scrollIntoViewIfNeeded();
  await expectTouchTargets(page);
  await shot(page, testInfo, "bank-open");
  expect(errors).toEqual([]);
});

test("no answer is logged against the record number and keeps the hold", async ({ page }, testInfo) => {
  const server = await serve(page);
  await page.goto(CASE);
  await setToken(page);
  await logCall(page, "no_answer");
  const log = page.getByTestId("bank-log");
  await expect(log).toContainText(`Called ${PHONE} (record): no answer`);
  expect(server.bodies).toEqual([{ outcome: "no_answer", note: null }]);
  expect(server.headers[0]?.["if-match"]).toBe(etagOf(PROPOSALS[37], 4));
  expect(server.headers[0]?.["authorization"]).toBe(`Bearer ${TOKEN}`);
  await expect(page.getByTestId("decision-panel").getByTestId("choose-approve")).toBeDisabled();
  // Calls can be logged again, with the new ETag.
  await logCall(page, "no_answer");
  await expect(log.getByRole("listitem")).toHaveCount(2);
  expect(server.headers[1]?.["if-match"]).toBe(etagOf(PROPOSALS[37], 5));
  await page.getByTestId("bank-section").scrollIntoViewIfNeeded();
  await shot(page, testInfo, "bank-no-answer");
});

test("a confirmation needs who confirmed, then Approve becomes possible", async ({ page }, testInfo) => {
  const server = await serve(page);
  await page.goto(CASE);
  await setToken(page);
  await logCall(page, "confirmed");
  await expect(page.getByText("Say who at the vendor confirmed the new account.")).toBeVisible();
  await expect(page.getByTestId("bank-note")).toBeFocused();
  expect(server.bodies).toEqual([]);

  await page.getByTestId("bank-note").fill("Anna Martin, accounts receivable");
  await page.getByTestId("bank-submit").click();
  await expect(page.getByTestId("bank-result")).toContainText("Approve is possible");
  await expect(page.getByTestId("bank-form")).toHaveCount(0);
  await expect(page.getByTestId("bank-log")).toContainText("confirmed the new account");
  await expect(page.getByTestId("bank-log")).toContainText("Anna Martin, accounts receivable");

  const panel = page.getByTestId("decision-panel");
  const approve = panel.getByTestId("choose-approve");
  await expect(approve).toBeEnabled();
  await expect(approve).not.toContainText("needs the call");
  await page.getByTestId("bank-section").scrollIntoViewIfNeeded();
  await shot(page, testInfo, "bank-confirmed");
});

test("a denial raises the case to Block and marks attempted fraud", async ({ page }, testInfo) => {
  const server = await serve(page);
  server.finalAction = "clarify";
  await page.goto(CASE);
  await expect(page.getByTestId("verdict")).toContainText("Clarify");
  await setToken(page);
  await logCall(page, "denied", "Anna Martin: they never changed bank.");
  await expect(page.getByTestId("bank-result")).toContainText("Attempted fraud");
  await expect(page.getByTestId("verdict")).toContainText("Block");
  const approve = page.getByTestId("decision-panel").getByTestId("choose-approve");
  await expect(approve).toBeDisabled();
  await expect(approve).toContainText("vendor denied the change");
  await expect(page.getByTestId("bank-log")).toContainText("did not change bank");
  await page.getByTestId("bank-section").scrollIntoViewIfNeeded();
  await shot(page, testInfo, "bank-denied");
});

test("a case changed meanwhile asks for a reload", async ({ page }) => {
  await mockApi(page, {
    invoice: (route) => json(route, 200, summaryOf(CARDS[0])),
    proposal: (route) => {
      const proposal = proposalOf({ calls: [], bodies: [], headers: [], finalAction: "block", version: 4 });
      return json(route, 200, proposal, { ETag: etagOf(proposal) });
    },
    bankCall: (route) => json(route, 412, { code: "stale_proposal", message: "x" }),
  });
  await page.goto(CASE);
  await setToken(page);
  await logCall(page, "no_answer");
  const error = page.getByTestId("bank-error");
  await expect(error).toContainText("changed after you opened it");
  await expect(error.getByRole("button", { name: "Reload the case" })).toBeVisible();
});
