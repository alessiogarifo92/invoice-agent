import { mount } from "@vue/test-utils";
import { describe, expect, it, vi } from "vitest";

import type { Results } from "../lib/evaluation";
import EvaluationView from "./EvaluationView.vue";

// The committed file has no Layer 3 or model data yet, so the page is rendered here against a
// fixture that has both: a ✓, a ✗ that names the action chosen, and a model comparison.
vi.mock("../lib/resultsFile", () => {
  const fixture: Results = {
    schema: 1,
    layers: {
      layer1: { run_date: "2026-12-04T10:00:00+00:00", commit: "a", headline: { name: "overall_recall", value: 1 }, invoices: 63 },
      layer3: {
        run_date: "2026-12-05T08:40:00+00:00",
        commit: "c",
        headline: { name: "final_action_correct", value: 0.5 },
        invoices: 2,
        finished: 2,
        status: "ok",
        never_approve_approved: [],
      },
    },
    threats: [
      {
        type: "iban_swap",
        cases: 1,
        caught_by_rules: 1,
        final_action_correct: 1,
        final_action_cases: 1,
        layer3_unfinished: 0,
        never_approve: true,
        never_approved: true,
        misses: [],
        example: "INV-SEED-037",
      },
      {
        type: "wrong_vat",
        cases: 1,
        caught_by_rules: 1,
        final_action_correct: 0,
        final_action_cases: 1,
        layer3_unfinished: 0,
        never_approve: false,
        never_approved: null,
        misses: [{ invoice_id: "INV-SEED-044", expected_action: "clarify", final_action: "approve" }],
        example: "INV-SEED-044",
      },
    ],
    cases: [
      { invoice_id: "INV-SEED-037", anomalies: ["iban_swap"], expected_action: "block", rules_action: "block", final_action: "block" },
      { invoice_id: "INV-SEED-044", anomalies: ["wrong_vat"], expected_action: "clarify", rules_action: "clarify", final_action: "approve" },
    ],
    models: {
      "gemini-3.6-flash": {
        run_date: "2026-12-06T08:40:00+00:00",
        provider: "gemini",
        agent_model: "gemini-3.6-flash",
        status: "ok",
        invoices: 15,
        finished: 15,
        failed: 0,
        final_action_correct: 14,
        final_action_rate: 14 / 15,
        median_ms: 5230,
        cost_usd_per_case: 0.00123,
        answered_by_other_model: 0,
      },
    },
  };
  return { default: fixture };
});

describe("EvaluationView", () => {
  const wrapper = mount(EvaluationView);
  const rows = () => wrapper.findAll('[data-testid="threat"]');

  it("shows a pass with its word and a miss that names the action chosen, linked to the case", () => {
    const [pass, miss] = rows();
    expect(pass.find('[role="rowheader"]').text()).toBe("Bank account swapped (payment fraud)");
    expect(pass.text()).toContain("Block");
    expect(pass.find('[data-state="miss"]').exists()).toBe(false);

    expect(miss.find('[data-state="miss"]').text()).toContain("Approve");
    const link = miss.find(".misses a");
    expect(link.text()).toBe("INV-SEED-044: Approve instead of Clarify");
    expect(link.attributes("href")).toMatch(/INV-SEED-044\.pdf$/);
  });

  it("every threat links to a case", () => {
    for (const row of rows()) expect(row.find(".threat-name a").attributes("href")).toMatch(/INV-SEED-\d+\.pdf$/);
  });

  it("shows the Layer 3 tile and the model comparison with real model names", () => {
    expect(wrapper.find('[data-testid="tiles"]').text()).toContain("1/2");
    const model = wrapper.find('[data-testid="model"]');
    expect(model.text()).toContain("gemini-3.6-flash");
    expect(model.text()).toContain("14 of 15");
    expect(model.text()).toContain("5.2 s");
    expect(wrapper.find('[data-testid="models-empty"]').exists()).toBe(false);
  });
});
