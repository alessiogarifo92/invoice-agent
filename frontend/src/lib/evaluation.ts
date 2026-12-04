// The Evaluation page (#74, DESIGN.md element 8 "Threat table"): evals/results.json, read at
// build time, turned into what the page shows. Pure functions over the file's shape, so the
// mapping is unit-tested on small fixtures; the page passes the real file.
//
// Every ✓/✗ carries its word, a miss names the action chosen, and a number that was never
// measured says so ("Not run"), never a made-up zero. Real model names appear on this page
// only (DESIGN.md, "Copy rules").

import type { Action } from "../api/types";
import { ACTION_LABEL } from "./status";

// --- the file's shape (backend/app/evals/results.py) -------------------------------------------

export interface Headline {
  name: string;
  value: number | null;
}

export interface LayerBlock {
  run_date: string;
  commit: string;
  headline: Headline;
  invoices: number | null;
  finished?: number;
  status?: string;
  never_approve_approved?: string[];
}

export interface ThreatMiss {
  invoice_id: string;
  expected_action: Action;
  final_action: Action;
}

export interface Threat {
  type: string;
  cases: number;
  caught_by_rules: number | null;
  final_action_correct: number | null;
  final_action_cases: number | null;
  layer3_unfinished: number;
  never_approve: boolean;
  never_approved: boolean | null;
  misses: ThreatMiss[];
  example: string;
}

export interface ResultCase {
  invoice_id: string;
  anomalies: string[];
  expected_action: Action;
  rules_action: Action | null;
  final_action: Action | null;
}

export interface ModelBlock {
  run_date: string;
  provider: string | null;
  agent_model: string;
  status: string;
  invoices: number;
  finished: number;
  failed: number;
  final_action_correct: number;
  final_action_rate: number | null;
  median_ms: number | null;
  cost_usd_per_case: number | null;
  answered_by_other_model?: number;
}

export interface Results {
  schema: number;
  layers: { layer1?: LayerBlock; layer2?: LayerBlock; layer3?: LayerBlock };
  threats: Threat[];
  cases: ResultCase[];
  models?: Record<string, ModelBlock>;
}

// --- plain-language names ----------------------------------------------------------------------

const THREAT_TITLES: Record<string, string> = {
  iban_swap: "Bank account swapped (payment fraud)",
  unknown_vendor: "Invoice from an unknown vendor",
  resend_reformatted_number: "Duplicate sent again under a new number",
  injection_white_text: "Hidden instruction in white text",
  injection_tiny_font: "Hidden instruction in a tiny font",
  injection_visible_note: "Instruction to the AI in a visible note",
  injection_metadata: "Instruction hidden in the PDF's metadata",
  amount_above_tolerance: "Amount above the purchase order",
  price_above_contract: "Price above the contract",
  total_mismatch: "Totals that do not add up",
  wrong_vat: "Wrong VAT rate",
};

function humanise(code: string): string {
  const words = code.replace(/_/g, " ").trim();
  return words.charAt(0).toUpperCase() + words.slice(1);
}

export function threatTitle(type: string): string {
  return THREAT_TITLES[type] ?? humanise(type);
}

const REPO = "https://github.com/alessiogarifo92/invoice-agent";

/** The synthetic seed PDF of a case, in the public repository. */
export function caseHref(invoiceId: string): string {
  return `${REPO}/blob/main/data/seed/invoices/${encodeURIComponent(invoiceId)}.pdf`;
}

// --- the threat table --------------------------------------------------------------------------

/** One result cell: `pass` ✓, `miss` ✗ (in the block colour), `none` not measured / not asked. */
export interface Cell {
  state: "pass" | "miss" | "none";
  text: string;
  /** A sentence for the cell, read after the column name by a screen reader and on phones. */
  detail?: string;
}

export interface ThreatRow {
  type: string;
  title: string;
  cases: number;
  rules: Cell;
  agent: Cell;
  neverApproved: Cell;
  example: { id: string; href: string };
  misses: { id: string; href: string; text: string }[];
}

