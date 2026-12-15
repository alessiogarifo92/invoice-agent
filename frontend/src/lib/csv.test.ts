import { describe, expect, it } from "vitest";

import type { SpendVendor } from "../api/types";

import { csvCell, csvFileName, csvHref, LEDGER_COLUMNS, vendorLedgerCsv } from "./csv";

function vendor(name: string | null, vat: string, total: string, currency = "EUR"): SpendVendor {
  return {
    vat_id: vat,
    name,
    country: "IT",
    known: name !== null,
    currency,
    approved: { amount: total, count: 1 },
    waiting: { amount: "0.00", count: 0, decision_count: 0, clarify_count: 0 },
    blocked: { amount: "0.00", count: 0 },
    total,
    count: 1,
  };
}

describe("csvCell", () => {
  it("quotes commas, quotes and line breaks", () => {
    expect(csvCell("Kris, Wuckert and Spencer")).toBe('"Kris, Wuckert and Spencer"');
    expect(csvCell('The "best" Srl')).toBe('"The ""best"" Srl"');
    expect(csvCell("two\nlines")).toBe('"two\nlines"');
    expect(csvCell("Società Àlfa")).toBe("Società Àlfa");
    expect(csvCell(null)).toBe("");
    expect(csvCell(true)).toBe("true");
    expect(csvCell(3)).toBe("3");
  });

  it("keeps formula-like text as text", () => {
    expect(csvCell('=HYPERLINK("http://x","y")')).toBe(`"'=HYPERLINK(""http://x"",""y"")"`);
    expect(csvCell("+39 cmd")).toBe("'+39 cmd");
    expect(csvCell("-1+1")).toBe("'-1+1");
    expect(csvCell("@SUM(A1)")).toBe("'@SUM(A1)");
    expect(csvCell("\tx")).toBe("'\tx");
    expect(csvCell("\rx")).toBe(`"'\rx"`);
  });

  it("leaves amounts alone, negative ones included", () => {
    // A credit note's total is negative and must stay a number in the spreadsheet.
    expect(csvCell("-200.00", false)).toBe("-200.00");
    expect(vendorLedgerCsv([vendor("-Minus Srl", "IT09", "-200.00")]).split("\r\n")[1]).toBe(
      "'-Minus Srl,IT09,true,EUR,-200.00,1,0.00,0,0.00,0,-200.00,1",
    );
  });
});

describe("vendorLedgerCsv", () => {
  it("writes a header and every vendor in order, CRLF", () => {
    const csv = vendorLedgerCsv([vendor("Acme, S.r.l.", "IT01", "10.00"), vendor(null, "FR02", "5.50", "USD")]);
    const lines = csv.split("\r\n");
    expect(lines[0]).toBe(LEDGER_COLUMNS.join(","));
    expect(lines[1]).toBe('"Acme, S.r.l.",IT01,true,EUR,10.00,1,0.00,0,0.00,0,10.00,1');
    expect(lines[2]).toBe(",FR02,false,USD,5.50,1,0.00,0,0.00,0,5.50,1");
    expect(lines[3]).toBe("");
  });

  it("writes only the header for no vendors", () => {
    expect(vendorLedgerCsv([])).toBe(`${LEDGER_COLUMNS.join(",")}\r\n`);
  });
});

describe("csvFileName and csvHref", () => {
  it("names the file after the period and vendor", () => {
    expect(csvFileName("all")).toBe("invoice-agent-spend-all.csv");
    expect(csvFileName("2026", "IT01234567890")).toBe("invoice-agent-spend-2026-IT01234567890.csv");
    expect(csvFileName("../x")).toBe("invoice-agent-spend-x.csv");
  });

  it("encodes the file with a BOM", () => {
    expect(decodeURIComponent(csvHref("a,b\r\n").split(",").slice(1).join(","))).toBe("﻿a,b\r\n");
  });
});
