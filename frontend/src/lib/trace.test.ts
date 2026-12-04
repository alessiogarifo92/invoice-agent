import { describe, expect, it } from "vitest";

import type { Trace, TraceStep } from "../api/types";
import { formatMs, formatTokens, traceView } from "./trace";

const RULES: TraceStep = { kind: "rules", floor: "clarify", flags: ["iban_not_current"] };
const MODEL: TraceStep = { kind: "model", purpose: "agent", status: "ok", input_tokens: 1240, output_tokens: 120, ms: 820 };
const VENDOR: TraceStep = {
  kind: "tool",
  tool: "get_vendor",
  input: "The invoice's vendor in master data",
  result: "Vendor V-0042, 2 bank accounts; the invoice's IBAN was never seen for this vendor",
  ref: "ev-7f3a-1",
  ms: 210,
  cited: true,
};
const DECISION: TraceStep = {
  kind: "decision",
  rule_floor: "clarify",
  proposed_action: "block",
  agent_action: "block",
  final_action: "block",
  stop_reason: "completed",
};

function trace(steps: TraceStep[], totals: Partial<Trace["totals"]> = {}, agentRan = true): Trace {
  return {
    invoice_id: "i",
    proposal_id: "p",
    agent_ran: agentRan,
    skipped: agentRan ? null : "no_flags",
    steps,
    totals: {
      tool_calls: 2,
      max_tool_calls: 8,
      ms: 4100,
      input_tokens: 3120,
      output_tokens: 410,
      cost_usd: 0,
      ...totals,
    },
  };
}

