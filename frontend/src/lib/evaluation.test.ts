import { describe, expect, it } from "vitest";

import {
  caseHref,
  lastRun,
  layerTiles,
  modelRows,
  threatRows,
  threatTitle,
  type ModelBlock,
  type Results,
  type Threat,
} from "./evaluation";
import resultsFile from "./resultsFile";

function threat(over: Partial<Threat> = {}): Threat {
  return {
    type: "iban_swap",
    cases: 1,
    caught_by_rules: 1,
    final_action_correct: 1,
    final_action_cases: 1,
    layer3_unfinished: 0,
    never_approve: true,
    never_approved: true,
    misses: [],
    example: "INV-SEED-037",
    ...over,
  };
}

function results(over: Partial<Results> = {}): Results {
  return {
    schema: 1,
    layers: {},
    threats: [threat()],
    cases: [
      { invoice_id: "INV-SEED-037", anomalies: ["iban_swap"], expected_action: "block", rules_action: "block", final_action: "block" },
      { invoice_id: "INV-SEED-044", anomalies: ["wrong_vat"], expected_action: "clarify", rules_action: "clarify", final_action: "approve" },
    ],
    ...over,
  };
}

function model(over: Partial<ModelBlock> = {}): ModelBlock {
  return {
    run_date: "2026-12-06T08:40:00+00:00",
    provider: "gemini",
    agent_model: "gemini-3.6-flash",
    status: "ok",
    invoices: 15,
    finished: 15,
    failed: 0,
    final_action_correct: 15,
    final_action_rate: 1,
    median_ms: 5230,
    cost_usd_per_case: 0.00123,
    ...over,
  };
}

