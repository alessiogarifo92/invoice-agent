import { describe, expect, it } from "vitest";

import { formatDateTime, formatLocalTime, formatMoney, nextUtcMidnight, paragraphs, shortHash } from "./format";

describe("formatMoney", () => {
  it("groups thousands without going through a float", () => {
    expect(formatMoney("1852.02", "EUR")).toBe("1,852.02 EUR");
    expect(formatMoney("123456789012345678.10", "EUR")).toBe("123,456,789,012,345,678.10 EUR");
    expect(formatMoney("-1200.5", null)).toBe("-1,200.5");
    expect(formatMoney("0.00", "EUR")).toBe("0.00 EUR");
  });

  it("shows a dash for a total not extracted yet, and leaves odd strings as they are", () => {
    expect(formatMoney(null, "EUR")).toBe("—");
    expect(formatMoney("12,5 EUR", "EUR")).toBe("12,5 EUR EUR");
  });
});

describe("formatDateTime", () => {
  it("is in the visitor's time zone, with no zone label", () => {
    expect(formatDateTime("2026-11-17T10:42:00Z", "Europe/Rome")).toBe("17 Nov 2026, 11:42");
    expect(formatDateTime("2026-11-17T10:42:00Z", "America/New_York")).toBe("17 Nov 2026, 05:42");
    // Late UTC evening is already the next day further east.
    expect(formatDateTime("2026-11-17T23:30:00Z", "Asia/Tokyo")).toBe("18 Nov 2026, 08:30");
  });

  it("follows a DST change (Europe/Rome, 29 March 2026)", () => {
    expect(formatDateTime("2026-03-28T12:00:00Z", "Europe/Rome")).toBe("28 Mar 2026, 13:00");
    expect(formatDateTime("2026-03-29T12:00:00Z", "Europe/Rome")).toBe("29 Mar 2026, 14:00");
  });

  it("leaves an unreadable value as it is", () => {
    expect(formatDateTime("soon")).toBe("soon");
  });
});

describe("shortHash", () => {
  it("keeps the first 8 hex characters", () => {
    expect(shortHash("3f9ac21b00ffee")).toBe("3f9ac21b");
    expect(shortHash(null)).toBe("");
  });
});

describe("paragraphs", () => {
  it("splits prose on blank lines and drops empty ones", () => {
    expect(paragraphs("One.\n\n\nTwo\nlines.\n\n")).toEqual(["One.", "Two\nlines."]);
    expect(paragraphs("   ")).toEqual([]);
  });
});

describe("nextUtcMidnight", () => {
  it("is the start of the next UTC day, even from just before or at midnight", () => {
    expect(nextUtcMidnight(new Date("2026-12-04T10:00:00Z")).toISOString()).toBe("2026-12-05T00:00:00.000Z");
    expect(nextUtcMidnight(new Date("2026-12-31T23:59:59Z")).toISOString()).toBe("2027-01-01T00:00:00.000Z");
    expect(nextUtcMidnight(new Date("2026-12-05T00:00:00Z")).toISOString()).toBe("2026-12-06T00:00:00.000Z");
  });
});

describe("formatLocalTime", () => {
  const at = (iso: string) => new Date(iso);

  it("shows the reset in the visitor's zone, never in UTC", () => {
    const now = at("2026-12-04T10:00:00Z");
    const reset = nextUtcMidnight(now);
    expect(formatLocalTime(reset, now, "Europe/Rome")).toBe("tomorrow at 01:00 your time");
    // West of UTC the same moment is still today.
    expect(formatLocalTime(reset, now, "America/New_York")).toBe("19:00 your time");
    expect(formatLocalTime(reset, now, "Asia/Tokyo")).toBe("tomorrow at 09:00 your time");
    expect(formatLocalTime(reset, now, "UTC")).toBe("tomorrow at 00:00 your time");
  });

  it("follows a DST change in Europe/Rome (last Sunday of March)", () => {
    // Before the change: 00:00 UTC is 01:00 CET.
    const before = at("2026-03-28T12:00:00Z");
    expect(formatLocalTime(nextUtcMidnight(before), before, "Europe/Rome")).toBe("tomorrow at 01:00 your time");
    // After it: 00:00 UTC is 02:00 CEST.
    const after = at("2026-03-29T12:00:00Z");
    expect(formatLocalTime(nextUtcMidnight(after), after, "Europe/Rome")).toBe("tomorrow at 02:00 your time");
  });

  it("follows a DST change in America/New_York (first Sunday of November)", () => {
    const before = at("2026-10-31T12:00:00Z");
    expect(formatLocalTime(nextUtcMidnight(before), before, "America/New_York")).toBe("20:00 your time");
    const after = at("2026-11-01T12:00:00Z");
    expect(formatLocalTime(nextUtcMidnight(after), after, "America/New_York")).toBe("19:00 your time");
  });

  it("names the date when it is further away, and keeps an unreadable value", () => {
    const now = at("2026-12-04T10:00:00Z");
    expect(formatLocalTime("2026-12-07T08:30:00Z", now, "Europe/Rome")).toBe("7 Dec, 09:30 your time");
    expect(formatLocalTime("not a date", now, "Europe/Rome")).toBe("not a date");
  });
});
