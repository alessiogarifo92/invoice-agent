import { describe, expect, it } from "vitest";

import type { SpendMonth, SpendTotals, SpendVendor } from "../api/types";
import {
  blockedAmount,
  blockedHeadlines,
  blockedSentence,
  compactMoney,
  excludedSentence,
  fromCents,
  money,
  monthColumns,
  periodRange,
  periods,
  rankVendors,
  segments,
  share,
  tiles,
  toCents,
  vendorLine,
} from "./spend";

function totals(approved: string, waiting: string, blocked: string, currency = "EUR"): SpendTotals {
  const total = fromCents(toCents(approved) + toCents(waiting) + toCents(blocked));
  return {
    currency,
    approved: { amount: approved, count: 2 },
    waiting: { amount: waiting, count: 3, decision_count: 1, clarify_count: 2 },
    blocked: { amount: blocked, count: toCents(blocked) === 0n ? 0 : 1 },
    total,
    count: 6,
  };
}

function vendor(vat: string, total: string, currency = "EUR"): SpendVendor {
  return { ...totals(total, "0.00", "0.00", currency), vat_id: vat, name: `Vendor ${vat}`, country: "IT", known: true };
}

describe("cents", () => {
  it("parses and prints decimal strings without floats", () => {
    expect(toCents("98612.25")).toBe(9861225n);
    expect(toCents("0.1")).toBe(10n);
    expect(toCents("-3.456")).toBe(-345n);
    expect(toCents("abc")).toBe(0n);
    expect(fromCents(9861225n)).toBe("98612.25");
    expect(fromCents(-5n)).toBe("-0.05");
  });
});

describe("money", () => {
  it("uses the symbol for common currencies and the code otherwise", () => {
    expect(money("98612.25", "EUR")).toBe("€98,612.25");
    expect(money("1000", "USD")).toBe("$1,000.00");
    expect(money("1234567.5", "CHF")).toBe("1,234,567.50 CHF");
  });

  it("shortens for the phone line", () => {
    expect(compactMoney("18420.00", "EUR")).toBe("€18.4k");
    expect(compactMoney("2000.00", "EUR")).toBe("€2k");
    expect(compactMoney("950.40", "EUR")).toBe("€950");
    expect(compactMoney("1250000", "USD")).toBe("$1.3M");
    expect(compactMoney("12.00", "CHF")).toBe("12 CHF");
    // Thresholds on the rounded value: never "€1000" or "€1000k".
    expect(compactMoney("999.50", "EUR")).toBe("€1k");
    expect(compactMoney("999950.00", "EUR")).toBe("€1M");
    expect(compactMoney("-2500.00", "EUR")).toBe("€-2.5k");
  });
});

describe("share and segments", () => {
  it("rounds half up in integers", () => {
    expect(share("74931.75", "98612.25")).toBe("76%");
    expect(share("1", "8")).toBe("13%");
    expect(share("0", "10")).toBe("0%");
    expect(share("5", "0")).toBe("0%");
  });

  it("leaves zero buckets out", () => {
    const parts = segments(totals("75.00", "0.00", "25.00"));
    expect(parts).toEqual([
      { key: "approved", fraction: 0.75 },
      { key: "blocked", fraction: 0.25 },
    ]);
    expect(segments(totals("0", "0", "0"))).toEqual([]);
  });
});

describe("tiles", () => {
  it("words the waiting split and shows shares only for one currency", () => {
    const [approved, waiting, blocked] = tiles(totals("74931.75", "9380.50", "14300.00"), true);
    expect(approved).toMatchObject({ amount: "€74,931.75", share: "76%", count: "2 invoices" });
    expect(waiting.count).toBe("3 invoices: 1 to approve, 2 to clarify");
    expect(blocked).toMatchObject({ amount: "€14,300.00", count: "1 invoice", share: "15%" });
    expect(tiles(totals("1", "1", "1"), false).every((t) => t.share === null)).toBe(true);
  });
});

describe("the band", () => {
  it("builds one sentence from the flag counts, most frequent first", () => {
    expect(blockedSentence({ iban_not_current: 1, duplicate_confirmed: 1, injection_suspected: 2 })).toBe(
      "Hidden or instruction-like text (2), already invoiced: same invoice number (1) and bank account changed (1).",
    );
    expect(blockedSentence({ none: 1 })).toBe("No flag recorded (1).");
    expect(blockedSentence({})).toBe("");
  });

  it("has one headline per currency with something blocked", () => {
    expect(
      blockedHeadlines([totals("1", "0", "14300", "EUR"), totals("5", "0", "0", "USD"), totals("0", "0", "20", "GBP")]),
    ).toEqual(["€14,300.00 not paid", "£20.00 not paid"]);
    // A blocked credit note still counts as blocked: the band never says both things.
    const credit = { ...totals("1", "0", "0"), blocked: { amount: "-200.00", count: 1 } };
    expect(blockedHeadlines([credit])).toEqual(["-€200.00 not paid"]);
  });

  it("adds a line for blocked invoices whose amount could not be read", () => {
    expect(blockedHeadlines([totals("1", "0", "14300", "EUR")], 2)).toEqual([
      "€14,300.00 not paid",
      "2 invoices with an unreadable amount",
    ]);
    expect(blockedHeadlines([], 1)).toEqual(["1 invoice with an unreadable amount"]);
  });
});

