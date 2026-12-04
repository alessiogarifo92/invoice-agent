import { mount } from "@vue/test-utils";
import { describe, expect, it } from "vitest";

import ChainMark from "./ChainMark.vue";
import VerdictBand from "./VerdictBand.vue";

describe("VerdictBand", () => {
  it.each([
    ["block", "Block this payment", "Proposed action · Block"],
    ["clarify", "Ask the vendor before paying", "Proposed action · Clarify"],
    ["approve", "Ready to approve", "Proposed action · Approve"],
  ] as const)("%s: band class, headline, eyebrow and meaning", (action, headline, eyebrow) => {
    const w = mount(VerdictBand, { props: { action } });
    const band = w.get("[data-testid=verdict-band]");
    expect(band.classes()).toContain(`band-${action}`);
    expect(band.attributes("data-action")).toBe(action);
    expect(w.get("h1").text()).toBe(headline);
    expect(w.get("h1").attributes("id")).toBe("verdict-title");
    expect(w.get("[data-testid=verdict-eyebrow]").text()).toBe(eyebrow);
    expect(w.get("[data-testid=verdict-meaning]").text().length).toBeGreaterThan(0);
  });

  it("adds the status of a closed case to the eyebrow", () => {
    const w = mount(VerdictBand, { props: { action: "block", closedLabel: "Blocked" } });
    expect(w.get("[data-testid=verdict-eyebrow]").text()).toBe("Proposed action · Block · Blocked");
  });

  it("keeps the icon out of the accessibility tree", () => {
    const svg = mount(VerdictBand, { props: { action: "approve" } }).get("svg");
    expect(svg.attributes("aria-hidden")).toBe("true");
    expect(svg.attributes("focusable")).toBe("false");
  });

  it("draws a different icon per action", () => {
    const paths = (["block", "clarify", "approve"] as const).map(
      (action) => mount(VerdictBand, { props: { action } }).get("svg path").attributes("d"),
    );
    expect(new Set(paths).size).toBe(3);
  });
});

describe("ChainMark", () => {
  it("is decorative, with the last of three nodes filled", () => {
    const w = mount(ChainMark);
    const svg = w.get("svg");
    expect(svg.attributes("aria-hidden")).toBe("true");
    const circles = w.findAll("circle");
    expect(circles).toHaveLength(3);
    expect(circles.map((c) => c.attributes("fill"))).toEqual(["none", "none", "currentColor"]);
  });
});
