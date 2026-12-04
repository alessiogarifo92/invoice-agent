import { describe, expect, it } from "vitest";

import tokensCss from "../styles/tokens.css?raw";
import { BAND_TOKENS, HEADLINES, contrastRatio, eyebrowText, parseColorTokens } from "./verdict";

const tokens = parseColorTokens(tokensCss);
const ACTIONS = ["block", "clarify", "approve"] as const;

describe("contrastRatio", () => {
  it("matches the WCAG reference values", () => {
    expect(contrastRatio("#000000", "#ffffff")).toBeCloseTo(21, 5);
    expect(contrastRatio("#ffffff", "#ffffff")).toBeCloseTo(1, 5);
    expect(contrastRatio("#777777", "#ffffff")).toBeCloseTo(4.48, 2);
  });

  it("is symmetric", () => {
    expect(contrastRatio("#b42318", "#fbe4e1")).toBeCloseTo(contrastRatio("#fbe4e1", "#b42318"), 10);
  });

  it("rejects anything that is not #rrggbb", () => {
    expect(() => contrastRatio("red", "#ffffff")).toThrow(/rrggbb/);
    expect(() => contrastRatio("#fff", "#ffffff")).toThrow(/rrggbb/);
  });
});

describe("parseColorTokens", () => {
  it("reads hex custom properties and skips everything else", () => {
    expect(parseColorTokens(":root{--a: #ABCDEF; --b: 12px; --c:#000000;}")).toEqual({ a: "#ABCDEF", c: "#000000" });
  });

  it("finds every band token in tokens.css", () => {
    for (const a of ACTIONS) {
      const t = BAND_TOKENS[a];
      expect(tokens[t.bg], t.bg).toMatch(/^#/);
      expect(tokens[t.rule], t.rule).toMatch(/^#/);
      expect(tokens[t.text], t.text).toMatch(/^#/);
    }
  });
});

describe("verdict band contrast (WCAG AA, 4.5:1 for text)", () => {
  for (const a of ACTIONS) {
    it(`${a}: eyebrow and ink text read on the band`, () => {
      const bg = tokens[BAND_TOKENS[a].bg];
      expect(contrastRatio(tokens[BAND_TOKENS[a].text], bg)).toBeGreaterThanOrEqual(4.5);
      expect(contrastRatio(tokens.ink, bg)).toBeGreaterThanOrEqual(4.5);
    });
    it(`${a}: the left rule stands out from the band (3:1, non-text)`, () => {
      expect(contrastRatio(tokens[BAND_TOKENS[a].rule], tokens[BAND_TOKENS[a].bg])).toBeGreaterThanOrEqual(3);
    });
  }
});

describe("eyebrowText", () => {
  it("names the action", () => {
    expect(eyebrowText("Block")).toBe("Proposed action · Block");
  });
  it("adds the status of a closed case", () => {
    expect(eyebrowText("Approve", "Approved")).toBe("Proposed action · Approve · Approved");
  });
  it("ignores an empty status", () => {
    expect(eyebrowText("Clarify", "")).toBe("Proposed action · Clarify");
  });
});

describe("HEADLINES", () => {
  it("has a headline for every action", () => {
    for (const a of ACTIONS) expect(HEADLINES[a].length).toBeGreaterThan(0);
  });
});
