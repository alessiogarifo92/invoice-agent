import { describe, expect, it } from "vitest";

import type { BankCall, BankCheck } from "../api/types";
import { approveHold, callLine, noteRequired, OUTCOMES, OUTCOME_LABEL, telHref } from "./bank";

const check = (state: BankCheck["state"]): BankCheck => ({
  state,
  ibans: ["IT60X0542811101000000123456"],
  vendor_name: "Mannoia Packaging Synthetica S.r.l.",
  phone: "+39 02 5550 1847",
  phone_label: "Accounts receivable",
  phone_since: "2024-01-01",
  current_ibans: ["IT02A0301503200000003517230"],
  calls: [],
});

const call = (outcome: BankCall["outcome"]): BankCall => ({
  id: "c1",
  outcome,
  iban: "IT60X0542811101000000123456",
  phone: "+39 02 5550 1847",
  note: null,
  actor: "rev-1",
  created_at: "2026-12-15T10:00:00Z",
});

describe("approveHold", () => {
  it("holds Approve until a call confirms the change", () => {
    expect(approveHold(check("open"))).toBe("needs the call");
    expect(approveHold(check("denied"))).toBe("vendor denied the change");
    expect(approveHold(check("confirmed"))).toBeNull();
  });

  it("never holds a case without a bank change", () => {
    expect(approveHold(null)).toBeNull();
    expect(approveHold(undefined)).toBeNull();
  });
});

describe("call log", () => {
  it("names the record number and the outcome", () => {
    expect(callLine(call("no_answer"))).toBe("Called +39 02 5550 1847 (record): no answer");
    expect(callLine(call("confirmed"))).toMatch(/confirmed the new account$/);
    expect(callLine(call("denied"))).toMatch(/did not change bank$/);
  });

  it("labels every outcome", () => {
    expect(OUTCOMES.map((o) => OUTCOME_LABEL[o])).toEqual([
      "Yes, we changed bank",
      "No, that's not us",
      "No answer",
    ]);
  });
});

describe("noteRequired", () => {
  it("asks for a note only to confirm", () => {
    expect(noteRequired("confirmed")).toBe(true);
    expect(noteRequired("denied")).toBe(false);
    expect(noteRequired("no_answer")).toBe(false);
    expect(noteRequired(null)).toBe(false);
  });
});

describe("telHref", () => {
  it("keeps the plus and the digits only", () => {
    expect(telHref("+39 02 5550 1847")).toBe("tel:+390255501847");
    expect(telHref("+49 (30) 5550-3694")).toBe("tel:+493055503694");
  });
});
