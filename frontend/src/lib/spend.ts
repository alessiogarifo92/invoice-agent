// Spend by vendor (#81, DESIGN.md element 9 "Band + ledger"): the page's wording and numbers
// from GET /spend. Amounts stay decimal strings; any sum or share is done in integer cents,
// so no float ever touches a total. Currencies are never mixed or converted.

import type { SpendExcluded, SpendTotals, SpendVendor } from "../api/types";
import { flagTitle } from "./flags";

const SYMBOLS: Record<string, string> = { EUR: "€", USD: "$", GBP: "£" };

export const TOP_VENDORS = 8;

export type BucketKey = "approved" | "waiting" | "blocked";
export const BUCKETS: BucketKey[] = ["approved", "waiting", "blocked"];
export const BUCKET_LABEL: Record<BucketKey, string> = {
  approved: "Approved",
  waiting: "Waiting",
  blocked: "Blocked",
};

/** "1234.5" -> 123450n; anything unreadable counts as 0. */
export function toCents(amount: string): bigint {
  const match = /^(-?)(\d+)(?:\.(\d+))?$/.exec(amount.trim());
  if (!match) return 0n;
  const [, sign, whole, fraction = ""] = match;
  const cents = BigInt(whole) * 100n + BigInt((fraction + "00").slice(0, 2));
  return sign ? -cents : cents;
}

export function fromCents(cents: bigint): string {
  const sign = cents < 0n ? "-" : "";
  const abs = cents < 0n ? -cents : cents;
  return `${sign}${abs / 100n}.${String(abs % 100n).padStart(2, "0")}`;
}

function grouped(whole: string): string {
  return whole.replace(/\B(?=(\d{3})+(?!\d))/g, ",");
}

/** "€98,612.25" for the common currencies, "98,612.25 CHF" for the others. */
export function money(amount: string, currency: string): string {
  const text = fromCents(toCents(amount));
  const negative = text.startsWith("-");
  const [whole, fraction] = (negative ? text.slice(1) : text).split(".");
  const body = `${grouped(whole)}.${fraction}`;
  const symbol = SYMBOLS[currency];
  if (symbol) return `${negative ? "-" : ""}${symbol}${body}`;
  return `${negative ? "-" : ""}${body} ${currency}`;
}

/** Short form for the phone ledger line: "€18.4k", "€950", "€1.2M". */
export function compactMoney(amount: string, currency: string): string {
  const units = Number(toCents(amount)) / 100;
  const abs = Math.abs(units);
  let body: string;
  // Thresholds on the rounded value, so 999.5 reads "€1k" and 999,950 reads "€1M".
  if (abs >= 999_950) body = `${trimZero((units / 1_000_000).toFixed(1))}M`;
  else if (abs >= 999.5) body = `${trimZero((units / 1000).toFixed(1))}k`;
  else body = String(Math.round(units));
  const symbol = SYMBOLS[currency];
  return symbol ? `${symbol}${body}` : `${body} ${currency}`;
}

function trimZero(value: string): string {
  return value.endsWith(".0") ? value.slice(0, -2) : value;
}

/** Whole-number percent of `part` in `whole`, "0%" when there is nothing. */
export function share(part: string, whole: string): string {
  const w = toCents(whole);
  if (w <= 0n) return "0%";
  const p = toCents(part);
  if (p <= 0n) return "0%";
  // Rounded half up, in integers: (p * 100 / w) + 0.5.
  return `${(p * 200n + w) / (2n * w)}%`;
}

export interface Segment {
  key: BucketKey;
  /** 0..1 of the whole; only buckets with an amount are returned (zero is not drawn). */
  fraction: number;
}

export function segments(totals: SpendTotals): Segment[] {
  const whole = toCents(totals.total);
  if (whole <= 0n) return [];
  return BUCKETS.map((key) => ({ key, cents: toCents(totals[key].amount) }))
    .filter((s) => s.cents > 0n)
    .map((s) => ({ key: s.key, fraction: Number((s.cents * 10000n) / whole) / 10000 }));
}