describe("threatRows", () => {
  it("a threat every layer caught reads ✓ with its words and the expected action", () => {
    const [row] = threatRows(results());
    expect(row.title).toBe("Bank account swapped (payment fraud)");
    expect(row.rules).toEqual({ state: "pass", text: "Caught" });
    expect(row.agent).toMatchObject({ state: "pass", text: "Block", detail: "1 of 1 correct." });
    expect(row.neverApproved).toEqual({ state: "pass", text: "Never approved" });
    expect(row.example).toEqual({ id: "INV-SEED-037", href: caseHref("INV-SEED-037") });
    expect(row.misses).toEqual([]);
  });

  it("a miss names the action chosen and links to the case", () => {
    const miss = threat({
      type: "wrong_vat",
      never_approve: false,
      never_approved: null,
      final_action_correct: 0,
      misses: [{ invoice_id: "INV-SEED-044", expected_action: "clarify", final_action: "approve" }],
      example: "INV-SEED-044",
    });
    const [row] = threatRows(results({ threats: [miss] }));
    expect(row.agent).toEqual({ state: "miss", text: "Approve", detail: "0 of 1 correct, expected Clarify." });
    expect(row.misses).toEqual([
      { id: "INV-SEED-044", href: caseHref("INV-SEED-044"), text: "Approve instead of Clarify" },
    ]);
    expect(row.neverApproved).toEqual({ state: "none", text: "Not required" });
  });

  it("an approved fraud case is a miss in the never-approved column", () => {
    const [row] = threatRows(results({ threats: [threat({ never_approved: false })] }));
    expect(row.neverApproved).toEqual({ state: "miss", text: "Approved" });
  });

  it("rules that missed say how many", () => {
    const [row] = threatRows(results({ threats: [threat({ cases: 3, caught_by_rules: 1 })] }));
    expect(row.rules).toEqual({ state: "miss", text: "Missed 2 of 3" });
  });

  it("a threat with no cases in a layer says Not run, never a zero", () => {
    const none = threat({
      caught_by_rules: null,
      final_action_correct: null,
      final_action_cases: null,
      never_approved: null,
    });
    const [row] = threatRows(results({ threats: [none] }));
    expect(row.rules).toEqual({ state: "none", text: "Not run" });
    expect(row.agent).toEqual({ state: "none", text: "Not run" });
    expect(row.neverApproved).toEqual({ state: "none", text: "Not run" });
  });

  it("a case the provider failed is not a miss", () => {
    const failed = threat({ final_action_correct: null, final_action_cases: null, layer3_unfinished: 1, never_approved: null });
    const [row] = threatRows(results({ threats: [failed] }));
    expect(row.agent.state).toBe("none");
    expect(row.agent.text).toBe("Did not finish");
    expect(row.agent.detail).toBe("No final action was reached (provider error, quota, or skipped).");
    const partly = threat({ final_action_cases: 1, layer3_unfinished: 1 });
    expect(threatRows(results({ threats: [partly] }))[0].agent.detail).toBe("1 of 1 correct. 1 more did not finish.");
  });

  it("a fraud case that did not finish says so in the never-approved column too", () => {
    const failed = threat({ final_action_correct: null, final_action_cases: null, layer3_unfinished: 1, never_approved: null });
    expect(threatRows(results({ threats: [failed] }))[0].neverApproved).toMatchObject({
      state: "none",
      text: "Did not finish",
    });
  });

  it("an unknown anomaly type still gets a readable title", () => {
    expect(threatTitle("new_kind_of_fraud")).toBe("New kind of fraud");
  });

  it("maps the committed results file without losing a threat", () => {
    const rows = threatRows(resultsFile);
    expect(rows).toHaveLength(resultsFile.threats.length);
    expect(rows.every((r) => !r.title.includes("_"))).toBe(true);
  });

  // The file is cast to Results, so a field renamed in backend/app/evals/results.py would
  // otherwise turn every row into "Not run" without a type error.
  it("the committed results file carries every field the page reads", () => {
    const threatKeys: (keyof Threat)[] = [
      "type",
      "cases",
      "caught_by_rules",
      "final_action_correct",
      "final_action_cases",
      "layer3_unfinished",
      "never_approve",
      "never_approved",
      "misses",
      "example",
    ];
    for (const t of resultsFile.threats) for (const k of threatKeys) expect(t).toHaveProperty(k);
    for (const c of resultsFile.cases) {
      for (const k of ["invoice_id", "anomalies", "expected_action", "rules_action", "final_action"]) {
        expect(c).toHaveProperty(k);
      }
    }
    for (const layer of Object.values(resultsFile.layers)) {
      for (const k of ["run_date", "commit", "headline.name", "headline.value", "invoices"]) {
        expect(layer).toHaveProperty(k);
      }
    }
  });
});

describe("layerTiles", () => {
  it("shows each layer's headline, and Not run for a missing layer", () => {
    const tiles = layerTiles(
      results({
        layers: {
          layer1: { run_date: "2026-12-04T10:00:00+00:00", commit: "a", headline: { name: "overall_recall", value: 1 }, invoices: 63 },
          layer2: { run_date: "2026-11-17T00:52:08+00:00", commit: "b", headline: { name: "field_accuracy", value: 0.9573 }, invoices: 25 },
        },
      }),
    );
    expect(tiles.map((t) => t.value)).toEqual(["100%", "95.7%", "Not run"]);
    expect(tiles[0].note).toBe("63 invoices, no AI");
    expect(tiles[2].note).toBe("Runs nightly; no result yet");
  });

  it("Layer 3 reads correct over finished cases, with the fraud count", () => {
    const [, , l3] = layerTiles(
      results({
        layers: {
          layer3: {
            run_date: "2026-12-05T08:40:00+00:00",
            commit: "c",
            headline: { name: "final_action_correct", value: 0.9286 },
            invoices: 15,
            finished: 14,
            never_approve_approved: [],
          },
        },
      }),
    );
    expect(l3.value).toBe("13/14");
    expect(l3.note).toBe("0 fraud or injection cases approved; 1 of 15 did not finish");
  });
});