describe("blockedAmount", () => {
  it("prints the total, or says it could not be read", () => {
    expect(blockedAmount("9900.00", "EUR")).toBe("€9,900.00");
    expect(blockedAmount(null, null)).toBe("amount unreadable");
    expect(blockedAmount("10.00", null)).toBe("amount unreadable");
  });
});

describe("excludedSentence", () => {
  it("names what is left out and why", () => {
    expect(excludedSentence({ processing: 1, awaiting_quota: 0, failed: 1, unreadable: 0, blocked_unreadable: 0 }, 0)).toBe(
      "Not counted: 1 still being checked and 1 could not be processed.",
    );
    expect(excludedSentence({ processing: 0, awaiting_quota: 0, failed: 0, unreadable: 0, blocked_unreadable: 0 }, 2)).toBe(
      "2 invoices without an issue date are in the totals but not in the months.",
    );
    expect(excludedSentence({ processing: 0, awaiting_quota: 0, failed: 0, unreadable: 0, blocked_unreadable: 0 }, 0)).toBeNull();
    expect(excludedSentence({ processing: 0, awaiting_quota: 0, failed: 0, unreadable: 1, blocked_unreadable: 2 }, 0)).toBe(
      "Not counted: 1 without a readable total, currency or vendor and 2 blocked without a readable total (listed with the blocked ones).",
    );
  });
});

describe("rankVendors", () => {
  it("shows the top 8 and totals the rest per currency", () => {
    const list = [
      ...Array.from({ length: 8 }, (_, i) => vendor(`T${i}`, "1000.00")),
      vendor("R1", "4000.00"),
      vendor("R2", "2178.00"),
      vendor("R3", "5.00", "USD"),
    ];
    const ranking = rankVendors(list);
    expect(ranking.shown).toHaveLength(8);
    expect(ranking.rest.map((v) => v.vat_id)).toEqual(["R1", "R2", "R3"]);
    expect(ranking.restTotal).toBe("€6,178.00 + $5.00");
  });

  it("has no rest when there are few vendors", () => {
    expect(rankVendors([vendor("A", "1")])).toEqual({ shown: [vendor("A", "1")], rest: [], restTotal: "" });
  });
});

describe("vendorLine", () => {
  it("is the phone ledger's text line", () => {
    expect(vendorLine(totals("18420.00", "2300.00", "9900.00"))).toBe("€18.4k approved · €2.3k waiting · €9.9k blocked");
    expect(vendorLine(totals("500.00", "0.00", "0.00"))).toBe("€500 approved");
  });
});

describe("monthColumns", () => {
  it("fills the gaps of one currency and scales to the tallest month", () => {
    const month = (m: string, approved: string, currency = "EUR"): SpendMonth => ({ ...totals(approved, "0", "0", currency), month: m });
    const columns = monthColumns([month("2026-12", "50"), month("2027-02", "100"), month("2027-01", "1", "USD")], "EUR");
    expect(columns.map((c) => c.month)).toEqual(["2026-12", "2027-01", "2027-02"]);
    expect(columns.map((c) => c.label)).toEqual(["Dec 2026", "Jan 2027", "Feb 2027"]);
    expect(columns.map((c) => c.height)).toEqual([0.5, 0, 1]);
    expect(columns[1].totals.total).toBe("0.00");
    expect(monthColumns([], "EUR")).toEqual([]);
    const negative = monthColumns([month("2026-01", "-5"), month("2026-02", "10")], "EUR");
    expect(negative.map((c) => c.height)).toEqual([0, 1]);
  });
});

describe("periods", () => {
  it("offers all dates and each year", () => {
    expect(periods([2026, 2025]).map((p) => p.label)).toEqual(["All dates", "2026", "2025"]);
    expect(periodRange("2026")).toEqual({ from: "2026-01-01", to: "2026-12-31" });
    expect(periodRange("all")).toEqual({});
    expect(periodRange("2026-01-01")).toEqual({});
  });
});
