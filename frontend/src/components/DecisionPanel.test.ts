import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";

import type { BankCheck, Proposal } from "../api/types";
import DecisionPanel from "./DecisionPanel.vue";

vi.mock("../api", () => ({ api: { decide: () => Promise.resolve({ result: {}, etag: null }) } }));

function bank(state: BankCheck["state"]): BankCheck {
  return {
    state,
    ibans: ["IT60X"],
    vendor_name: "V",
    phone: "+39 02 5550 1847",
    phone_label: null,
    phone_since: null,
    current_ibans: [],
    calls: [],
  };
}

function proposal(bank_check: BankCheck | null): Proposal {
  return {
    id: "p1",
    invoice_id: "i1",
    invoice_status: "pending_approval",
    rule_floor: "clarify",
    agent_action: "clarify",
    final_action: "clarify",
    rationale: "r",
    created_at: "2026-12-15T10:00:00Z",
    is_current: true,
    flags: [],
    evidence: [],
    decision: null,
    bank_check,
  };
}

const approveOf = (check: BankCheck | null) =>
  mount(DecisionPanel, { props: { proposal: proposal(check), etag: '"e"' } }).get("[data-testid=choose-approve]");

describe("DecisionPanel and the bank-change hold", () => {
  it("disables Approve until the call is logged", async () => {
    const approve = approveOf(bank("open"));
    expect(approve.attributes("disabled")).toBeDefined();
    expect(approve.classes()).toContain("held");
    expect(approve.text()).toContain("Approve · needs the call");
    await approve.trigger("click");
    expect(approve.attributes("aria-pressed")).toBe("false");
  });

  it("names the denial on a held Approve", () => {
    expect(approveOf(bank("denied")).text()).toContain("vendor denied the change");
  });

  it("offers Approve once confirmed, or when there is no bank change", () => {
    for (const check of [bank("confirmed"), null]) {
      const approve = approveOf(check);
      expect(approve.attributes("disabled")).toBeUndefined();
      expect(approve.text()).not.toContain("·");
    }
  });
});
