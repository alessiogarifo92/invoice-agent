// The Spend page's vendor ledger as CSV (#88), built in the browser from the loaded answer.
import type { SpendVendor } from "../api/types";

export const LEDGER_COLUMNS = [
  "vendor_name",
  "vat_id",
  "known_vendor",
  "currency",
  "approved_amount",
  "approved_count",
  "waiting_amount",
  "waiting_count",
  "blocked_amount",
  "blocked_count",
  "total_amount",
  "total_count",
] as const;

// A cell a spreadsheet would read as a formula. Vendor names come from uploaded PDFs, so they
// are attacker-controlled: "=HYPERLINK(...)" must stay text.
const FORMULA_START = /^[=+\-@\t\r]/;

/** One RFC 4180 cell: free text that looks like a formula gets a leading apostrophe, then
 * quoting if needed. Amounts (`asText: false`) are left as they are, so "-200.00" stays a number. */
export function csvCell(value: string | number | boolean | null, asText = true): string {
  if (value === null) return "";
  let text = String(value);
  if (asText && typeof value === "string" && FORMULA_START.test(text)) text = `'${text}`;
  return /[",\r\n]/.test(text) ? `"${text.replace(/"/g, '""')}"` : text;
}

/** The ledger, one row per vendor and currency in the order given, with a header row. Amounts
 * stay as the API sends them (dot decimal, never converted). CRLF line ends, as RFC 4180. */
export function vendorLedgerCsv(vendors: SpendVendor[]): string {
  const rows = vendors.map((v) => [
    v.name,
    v.vat_id,
    v.known,
    v.currency,
    v.approved.amount,
    v.approved.count,
    v.waiting.amount,
    v.waiting.count,
    v.blocked.amount,
    v.blocked.count,
    v.total,
    v.count,
  ]);
  // Only the first four columns are free text; the rest are API amounts and counts.
  const line = (r: readonly (string | number | boolean | null)[]) => r.map((v, i) => csvCell(v, i < 4)).join(",");
  return [LEDGER_COLUMNS, ...rows].map(line).join("\r\n") + "\r\n";
}

/** "invoice-agent-spend-2026.csv"; a vendor's page adds its VAT id. */
export function csvFileName(period: string, vatId?: string): string {
  const safe = (s: string) => s.replace(/[^A-Za-z0-9-]/g, "");
  return `invoice-agent-spend-${safe(period) || "all"}${vatId ? `-${safe(vatId)}` : ""}.csv`;
}

/** A data: URL for a download link; the BOM lets Excel read the file as UTF-8. */
export function csvHref(csv: string): string {
  return `data:text/csv;charset=utf-8,${encodeURIComponent(`﻿${csv}`)}`;
}
