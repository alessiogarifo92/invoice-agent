import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import type { Trace } from "../api/types";
import AgentTrace from "./AgentTrace.vue";

const TRACE: Trace = {
  invoice_id: "i",
  proposal_id: "p",
  agent_ran: true,
  skipped: null,
  steps: [
    { kind: "rules", floor: "clarify", flags: ["iban_not_current"] },
    { kind: "tool", tool: "get_vendor", input: "The invoice's vendor in master data", result: "Vendor V-1", ref: "ev-a-1", ms: 210, cited: true },
    { kind: "tool", tool: "check_vat", input: "The invoice's VAT rate and totals", result: "VAT and totals add up", ref: "ev-a-2", ms: 40, cited: false },
    { kind: "refused", ref: "ev-0001-9" },
    { kind: "decision", rule_floor: "clarify", proposed_action: "approve", agent_action: "clarify", final_action: "clarify", stop_reason: "forged_evidence" },
  ],
  totals: { tool_calls: 3, max_tool_calls: 8, ms: 250, input_tokens: 100, output_tokens: 10, cost_usd: 0 },
};

describe("AgentTrace", () => {
  it("renders one numbered step per trace step and the chips", () => {
    const wrapper = mount(AgentTrace, { props: { trace: TRACE } });
    expect(wrapper.findAll("[data-testid^='trace-step-']")).toHaveLength(5);
    expect(wrapper.findAll("[data-testid='trace-chip']").map((c) => c.text())).toEqual([
      "3 of 8 tool calls",
      "250 ms",
      "110 tokens",
      "$0.00",
    ]);
    expect(wrapper.find("[data-testid='trace-step-refused']").text()).toContain("Refused");
    expect(wrapper.find("[data-testid='trace-untimed']").exists()).toBe(false);
  });

  it("opens one tool detail at a time, with aria-expanded", async () => {
    const wrapper = mount(AgentTrace, { props: { trace: TRACE } });
    const toggles = wrapper.findAll("[data-testid='trace-detail-toggle']");
    const details = wrapper.findAll("[data-testid='trace-detail']");
    expect(toggles).toHaveLength(2);
    expect(details.every((d) => d.attributes("hidden") !== undefined)).toBe(true);

    await toggles[0].trigger("click");
    expect(toggles[0].attributes("aria-expanded")).toBe("true");
    expect(details[0].attributes("hidden")).toBeUndefined();
    expect(details[0].text()).toContain("yes, by the proposal");

    await toggles[1].trigger("click");
    expect(toggles[0].attributes("aria-expanded")).toBe("false");
    expect(details[0].attributes("hidden")).toBeDefined();
    expect(details[1].text()).toContain("no, looked at only");

    await toggles[1].trigger("click");
    expect(details[1].attributes("hidden")).toBeDefined();
  });

  it("renders nothing when the agent never ran", () => {
    const wrapper = mount(AgentTrace, { props: { trace: { ...TRACE, agent_ran: false } } });
    expect(wrapper.find("[data-testid='agent-trace']").exists()).toBe(false);
  });
});