describe("traceView", () => {
  it("numbers the steps in plain words, records in mono", () => {
    const view = traceView(trace([RULES, MODEL, VENDOR, DECISION]))!;
    expect(view.chips).toEqual(["2 of 8 calls", "4.1 s", "3,530 tokens", "$0.00"]);
    expect(view.untimed).toBe(false);
    expect(view.steps.map((s) => [s.number, s.kind, s.tone])).toEqual([
      [1, "rules", "clarify"],
      [2, "model", "neutral"],
      [3, "tool", "neutral"],
      [4, "decision", "block"],
    ]);
    const [rules, model, vendor, decision] = view.steps;
    expect(rules.title).toBe("Rules set the floor at Clarify");
    expect(rules.text).toMatch(/\.$/);
    expect(model.meta).toBe("model · 820 ms · 1,240 in / 120 out tokens");
    expect(model.text).toBe("");
    expect(vendor.title).toBe("Looked up the vendor record");
    expect(vendor.text).toBe(VENDOR.kind === "tool" ? VENDOR.result : "");
    expect(vendor.meta).toBe("get_vendor · 210 ms · ev-7f3a-1");
    expect(vendor.detail).toEqual({
      asked: "The invoice's vendor in master data",
      returned: vendor.text,
      cited: true,
    });
    expect(decision.title).toBe("Proposed Block");
    expect(decision.text).toBe("The policy gate kept Block: it is not below the rules' floor.");
  });

  it("is null when the agent never ran", () => {
    expect(traceView(trace([RULES, DECISION], { tool_calls: 0 }, false))).toBeNull();
    expect(traceView(null)).toBeNull();
  });

  it("shows a refused reference before a set-aside proposal", () => {
    const view = traceView(
      trace([
        RULES,
        { kind: "refused", ref: "ev-0001-9" },
        { ...DECISION, agent_action: "clarify", final_action: "clarify", stop_reason: "forged_evidence", proposed_action: "approve" },
      ] as TraceStep[]),
    )!;
    const refused = view.steps[1];
    expect(refused).toMatchObject({ kind: "refused", tone: "refused", meta: "ev-0001-9" });
    expect(refused.title).toBe("A reference it never looked up");
    const decision = view.steps[2];
    expect(decision.title).toBe("Its proposal was set aside");
    expect(decision.text).toContain("none of its lookups returned");
    expect(decision.text).toContain("The proposed action is Clarify.");
  });

  it("explains a gate that raised the agent's action to the floor", () => {
    const view = traceView(
      trace([RULES, { ...DECISION, proposed_action: "approve", agent_action: "approve", final_action: "clarify" }] as TraceStep[]),
    )!;
    expect(view.steps[1].title).toBe("Proposed Approve");
    expect(view.steps[1].text).toContain("raised it to Clarify");
  });

  it("words a run stopped by its limit or a failed model call", () => {
    const view = traceView(
      trace([
        RULES,
        { ...MODEL, status: "error", ms: null },
        { ...DECISION, proposed_action: null, agent_action: "clarify", final_action: "clarify", stop_reason: "max_tool_calls" },
      ] as TraceStep[]),
    )!;
    expect(view.steps[1].title).toBe("A model call failed");
    expect(view.steps[1].text).not.toBe("");
    expect(view.steps[2].title).toBe("Stopped without a proposal");
    expect(view.steps[2].text).toContain("limit of lookups");
  });

  it("marks an old run whose lookups have no time", () => {
    const view = traceView(trace([RULES, MODEL, { ...VENDOR, ms: null }, DECISION] as TraceStep[], { ms: 820 }))!;
    expect(view.untimed).toBe(true);
    expect(view.chips[1]).toBe("820 ms recorded");
    expect(view.steps[2].meta).toBe("get_vendor · time not recorded · ev-7f3a-1");
  });

  it("says when the cost is not tracked and names unknown tools", () => {
    const view = traceView(
      trace([RULES, { ...VENDOR, tool: "new_lookup" }, DECISION] as TraceStep[], { cost_usd: null }),
    )!;
    expect(view.chips[3]).toBe("cost not tracked");
    expect(view.steps[1].title).toBe("Used new lookup");
  });

  it("says a block floor kept a stopped or forged run at Block, and names the set-aside proposal", () => {
    const stopped = traceView(
      trace([
        RULES,
        { ...DECISION, rule_floor: "block", proposed_action: null, agent_action: "clarify", final_action: "block", stop_reason: "max_tool_calls" },
      ] as TraceStep[]),
    )!;
    expect(stopped.steps[1].text).toContain("the rules' floor kept it at Block");
    expect(stopped.steps[1].text).toContain("The proposed action is Block.");
    expect(stopped.steps[1].tone).toBe("block");

    const forged = traceView(
      trace([
        RULES,
        { ...DECISION, rule_floor: "block", proposed_action: "approve", agent_action: "clarify", final_action: "block", stop_reason: "forged_evidence" },
      ] as TraceStep[]),
    )!;
    expect(forged.steps[1].title).toBe("Its proposal was set aside");
    expect(forged.steps[1].text).toContain("It had proposed Approve.");
    expect(forged.steps[1].text).toContain("the rules' floor kept it at Block");
  });

  it.each([
    ["invalid_proposal", "Stopped without a valid proposal", "did not match the proposal format"],
    ["timeout", "Stopped without a proposal", "ran out of time"],
    ["error", "Stopped without a proposal", "model call failed"],
    ["something_new", "Stopped without a proposal", "stopped without a valid proposal"],
  ])("words stop reason %s", (reason, title, words) => {
    const view = traceView(
      trace([RULES, { ...DECISION, proposed_action: null, agent_action: "clarify", final_action: "clarify", stop_reason: reason }] as TraceStep[]),
    )!;
    expect(view.steps[1].title).toBe(title);
    expect(view.steps[1].text).toContain(words);
    expect(view.steps[1].text).toContain("The policy gate counted it as Clarify.");
  });

  it("words a decision with no final action yet", () => {
    const view = traceView(trace([RULES, { ...DECISION, final_action: null }] as TraceStep[]))!;
    expect(view.steps[1]).toMatchObject({ title: "Proposed Block", tone: "neutral" });
    expect(view.steps[1].text).toContain("kept Block");
  });

  it("does not call a run untimed when only a model call has no time", () => {
    const view = traceView(trace([RULES, { ...MODEL, ms: null }, VENDOR, DECISION] as TraceStep[]))!;
    expect(view.untimed).toBe(false);
    expect(view.steps[1].meta).toBe("model · time not recorded · 1,240 in / 120 out tokens");
  });

  it("humanises a flag code it has no title for", () => {
    const view = traceView(trace([{ kind: "rules", floor: "clarify", flags: ["iban_not_current", "brand_new_check"] }, DECISION]))!;
    expect(view.steps[0].text).not.toContain("brand_new_check");
    expect(view.steps[0].text).toMatch(/ · .+\.$/);
  });

  it("words a floor with no flags", () => {
    const view = traceView(trace([{ kind: "rules", floor: "approve", flags: [] }, DECISION]))!;
    expect(view.steps[0]).toMatchObject({ tone: "approve", text: "No rule raised a flag." });
  });
});

describe("formatters", () => {
  it("formats times and tokens", () => {
    expect(formatMs(40)).toBe("40 ms");
    expect(formatMs(2400)).toBe("2.4 s");
    expect(formatMs(null)).toBe("time not recorded");
    expect(formatTokens(3120, 410)).toBe("3,120 in / 410 out tokens");
  });
});
