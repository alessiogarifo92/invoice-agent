// The inbox order (#61): what needs a person first, the decided cases apart, and one line
// of counts so nine cards are not read one by one to know where things stand.

import type { InvoiceCard, InvoiceStatus } from "../api/types";
import { ACTION_ORDER } from "./status";

// Lower comes first. Within a rank, a stronger proposed action, then the newest.
const RANK: Record<InvoiceStatus, number> = {
  pending_approval: 0,
  awaiting_quota: 1,
  received: 2,
  processing: 2,
  failed: 3,
  blocked: 4,
  clarification_requested: 4,
  approved_for_payment: 4,
};

const DECIDED = new Set<InvoiceStatus>(["blocked", "clarification_requested", "approved_for_payment"]);

export function isDecided(card: InvoiceCard): boolean {
  return DECIDED.has(card.status);
}

function compare(a: InvoiceCard, b: InvoiceCard): number {
  const rank = (RANK[a.status] ?? 5) - (RANK[b.status] ?? 5);
  if (rank) return rank;
  const action = (b.final_action ? ACTION_ORDER[b.final_action] : -1) - (a.final_action ? ACTION_ORDER[a.final_action] : -1);
  if (action && a.status === "pending_approval") return action;
  return b.created_at.localeCompare(a.created_at);
}

export interface InboxGroups {
  open: InvoiceCard[];
  decided: InvoiceCard[];
}

/** Needs-you first (Block before Clarify before Approve), then waiting or failed; decided apart. */
export function groupCases(cards: readonly InvoiceCard[]): InboxGroups {
  const sorted = [...cards].sort(compare);
  return { open: sorted.filter((c) => !isDecided(c)), decided: sorted.filter(isDecided) };
}

const PARTS: [string, (c: InvoiceCard) => boolean, (n: number) => string][] = [
  ["review", (c) => c.status === "pending_approval", (n) => `${n} need${n === 1 ? "s" : ""} review`],
  ["waiting", (c) => ["received", "processing", "awaiting_quota"].includes(c.status), (n) => `${n} in progress`],
  ["failed", (c) => c.status === "failed", (n) => `${n} failed`],
  ["blocked", (c) => c.status === "blocked", (n) => `${n} blocked`],
  ["clarifying", (c) => c.status === "clarification_requested", (n) => `${n} clarifying`],
  ["approved", (c) => c.status === "approved_for_payment", (n) => `${n} approved`],
];

/** "3 need review · 2 in progress · 1 blocked · 1 approved"; zero counts are left out. */
export function countsLine(cards: readonly InvoiceCard[]): string {
  return PARTS.map(([, match, word]) => [cards.filter(match).length, word] as const)
    .filter(([n]) => n > 0)
    .map(([n, word]) => word(n))
    .join(" · ");
}