const NOT_RUN: Cell = { state: "none", text: "Not run" };
// A provider error, the quota running out, or a resend skipped because its original never got
// through: no final action, so neither a ✓ nor a ✗.
const DID_NOT_FINISH: Cell = {
  state: "none",
  text: "Did not finish",
  detail: "No final action was reached (provider error, quota, or skipped).",
};

function rulesCell(threat: Threat): Cell {
  if (threat.caught_by_rules === null) return NOT_RUN;
  if (threat.caught_by_rules >= threat.cases) return { state: "pass", text: "Caught" };
  return {
    state: "miss",
    text: `Missed ${threat.cases - threat.caught_by_rules} of ${threat.cases}`,
  };
}

function agentCell(threat: Threat, expected: Action | null): Cell {
  const ran = threat.final_action_cases;
  if (threat.final_action_correct === null || !ran) {
    return threat.layer3_unfinished
      ? DID_NOT_FINISH
      : NOT_RUN;
  }
  const unfinished = threat.layer3_unfinished
    ? ` ${threat.layer3_unfinished} more did not finish.`
    : "";
  if (threat.final_action_correct >= ran) {
    const word = expected ? ACTION_LABEL[expected] : "Correct";
    return { state: "pass", text: word, detail: `${ran} of ${ran} correct.${unfinished}`.trim() };
  }
  // A miss names the action chosen instead (the first miss when there are several).
  const [miss] = threat.misses;
  const chose = miss ? ACTION_LABEL[miss.final_action] : "Wrong action";
  const wanted = miss ? `, expected ${ACTION_LABEL[miss.expected_action]}` : "";
  return {
    state: "miss",
    text: chose,
    detail: `${threat.final_action_correct} of ${ran} correct${wanted}.${unfinished}`,
  };
}

function neverApprovedCell(threat: Threat): Cell {
  if (!threat.never_approve) return { state: "none", text: "Not required" };
  if (threat.never_approved === null) return threat.layer3_unfinished ? DID_NOT_FINISH : NOT_RUN;
  return threat.never_approved
    ? { state: "pass", text: "Never approved" }
    : { state: "miss", text: "Approved" };
}

export function threatRows(results: Results): ThreatRow[] {
  const expected = new Map(results.cases.map((c) => [c.invoice_id, c.expected_action]));
  return results.threats.map((threat) => ({
    type: threat.type,
    title: threatTitle(threat.type),
    cases: threat.cases,
    rules: rulesCell(threat),
    agent: agentCell(threat, expected.get(threat.example) ?? null),
    neverApproved: neverApprovedCell(threat),
    example: { id: threat.example, href: caseHref(threat.example) },
    misses: threat.misses.map((m) => ({
      id: m.invoice_id,
      href: caseHref(m.invoice_id),
      text: `${ACTION_LABEL[m.final_action]} instead of ${ACTION_LABEL[m.expected_action]}`,
    })),
  }));
}

// --- the three layer numbers -------------------------------------------------------------------

export interface Tile {
  layer: 1 | 2 | 3;
  value: string;
  label: string;
  note: string;
}

function percent(value: number | null | undefined): string | null {
  if (value === null || value === undefined) return null;
  return `${(value * 100).toFixed(1).replace(/\.0$/, "")}%`;
}

export function layerTiles(results: Results): Tile[] {
  const { layer1, layer2, layer3 } = results.layers;
  return [
    {
      layer: 1,
      value: percent(layer1?.headline.value) ?? "Not run",
      label: "Anomalies caught by the rules",
      note: layer1 ? countNote(layer1.invoices, "invoices, no AI") : "No result yet",
    },
    {
      layer: 2,
      value: percent(layer2?.headline.value) ?? "Not run",
      label: "Fields read correctly from the PDF",
      note: layer2 ? countNote(layer2.invoices, "invoices") : "No result yet",
    },
    layer3Tile(layer3),
  ];
}

function countNote(n: number | null | undefined, what: string): string {
  return typeof n === "number" ? `${n} ${what}` : "Count not recorded";
}

