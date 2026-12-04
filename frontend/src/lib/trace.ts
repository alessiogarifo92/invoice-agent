// "How the agent got here" (#71, DESIGN.md "Case steps"): the trace of GET
// /invoices/{id}/trace turned into numbered steps in plain words, with the record details
// (tool · time · ref) kept for a mono line. Every word here is ours; the backend's summaries
// are its own words too, never model or invoice text.
import type { Action, Trace, TraceDecisionStep, TraceStep } from "../api/types";
import { flagTitle } from "./flags";
import { ACTION_LABEL } from "./status";

export type StepTone = Action | "neutral" | "refused";

export interface StepView {
  number: number;
  kind: TraceStep["kind"];
  tone: StepTone;
  title: string;
  text: string;
  // Tool, time, ref and the like: shown in mono, never translated.
  meta: string;
  // Only tool steps open a detail: what was asked and whether the proposal cited it.
  detail: { asked: string; returned: string; cited: boolean } | null;
}

export interface TraceView {
  chips: string[];
  steps: StepView[];
  // Runs recorded before the timings existed show no time for their lookups.
  untimed: boolean;
}

const TOOL_TITLES: Record<string, string> = {
  get_vendor: "Looked up the vendor record",
  get_purchase_order: "Read the purchase order",
  find_similar_invoices: "Checked earlier invoices from this vendor",
  check_vat: "Recomputed the VAT and the totals",
  search_contract_clauses: "Searched the vendor's contract clauses",
};

const STOPPED: Record<string, string> = {
  max_tool_calls: "It reached its limit of lookups before proposing.",
  timeout: "It ran out of time before proposing.",
  no_proposal: "It ended without proposing an action.",
  invalid_arguments: "It kept calling its tools with invalid arguments.",
  error: "Its model call failed.",
  invalid_proposal: "Its proposal did not match the proposal format.",
  forged_evidence: "It cited a reference that none of its lookups returned, so its proposal was set aside.",
};

const STOPPED_TITLE: Record<string, string> = {
  forged_evidence: "Its proposal was set aside",
  invalid_proposal: "Stopped without a valid proposal",
};

const numberFormat = new Intl.NumberFormat("en-US");

export function formatMs(ms: number | null): string {
  if (ms === null) return "time not recorded";
  if (ms < 1000) return `${ms} ms`;
  return `${(ms / 1000).toFixed(1)} s`;
}

export function formatTokens(input: number, output: number): string {
  return `${numberFormat.format(input)} in / ${numberFormat.format(output)} out tokens`;
}

function joinFlags(flags: string[]): string {
  if (flags.length === 0) return "No rule raised a flag.";
  return `${flags.map(flagTitle).join(" · ")}.`;
}

function decisionWords(step: TraceDecisionStep): { title: string; text: string } {
  const final = step.final_action;
  const finalText = final ? ` The proposed action is ${ACTION_LABEL[final]}.` : "";
  if (step.stop_reason !== "completed" || step.proposed_action === null) {
    const why = STOPPED[step.stop_reason ?? ""] ?? "It stopped without a valid proposal.";
    // The set-aside proposal is kept on purpose: "it proposed Approve citing a reference it
    // never looked up" is the story this row tells.
    const had =
      step.stop_reason === "forged_evidence" && step.proposed_action
        ? ` It had proposed ${ACTION_LABEL[step.proposed_action]}.`
        : "";
    // final = max(floor, Clarify): a floor above Clarify keeps the case there.
    const gate =
      final && final !== "clarify"
        ? ` The policy gate counted it as Clarify; the rules' floor kept it at ${ACTION_LABEL[final]}.`
        : " The policy gate counted it as Clarify.";
    return {
      title: STOPPED_TITLE[step.stop_reason ?? ""] ?? "Stopped without a proposal",
      text: `${why}${had}${gate}${finalText}`,
    };
  }
  const proposed = ACTION_LABEL[step.proposed_action];
  if (final === null || final === step.agent_action) {
    return {
      title: `Proposed ${proposed}`,
      text: `The policy gate kept ${proposed}: it is not below the rules' floor.`,
    };
  }
  return {
    title: `Proposed ${proposed}`,
    text: `The policy gate raised it to ${ACTION_LABEL[final]}, the rules' floor: the agent can never go below it.`,
  };
}

function stepView(step: TraceStep, number: number): StepView {
  switch (step.kind) {
    case "rules":
      return {
        number,
        kind: step.kind,
        tone: step.floor,
        title: `Rules set the floor at ${ACTION_LABEL[step.floor]}`,
        text: joinFlags(step.flags),
        meta: "",
        detail: null,
      };
    case "tool":
      return {
        number,
        kind: step.kind,
        tone: "neutral",
        title: TOOL_TITLES[step.tool] ?? `Used ${step.tool.replace(/_/g, " ")}`,
        text: step.result,
        meta: [step.tool, formatMs(step.ms), step.ref].join(" · "),
        detail: { asked: step.input, returned: step.result, cited: step.cited },
      };
    case "model":
      return {
        number,
        kind: step.kind,
        tone: "neutral",
        title: step.status === "ok" ? "Read what it had and chose the next step" : "A model call failed",
        text: step.status === "ok" ? "" : "The call was counted; the agent went on or stopped within its limits.",
        meta: ["model", formatMs(step.ms), formatTokens(step.input_tokens, step.output_tokens)].join(" · "),
        detail: null,
      };
    case "refused":
      return {
        number,
        kind: step.kind,
        tone: "refused",
        title: "A reference it never looked up",
        text: "The proposal cited this reference, but no lookup in this run returned it.",
        meta: step.ref,
        detail: null,
      };
    case "decision": {
      const words = decisionWords(step);
      return {
        number,
        kind: step.kind,
        tone: step.final_action ?? "neutral",
        title: words.title,
        text: words.text,
        meta: "",
        detail: null,
      };
    }
  }
}

/** The view of a trace, or null when there is nothing to show (the agent never ran). */
export function traceView(trace: Trace | null): TraceView | null {
  if (!trace || !trace.agent_ran) return null;
  const { totals } = trace;
  // Only lookups: the gateway has always timed its model calls.
  const untimed = trace.steps.some((s) => s.kind === "tool" && s.ms === null);
  const chips = [
    `${totals.tool_calls} of ${totals.max_tool_calls} calls`,
    untimed ? `${formatMs(totals.ms)} recorded` : formatMs(totals.ms),
    `${numberFormat.format(totals.input_tokens + totals.output_tokens)} tokens`,
    totals.cost_usd === null ? "cost not tracked" : `$${totals.cost_usd.toFixed(2)}`,
  ];
  return { chips, steps: trace.steps.map((s, i) => stepView(s, i + 1)), untimed };
}
