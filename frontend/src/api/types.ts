// Response shapes of the FastAPI backend (backend/app/api/*.py). Dates are ISO strings,
// amounts decimal strings as printed on the invoice.

export type Action = "approve" | "clarify" | "block";

export type InvoiceStatus =
  | "received"
  | "processing"
  | "pending_approval"
  | "approved_for_payment"
  | "clarification_requested"
  | "blocked"
  | "awaiting_quota"
  | "failed";

export interface InvoiceCard {
  id: string;
  status: InvoiceStatus;
  filename: string;
  created_at: string;
  proposal_id: string | null;
  final_action: Action | null;
  vendor_name: string | null;
  invoice_number: string | null;
  total: string | null;
  currency: string | null;
  // The code of the current proposal's most severe flag (#58); words it via flagTitle.
  top_flag: string | null;
}

export interface InvoicePage {
  items: InvoiceCard[];
  total: number;
  limit: number;
  offset: number;
}

export interface JobState {
  status: "queued" | "running" | "done" | "failed";
  stage: string;
  attempts: number;
  run_after: string;
}

export interface InvoiceSummary {
  id: string;
  status: InvoiceStatus;
  sha256: string;
  filename: string;
  page_count: number;
  created_at: string;
  job: JobState | null;
  proposal_id: string | null;
}

export interface Flag {
  code: string;
  severity: string;
  message: string | null;
  action_floor: string | null;
  details: Record<string, unknown>;
}

export interface Evidence {
  ref: string;
  tool: string | null;
  records: string[];
  output: Record<string, unknown> | null;
}

export interface Decision {
  action: Action;
  decided_by: string;
  note: string | null;
  decided_at: string;
}

export type BankOutcome = "confirmed" | "denied" | "no_answer";
export type BankHoldState = "open" | "confirmed" | "denied";

export interface BankCall {
  id: string;
  outcome: BankOutcome;
  iban: string;
  // Always the vendor record's number: the client never sends one.
  phone: string;
  note: string | null;
  actor: string;
  created_at: string;
}

// The bank-change hold (#90): Approve is refused while it is open or denied.
export interface BankCheck {
  state: BankHoldState;
  ibans: string[];
  vendor_name: string | null;
  phone: string | null;
  phone_label: string | null;
  phone_since: string | null;
  current_ibans: string[];
  calls: BankCall[];
}

export interface BankCallLogged {
  invoice_id: string;
  proposal_id: string;
  call: BankCall;
  state: BankHoldState;
  final_action: Action;
  fraud_attempt: boolean;
}

export interface Proposal {
  id: string;
  invoice_id: string;
  invoice_status: InvoiceStatus;
  rule_floor: Action;
  agent_action: Action | null;
  final_action: Action;
  // Attacker-influenced prose: plain text only, never HTML.
  rationale: string;
  created_at: string;
  is_current: boolean;
  flags: Flag[];
  evidence: Evidence[];
  decision: Decision | null;
  // Absent from older API responses; null when the invoice asks for no new account.
  bank_check?: BankCheck | null;
}

export interface DecisionResult {
  proposal_id: string;
  invoice_id: string;
  action: Action;
  proposed_action: Action;
  override: boolean;
  lowered: boolean;
  invoice_status: InvoiceStatus;
  decided_by: string;
  note: string | null;
  decided_at: string;
}

export interface InvoiceAccepted {
  id: string;
  status: InvoiceStatus;
  sha256: string;
}

export interface AuditVerify {
  ok: boolean;
  checked: number;
  first_broken_seq: number | null;
  reason: string | null;
  head_hash: string | null;
}

export interface Health {
  status: string;
  version: string;
}

// GET /invoices/{id}/trace (#70): how the agent reached the newest proposal. Summaries are
// the backend's own words; nothing here is model or invoice text.
export interface TraceRulesStep {
  kind: "rules";
  floor: Action;
  flags: string[];
}

export interface TraceToolStep {
  kind: "tool";
  tool: string;
  input: string;
  result: string;
  ref: string;
  // null on runs recorded before the timings existed.
  ms: number | null;
  cited: boolean;
}

export interface TraceModelStep {
  kind: "model";
  purpose: string;
  status: string;
  input_tokens: number;
  output_tokens: number;
  ms: number | null;
}

export interface TraceRefusedStep {
  kind: "refused";
  ref: string;
}

export interface TraceDecisionStep {
  kind: "decision";
  rule_floor: Action;
  proposed_action: Action | null;
  agent_action: Action | null;
  final_action: Action | null;
  stop_reason: string | null;
}

export type TraceStep =
  | TraceRulesStep
  | TraceToolStep
  | TraceModelStep
  | TraceRefusedStep
  | TraceDecisionStep;

export interface Trace {
  invoice_id: string;
  proposal_id: string;
  agent_ran: boolean;
  skipped: string | null;
  steps: TraceStep[];
  totals: {
    tool_calls: number;
    max_tool_calls: number;
    ms: number;
    input_tokens: number;
    output_tokens: number;
    cost_usd: number | null;
  };
}

// GET /spend (#81). Amounts are decimal strings summed per currency, never converted.
export interface SpendBucket {
  amount: string;
  count: number;
}

export interface SpendWaiting extends SpendBucket {
  decision_count: number;
  clarify_count: number;
}

export interface SpendTotals {
  currency: string;
  approved: SpendBucket;
  waiting: SpendWaiting;
  blocked: SpendBucket;
  total: string;
  count: number;
}

export interface SpendVendor extends SpendTotals {
  vat_id: string;
  name: string | null;
  country: string | null;
  known: boolean;
}

export interface SpendMonth extends SpendTotals {
  month: string;
}

export interface SpendBlocked {
  invoice_id: string;
  proposal_id: string | null;
  vendor_vat_id: string | null;
  vendor_name: string | null;
  invoice_number: string | null;
  issue_date: string | null;
  /** Both null when the invoice's total, currency or VAT id could not be read (#84). */
  total: string | null;
  currency: string | null;
  top_flag: string | null;
}

export interface SpendExcluded {
  processing: number;
  awaiting_quota: number;
  failed: number;
  unreadable: number;
  /** Blocked invoices without a readable total: in the blocked count and list, never summed. */
  blocked_unreadable: number;
}

export interface Spend {
  vendor: string | null;
  date_from: string | null;
  date_to: string | null;
  currencies: SpendTotals[];
  excluded: SpendExcluded;
  undated: number;
  vendors: SpendVendor[];
  months: SpendMonth[];
  blocked_flags: Record<string, number>;
  blocked_invoices: SpendBlocked[];
  blocked_total: number;
  years: number[];
  invoices: InvoiceCard[];
}
