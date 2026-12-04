import { describe, expect, it } from "vitest";

import type { InvoiceCard } from "../api/types";
import { countsLine, groupCases } from "./inbox";

let n = 0;
function card(status: InvoiceCard["status"], final_action: InvoiceCard["final_action"] = null, at?: string): InvoiceCard {
  n += 1;
  return {
    id: `c${n}`,
    status,
    filename: `f${n}.pdf`,
    created_at: at ?? `2026-11-17T09:${String(n).padStart(2, "0")}:00Z`,
    proposal_id: null,
    final_action,
    vendor_name: null,
    invoice_number: null,
    total: null,
    currency: null,
    top_flag: null,
  };
}

describe("groupCases", () => {
  it("puts what needs a person first, strongest action first, and the decided cases apart", () => {
    const approve = card("pending_approval", "approve");
    const blocked = card("blocked", "block");
    const failed = card("failed");
    const block = card("pending_approval", "block");
    const paused = card("awaiting_quota");
    const clarify = card("pending_approval", "clarify");
    const processing = card("processing");
    const approved = card("approved_for_payment", "approve");
    const { open, decided } = groupCases([approve, blocked, failed, block, paused, clarify, processing, approved]);
    expect(open.map((c) => c.id)).toEqual([block, clarify, approve, paused, processing, failed].map((c) => c.id));
    expect(decided.map((c) => c.id)).toEqual([approved, blocked].map((c) => c.id));
  });

  it("keeps the newest first among equals, and never changes the input", () => {
    const older = card("pending_approval", "block", "2026-11-17T08:00:00Z");
    const newer = card("pending_approval", "block", "2026-11-17T10:00:00Z");
    const input = [older, newer];
    expect(groupCases(input).open.map((c) => c.id)).toEqual([newer.id, older.id]);
    expect(input[0]).toBe(older);
  });

  it("handles an empty inbox", () => {
    expect(groupCases([])).toEqual({ open: [], decided: [] });
  });
});

describe("countsLine", () => {
  it("counts each state in plain words and leaves zeros out", () => {
    const cards = [
      card("pending_approval", "block"),
      card("pending_approval", "clarify"),
      card("pending_approval", "approve"),
      card("processing"),
      card("awaiting_quota"),
      card("blocked", "block"),
      card("approved_for_payment", "approve"),
    ];
    expect(countsLine(cards)).toBe("3 need review · 2 in progress · 1 blocked · 1 approved");
  });

  it("uses the singular for one, and is empty for no cases", () => {
    expect(countsLine([card("pending_approval", "block"), card("failed"), card("clarification_requested")])).toBe(
      "1 needs review · 1 failed · 1 clarifying",
    );
    expect(countsLine([])).toBe("");
  });
});
