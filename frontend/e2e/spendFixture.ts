// GET /spend answers for the specs (#81), aggregated here from a small synthetic invoice list
// the same way the backend does: per currency, newest extraction, never converted.
import type { InvoiceCard, Spend, SpendTotals } from "../src/api/types";

type Bucket = "approved" | "decision" | "clarify" | "blocked";
interface Row {
  vat: string;
  name: string;
  country: string;
  month: string;
  bucket: Bucket;
  cents: number;
  flag?: string;
  n: number;
}

const VENDORS: [string, string, string][] = [
  ["DE811234567", "Martin Office Supplies Synthetica GmbH", "DE"],
  ["NL812345678B01", "Dennenberg IT Hardware Synthetica B.V.", "NL"],
  ["IT01234567890", "Rossi Logistica Synthetica S.r.l.", "IT"],
  ["FR41234567890", "Atelier Lumière Synthetica SAS", "FR"],
  ["ES B12345678", "Iberia Packaging Synthetica S.L.", "ES"],
  ["BE0123456789", "Brabant Cleaning Synthetica BV", "BE"],
  ["AT U12345678", "Alpen Catering Synthetica GmbH", "AT"],
  ["PL1234567890", "Wisła Print Synthetica Sp. z o.o.", "PL"],
  ["IE1234567T", "Liffey Software Synthetica Ltd", "IE"],
  ["PT123456789", "Tejo Furniture Synthetica Lda", "PT"],
  ["DK12345678", "Øresund Security Synthetica ApS", "DK"],
  ["SE123456789001", "Göta Facility Synthetica AB", "SE"],
].map(([vat, name, country]) => [vat.replace(/\s/g, ""), name, country]);

const FLAGS: Record<number, string> = { 0: "iban_not_current", 1: "injection_suspected", 2: "duplicate_confirmed" };

const ROWS: Row[] = [];
let n = 100;
VENDORS.forEach(([vat, name, country], v) => {
  const count = 6 - Math.floor(v / 3);
  for (let i = 0; i < count; i++) {
    n += 1;
    const month = `2026-${String(1 + ((v + i * 2) % 10)).padStart(2, "0")}`;
    let bucket: Bucket = "approved";
    if (i === 1 && v < 3) bucket = "blocked";
    else if (i === 2 && v % 2 === 0) bucket = "decision";
    else if (i === 3 && v % 3 === 0) bucket = "clarify";
    ROWS.push({ vat, name, country, month, bucket, cents: (12 - v) * 41_250 + i * 18_725, flag: bucket === "blocked" ? FLAGS[v] : undefined, n });
  }
});

const money = (c: number) => `${Math.floor(c / 100)}.${String(c % 100).padStart(2, "0")}`;

function totals(rows: Row[]): SpendTotals {
  const sum = (b: Bucket) => rows.filter((r) => r.bucket === b).reduce((s, r) => s + r.cents, 0);
  const count = (b: Bucket) => rows.filter((r) => r.bucket === b).length;
  return {
    currency: "EUR",
    approved: { amount: money(sum("approved")), count: count("approved") },
    waiting: {
      amount: money(sum("decision") + sum("clarify")),
      count: count("decision") + count("clarify"),
      decision_count: count("decision"),
      clarify_count: count("clarify"),
    },
    blocked: { amount: money(sum("blocked")), count: count("blocked") },
    total: money(rows.reduce((s, r) => s + r.cents, 0)),
    count: rows.length,
  };
}

const STATUS = { approved: "approved_for_payment", decision: "pending_approval", clarify: "clarification_requested", blocked: "blocked" } as const;
const ACTION = { approved: "approve", decision: "approve", clarify: "clarify", blocked: "block" } as const;
const id = (k: number) => `00000000-0000-4000-8000-${String(k).padStart(12, "0")}`;

export function spendFor(vendor?: string): Spend {
  const rows = vendor ? ROWS.filter((r) => r.vat === vendor) : ROWS;
  const vats = [...new Set(rows.map((r) => r.vat))];
  const vendors = vats
    .map((vat) => {
      const own = rows.filter((r) => r.vat === vat);
      return { ...totals(own), vat_id: vat, name: own[0].name, country: own[0].country, known: true };
    })
    .sort((a, b) => Number(b.total) - Number(a.total));
  const months = [...new Set(rows.map((r) => r.month))].sort().map((month) => ({ ...totals(rows.filter((r) => r.month === month)), month }));
  const blocked = rows.filter((r) => r.bucket === "blocked").sort((a, b) => b.cents - a.cents);
  const flags: Record<string, number> = {};
  for (const r of blocked) flags[r.flag ?? "none"] = (flags[r.flag ?? "none"] ?? 0) + 1;
  const invoices: InvoiceCard[] = vendor
    ? rows.map((r) => ({
        id: id(r.n),
        status: STATUS[r.bucket],
        filename: `INV-SYN-${r.n}.pdf`,
        created_at: `${r.month}-15T09:00:00Z`,
        proposal_id: id(r.n + 1000),
        final_action: ACTION[r.bucket],
        vendor_name: r.name,
        invoice_number: `SYN-${r.n}`,
        total: money(r.cents),
        currency: "EUR",
        top_flag: r.flag ?? null,
      }))
    : [];
  return {
    vendor: vendor ?? null,
    date_from: null,
    date_to: null,
    currencies: rows.length ? [totals(rows)] : [],
    excluded: { processing: vendor ? 0 : 1, awaiting_quota: 0, failed: vendor ? 0 : 1, unreadable: 0, blocked_unreadable: 0 },
    undated: 0,
    vendors,
    months,
    blocked_flags: flags,
    blocked_invoices: blocked.map((r) => ({
      invoice_id: id(r.n),
      proposal_id: id(r.n + 1000),
      vendor_vat_id: r.vat,
      vendor_name: r.name,
      invoice_number: `SYN-${r.n}`,
      issue_date: `${r.month}-15`,
      total: money(r.cents),
      currency: "EUR",
      top_flag: r.flag ?? null,
    })),
    blocked_total: blocked.length,
    years: rows.length ? [2026] : [],
    invoices,
  };
}
