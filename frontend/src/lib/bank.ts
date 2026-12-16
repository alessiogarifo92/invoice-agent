// The bank-change check (#90, DESIGN.md element 10): the words for each outcome and what the
// decision panel may offer while the hold is open. The server enforces the same rules.

import type { BankCall, BankCheck, BankOutcome } from "../api/types";

export const OUTCOMES: BankOutcome[] = ["confirmed", "denied", "no_answer"];

export const OUTCOME_LABEL: Record<BankOutcome, string> = {
  confirmed: "Yes, we changed bank",
  denied: "No, that's not us",
  no_answer: "No answer",
};

export const OUTCOME_CONSEQUENCE: Record<BankOutcome, string> = {
  confirmed: "Approve becomes possible.",
  denied: "The proposal becomes Block · attempted fraud.",
  no_answer: "Stays on hold. You can call again.",
};

// The outcome as it reads in the call log: "Called … (record): no answer".
export const OUTCOME_LOG: Record<BankOutcome, string> = {
  confirmed: "confirmed the new account",
  denied: "did not change bank",
  no_answer: "no answer",
};

export function callLine(call: BankCall): string {
  return `Called ${call.phone} (record): ${OUTCOME_LOG[call.outcome]}`;
}

/** Why Approve is not offered, or null when it is. */
export function approveHold(check: BankCheck | null | undefined): string | null {
  if (!check) return null;
  if (check.state === "open") return "needs the call";
  if (check.state === "denied") return "vendor denied the change";
  return null;
}

/** The note is required only to confirm: it says who at the vendor confirmed. */
export function noteRequired(outcome: BankOutcome | null): boolean {
  return outcome === "confirmed";
}

/** A `tel:` href for the record phone: digits and a leading plus only. */
export function telHref(phone: string): string {
  return `tel:${phone.replace(/[^\d+]/g, "")}`;
}
