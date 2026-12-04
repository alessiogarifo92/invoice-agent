// What an inbox card says (#58): the vendor and number once they are read, and why the case
// was flagged, so Block and Clarify cards differ by their reason and not only by the pill.

import type { InvoiceCard } from "../api/types";
import { flagTitle } from "./flags";
import { statusView } from "./status";

export interface CardText {
  title: string;
  // The secondary line: the printed number once a vendor is known, else the uploaded file.
  reference: string;
  summary: string;
  // null hides the total: no bare dash for a value that was never read.
  total: string | null;
}

const READING = new Set(["received", "processing"]);

export function cardText(card: InvoiceCard): CardText {
  const view = statusView(card.status, card.final_action);
  const vendor = card.vendor_name?.trim() || null;
  const title = vendor ?? (READING.has(card.status) ? "Reading…" : "Details not extracted yet");
  const reference = vendor ? (card.invoice_number?.trim() || card.filename) : card.filename;
  return { title, reference, summary: summary(card, view.summary), total: card.total };
}

function summary(card: InvoiceCard, fallback: string): string {
  const flag = card.top_flag;
  if (!flag) return fallback;
  if (card.status === "pending_approval") return `${flagTitle(flag)}. Waiting for a person to decide.`;
  // A decided case keeps its reason next to what the reviewer did.
  if (statusView(card.status).state === "decided") return `${flagTitle(flag)}. ${fallback}`;
  return fallback;
}
