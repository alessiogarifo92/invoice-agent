import { describe, expect, it } from "vitest";

import type { InvoiceCard } from "../api/types";
import { ACTION_MEANING, STORIES, samplePdfUrl, storyTarget } from "./stories";

function card(id: string, filename: string, created_at: string): InvoiceCard {
  return {
    id,
    status: "pending_approval",
    filename,
    created_at,
    proposal_id: null,
    final_action: null,
    vendor_name: null,
    invoice_number: null,
    total: null,
    currency: null,
    top_flag: null,
  };
}

describe("stories", () => {
  it("features four seeded scenarios, each with a hook", () => {
    expect(STORIES.map((s) => s.seed)).toEqual([
      "INV-SEED-058",
      "INV-SEED-037",
      "INV-SEED-063",
      "INV-SEED-001",
    ]);
    for (const story of STORIES) expect(story.hook.length).toBeGreaterThan(10);
  });

  it("opens the newest case uploaded from the story's PDF", () => {
    const cards = [
      card("new", "INV-SEED-037.pdf", "2026-11-17T10:00:00Z"),
      card("other", "INV-SEED-058.pdf", "2026-11-17T09:00:00Z"),
      card("old", "INV-SEED-037.pdf", "2026-11-16T10:00:00Z"),
    ];
    expect(storyTarget(STORIES[1], cards)).toEqual({ kind: "case", id: "new" });
    // Order of the list does not matter, only created_at.
    expect(storyTarget(STORIES[1], [...cards].reverse())).toEqual({ kind: "case", id: "new" });
  });

  it("matches the filename exactly, ignoring case", () => {
    const cards = [card("a", "inv-seed-001.PDF", "2026-11-17T10:00:00Z"), card("b", "INV-SEED-0011.pdf", "2026-11-17T11:00:00Z")];
    expect(storyTarget(STORIES[3], cards)).toEqual({ kind: "case", id: "a" });
  });

  it("falls back to the synthetic sample PDF when the inbox lacks the case", () => {
    expect(storyTarget(STORIES[0], [])).toEqual({ kind: "pdf", href: samplePdfUrl("INV-SEED-058") });
    expect(samplePdfUrl("INV-SEED-058")).toBe(
      "https://github.com/alessiogarifo92/invoice-agent/blob/main/data/seed/invoices/INV-SEED-058.pdf",
    );
  });

  it("explains every action in one plain line", () => {
    expect(Object.keys(ACTION_MEANING).sort()).toEqual(["approve", "block", "clarify"]);
    expect(ACTION_MEANING.clarify).toMatch(/vendor/i);
  });
});
