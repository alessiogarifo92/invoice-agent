import { describe, expect, it } from "vitest";

import type { InvoiceCard } from "../api/types";
import { cardText } from "./cards";

function card(fields: Partial<InvoiceCard> = {}): InvoiceCard {
  return {
    id: "c1",
    status: "pending_approval",
    filename: "scan-0042.pdf",
    created_at: "2026-11-17T09:12:00Z",
    proposal_id: "p1",
    final_action: "block",
    vendor_name: "Martin Office Supplies Synthetica GmbH",
    invoice_number: "2026/326",
    total: "1852.02",
    currency: "EUR",
    top_flag: "iban_not_current",
    ...fields,
  };
}

describe("cardText title and reference", () => {
  it("shows the vendor, with the printed number beside it", () => {
    expect(cardText(card())).toMatchObject({
      title: "Martin Office Supplies Synthetica GmbH",
      reference: "2026/326",
    });
  });

  it("falls back to the filename when the number was not read", () => {
    expect(cardText(card({ invoice_number: null })).reference).toBe("scan-0042.pdf");
    expect(cardText(card({ invoice_number: "  " })).reference).toBe("scan-0042.pdf");
  });

  it("never uses the filename as the title", () => {
    expect(cardText(card({ vendor_name: null }))).toMatchObject({
      title: "Details not extracted yet",
      reference: "scan-0042.pdf",
    });
    expect(cardText(card({ vendor_name: " " })).title).toBe("Details not extracted yet");
  });

  it("says it is reading while the worker has the case", () => {
    for (const status of ["received", "processing"] as const) {
      expect(cardText(card({ status, vendor_name: null, proposal_id: null })).title).toBe("Reading…");
    }
  });

  it("hides a total that was never read", () => {
    expect(cardText(card({ total: null })).total).toBeNull();
    expect(cardText(card()).total).toBe("1852.02");
  });
});

describe("cardText summary", () => {
  it("leads with the most severe flag while a person has to decide", () => {
    expect(cardText(card()).summary).toBe("Bank account changed. Waiting for a person to decide.");
    expect(cardText(card({ final_action: "clarify", top_flag: "injection_suspected" })).summary).toBe(
      "Hidden or instruction-like text. Waiting for a person to decide.",
    );
  });

  it("words an unknown flag code instead of showing it raw", () => {
    expect(cardText(card({ top_flag: "new_rule_x" })).summary).toBe("New rule x. Waiting for a person to decide.");
  });

  it("keeps the reason next to the reviewer's decision", () => {
    expect(cardText(card({ status: "blocked", top_flag: "duplicate_confirmed" })).summary).toBe(
      "Already invoiced: same invoice number. A reviewer blocked this payment.",
    );
  });

  it("falls back to the proposed action when nothing was flagged", () => {
    expect(cardText(card({ final_action: "approve", top_flag: null })).summary).toBe(
      "Proposed: Approve. Waiting for a person to decide.",
    );
  });

  it("keeps the status line for cases still running, paused or failed", () => {
    expect(cardText(card({ status: "awaiting_quota" })).summary).toMatch(/demo budget is used up/);
    expect(cardText(card({ status: "failed" })).summary).toMatch(/Processing stopped/);
    expect(cardText(card({ status: "processing", top_flag: null })).summary).toMatch(/Being read/);
  });
});