export interface Tile {
  key: BucketKey;
  label: string;
  share: string | null;
  amount: string;
  count: string;
}

function invoices(n: number): string {
  return `${n} ${n === 1 ? "invoice" : "invoices"}`;
}

/** The three status tiles of one currency; shares only when there is a single currency. */
export function tiles(totals: SpendTotals, withShare: boolean): Tile[] {
  const { waiting } = totals;
  return [
    {
      key: "approved",
      label: "Approved for payment",
      share: withShare ? share(totals.approved.amount, totals.total) : null,
      amount: money(totals.approved.amount, totals.currency),
      count: invoices(totals.approved.count),
    },
    {
      key: "waiting",
      label: "Waiting",
      share: withShare ? share(waiting.amount, totals.total) : null,
      amount: money(waiting.amount, totals.currency),
      count: `${invoices(waiting.count)}: ${waiting.decision_count} to approve, ${waiting.clarify_count} to clarify`,
    },
    {
      key: "blocked",
      label: "Blocked",
      share: withShare ? share(totals.blocked.amount, totals.total) : null,
      amount: money(totals.blocked.amount, totals.currency),
      count: invoices(totals.blocked.count),
    },
  ];
}

/** "Bank account changed (1), possible duplicate (2) and hidden or instruction-like text (1)." */
export function blockedSentence(flags: Record<string, number>): string {
  const parts = Object.entries(flags)
    .sort(([a, x], [b, y]) => y - x || a.localeCompare(b))
    .map(([code, n]) => `${code === "none" ? "no flag recorded" : flagTitle(code).toLowerCase()} (${n})`);
  if (parts.length === 0) return "";
  const list = parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`;
  return `${list.charAt(0).toUpperCase()}${list.slice(1)}.`;
}

/** The headline lines of the band: one per currency with a blocked invoice, then one for the
 * blocked invoices whose amount could not be read. */
export function blockedHeadlines(currencies: SpendTotals[], unreadable = 0): string[] {
  const lines = currencies
    .filter((c) => c.blocked.count > 0)
    .map((c) => `${money(c.blocked.amount, c.currency)} not paid`);
  if (unreadable > 0) lines.push(`${invoices(unreadable)} with an unreadable amount`);
  return lines;
}

/** A blocked row's amount: the total, or "amount unreadable" when it could not be read. */
export function blockedAmount(total: string | null, currency: string | null): string {
  return total !== null && currency !== null ? money(total, currency) : "amount unreadable";
}

const EXCLUDED_WORDS: [keyof SpendExcluded, string][] = [
  ["processing", "still being checked"],
  ["awaiting_quota", "waiting for today's demo budget"],
  ["failed", "could not be processed"],
  ["unreadable", "without a readable total, currency or vendor"],
  ["blocked_unreadable", "blocked without a readable total (listed with the blocked ones)"],
];

/** Which invoices the sums leave out and why; null when none. */
export function excludedSentence(excluded: SpendExcluded, undated: number): string | null {
  const parts = EXCLUDED_WORDS.filter(([key]) => excluded[key] > 0).map(
    ([key, words]) => `${excluded[key]} ${words}`,
  );
  const notCounted = parts.length
    ? `Not counted: ${parts.length === 1 ? parts[0] : `${parts.slice(0, -1).join(", ")} and ${parts.at(-1)}`}.`
    : "";
  const noDate = undated
    ? ` ${invoices(undated)} without an issue date ${undated === 1 ? "is" : "are"} in the totals but not in the months.`
    : "";
  const text = `${notCounted}${noDate}`.trim();
  return text || null;
}

export interface Ranking {
  shown: SpendVendor[];
  rest: SpendVendor[];
  /** The hidden vendors' total, per currency: "€6,178.00" or "€1.00 + $2.00". */
  restTotal: string;
}

export function rankVendors(vendors: SpendVendor[], top = TOP_VENDORS): Ranking {
  const shown = vendors.slice(0, top);
  const rest = vendors.slice(top);
  const sums = new Map<string, bigint>();
  for (const v of rest) sums.set(v.currency, (sums.get(v.currency) ?? 0n) + toCents(v.total));
  const restTotal = [...sums.entries()].map(([c, cents]) => money(fromCents(cents), c)).join(" + ");
  return { shown, rest, restTotal };
}

/** "€18.4k approved · €2.3k waiting · €9.9k blocked", leaving out the empty buckets. */
export function vendorLine(totals: SpendTotals): string {
  return BUCKETS.filter((key) => toCents(totals[key].amount) > 0n)
    .map((key) => `${compactMoney(totals[key].amount, totals.currency)} ${key}`)
    .join(" · ");
}

export function vendorName(v: Pick<SpendVendor, "name" | "vat_id">): string {
  return v.name ?? v.vat_id;
}

const MONTHS = ["Jan", "Feb", "Mar", "Apr", "May", "Jun", "Jul", "Aug", "Sep", "Oct", "Nov", "Dec"];

export function monthLabel(month: string): string {
  const [year, m] = month.split("-");
  return `${MONTHS[Number(m) - 1] ?? m} ${year}`;
}

function nextMonth(month: string): string {
  const [y, m] = month.split("-").map(Number);
  return m === 12 ? `${y + 1}-01` : `${y}-${String(m + 1).padStart(2, "0")}`;
}

export function emptyTotals(currency: string): SpendTotals {
  const zero = { amount: "0.00", count: 0 };
  return {
    currency,
    approved: zero,
    waiting: { ...zero, decision_count: 0, clarify_count: 0 },
    blocked: zero,
    total: "0.00",
    count: 0,
  };
}

export interface MonthColumn {
  month: string;
  label: string;
  totals: SpendTotals;
  /** 0..1 of the tallest month's total. */
  height: number;
}

/** One currency's months from the first to the last, gaps filled with empty months. */
export function monthColumns<T extends SpendTotals & { month: string }>(
  months: T[],
  currency: string,
): MonthColumn[] {
  const own = months.filter((m) => m.currency === currency).sort((a, b) => a.month.localeCompare(b.month));
  if (own.length === 0) return [];
  const byMonth = new Map(own.map((m) => [m.month, m]));
  const last = own[own.length - 1].month;
  const filled: SpendTotals[] = [];
  const keys: string[] = [];
  for (let month = own[0].month; month <= last; month = nextMonth(month)) {
    keys.push(month);
    filled.push(byMonth.get(month) ?? emptyTotals(currency));
    if (keys.length > 240) break; // twenty years: a bad date must not hang the page
  }
  const max = filled.reduce((top, t) => (toCents(t.total) > top ? toCents(t.total) : top), 0n);
  return filled.map((totals, i) => ({
    month: keys[i],
    label: monthLabel(keys[i]),
    totals,
    // Credit notes can make a month negative: such a month has no column height.
    height: max > 0n && toCents(totals.total) > 0n ? Number((toCents(totals.total) * 10000n) / max) / 10000 : 0,
  }));
}

export interface Period {
  value: string;
  label: string;
  from?: string;
  to?: string;
}

/** "All dates" and one entry per year that has invoices, newest first. */
export function periods(years: number[]): Period[] {
  return [
    { value: "all", label: "All dates" },
    ...years.map((y) => ({ value: String(y), label: String(y), from: `${y}-01-01`, to: `${y}-12-31` })),
  ];
}

export function periodRange(value: string): { from?: string; to?: string } {
  if (!/^\d{4}$/.test(value)) return {};
  return { from: `${value}-01-01`, to: `${value}-12-31` };
}