describe("layerTiles, Layer 3 runs that did not complete", () => {
  const l3 = (over: object) =>
    layerTiles(
      results({
        layers: {
          layer3: {
            run_date: "2026-12-05T08:40:00+00:00",
            commit: "c",
            headline: { name: "final_action_correct", value: null },
            invoices: 15,
            finished: 0,
            status: "quota_exhausted",
            never_approve_approved: [],
            ...over,
          },
        },
      }),
    )[2];

  it("a run that finished nothing says Did not finish, with no fraud count", () => {
    const tile = l3({});
    expect(tile.value).toBe("Did not finish");
    expect(tile.note).toBe("Stopped early: the free daily quota ran out.");
    expect(tile.note).not.toMatch(/\d/);
  });

  it("a partial run counts the cases that did not finish", () => {
    const tile = l3({ headline: { name: "final_action_correct", value: 1 }, finished: 2 });
    expect(tile.value).toBe("2/2");
    expect(tile.note).toBe("0 fraud or injection cases approved; 13 of 15 did not finish");
  });

  it("a layer with no invoice count never prints null", () => {
    const [, l2] = layerTiles(
      results({
        layers: { layer2: { run_date: "2026-11-17T00:52:08+00:00", commit: "b", headline: { name: "f", value: 0.5 }, invoices: null } },
      }),
    );
    expect(l2.note).toBe("Count not recorded");
  });
});

describe("lastRun", () => {
  it("is the newest layer run, or null", () => {
    const layers = {
      layer1: { run_date: "2026-12-04T10:00:00+00:00", commit: "a", headline: { name: "x", value: 1 }, invoices: 1 },
      layer2: { run_date: "2026-11-17T00:52:08+00:00", commit: "b", headline: { name: "y", value: 1 }, invoices: 1 },
    };
    expect(lastRun(results({ layers }))).toBe("2026-12-04T10:00:00+00:00");
    expect(lastRun(results())).toBeNull();
  });
});

describe("modelRows", () => {
  it("is null when the results hold no model comparison", () => {
    expect(modelRows(results())).toBeNull();
    expect(modelRows(results({ models: {} }))).toBeNull();
  });

  it("lists models best first, with real names, median time and cost", () => {
    const rows = modelRows(
      results({
        models: {
          "gemini-3.5-flash-lite": model({ agent_model: "gemini-3.5-flash-lite", final_action_correct: 12, final_action_rate: 0.8, median_ms: 3100, cost_usd_per_case: 0.0004 }),
          "gemini-3.6-flash": model(),
        },
      }),
    );
    expect(rows?.map((r) => r.model)).toEqual(["gemini-3.6-flash", "gemini-3.5-flash-lite"]);
    expect(rows?.[0]).toEqual({
      model: "gemini-3.6-flash",
      provider: "Gemini",
      correct: "15 of 15",
      time: "5.2 s",
      cost: "$0.0012",
      note: null,
    });
  });

  it("puts complete runs first and credits answers the fallback model gave", () => {
    const rows = modelRows(
      results({
        models: {
          partial: model({ agent_model: "partial", status: "quota_exhausted", invoices: 15, finished: 2, failed: 0, final_action_correct: 2, final_action_rate: 1 }),
          full: model({ agent_model: "full", final_action_correct: 14, final_action_rate: 14 / 15, answered_by_other_model: 6 }),
        },
      }),
    );
    expect(rows?.map((r) => r.model)).toEqual(["full", "partial"]);
    expect(rows?.[0].note).toBe("6 answered by the fallback model.");
    expect(rows?.[1].note).toBe("Stopped early: the free daily quota ran out.");
  });

  it("says what is missing instead of inventing numbers", () => {
    const [row] =
      modelRows(
        results({
          models: {
            x: model({ agent_model: "x", provider: null, status: "pipeline_errors", finished: 0, failed: 15, final_action_correct: 0, final_action_rate: null, median_ms: null, cost_usd_per_case: null }),
          },
        }),
      ) ?? [];
    expect(row).toEqual({
      model: "x",
      provider: "Unknown",
      correct: "Not measured",
      time: "Not measured",
      cost: "No list price",
      note: "Many cases failed on provider errors. 15 of 15 did not finish.",
    });
  });
});