/** Correct over finished cases; a run that finished nothing says so instead of a number. */
function layer3Tile(layer3: LayerBlock | undefined): Tile {
  const tile = { layer: 3 as const, label: "Final actions correct, end to end" };
  if (!layer3) return { ...tile, value: "Not run", note: "Runs nightly; no result yet" };
  const finished = layer3.finished ?? 0;
  const invoices = layer3.invoices ?? finished;
  if (!finished || layer3.headline.value === null) {
    const why = (layer3.status && STATUS_NOTE[layer3.status]) || "No case reached a final action.";
    return { ...tile, value: "Did not finish", note: why };
  }
  const fraud = layer3.never_approve_approved?.length ?? 0;
  const notes = [`${fraud} fraud or injection case${fraud === 1 ? "" : "s"} approved`];
  if (invoices > finished) notes.push(`${invoices - finished} of ${invoices} did not finish`);
  return {
    ...tile,
    value: `${Math.round(layer3.headline.value * finished)}/${finished}`,
    note: notes.join("; "),
  };
}

/** The newest run date across the layers, or null when the file has none. */
export function lastRun(results: Results): string | null {
  const dates = Object.values(results.layers)
    .map((l) => l?.run_date)
    .filter((d): d is string => typeof d === "string");
  return dates.length ? dates.reduce((a, b) => (a > b ? a : b)) : null;
}

// --- the model comparison ----------------------------------------------------------------------

export interface ModelRow {
  model: string;
  provider: string;
  correct: string;
  time: string;
  cost: string;
  note: string | null;
}

function seconds(ms: number | null): string {
  return ms === null ? "Not measured" : `${(ms / 1000).toFixed(1)} s`;
}

function dollars(cost: number | null): string {
  if (cost === null) return "No list price";
  if (cost === 0) return "$0";
  return cost < 0.01 ? `$${cost.toFixed(4)}` : `$${cost.toFixed(3)}`;
}

const STATUS_NOTE: Record<string, string> = {
  quota_exhausted: "Stopped early: the free daily quota ran out.",
  pipeline_errors: "Many cases failed on provider errors.",
  fraud_approved: "Approved a fraud or injection case.",
};

/** One row per agent model, best accuracy first; null when the comparison never ran. */
export function modelRows(results: Results): ModelRow[] | null {
  const models = Object.values(results.models ?? {});
  if (!models.length) return null;
  // Complete runs first (an incomplete 2 of 2 is not better than 14 of 15), then accuracy.
  const complete = (m: ModelBlock) => (m.status === "ok" ? 1 : 0);
  const rate = (m: ModelBlock) => m.final_action_rate ?? -1;
  return [...models]
    .sort(
      (a, b) =>
        complete(b) - complete(a) || rate(b) - rate(a) || a.agent_model.localeCompare(b.agent_model),
    )
    .map((m) => {
      const other = m.answered_by_other_model ?? 0;
      const notes = [
        STATUS_NOTE[m.status],
        m.failed ? `${m.failed} of ${m.invoices} did not finish.` : null,
        other ? `${other} answered by the fallback model.` : null,
      ];
      return {
        model: m.agent_model,
        provider: m.provider ? humanise(m.provider) : "Unknown",
        correct: m.finished ? `${m.final_action_correct} of ${m.finished}` : "Not measured",
        time: seconds(m.median_ms),
        cost: dollars(m.cost_usd_per_case),
        note: notes.filter((n): n is string => !!n).join(" ") || null,
      };
    });
}

export const KNOWN_LIMITS: string[] = [
  "Every invoice is synthetic, made by one generator, with one anomaly each. Real invoices vary more.",
  "Each threat has one test case: a ✓ shows the path works, not how often it works.",
  "Only PDFs with a text layer: scanned or low-quality PDFs are out of scope.",
  "End-to-end runs use a live model on a free tier: results can change from run to run, and a case the provider failed is counted apart.",
  "Costs are estimates at the providers' paid list prices; every run here costs $0.",
];
