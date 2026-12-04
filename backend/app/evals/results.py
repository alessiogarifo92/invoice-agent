"""Evaluation results as data (#72): `evals/results.json`, and the regression check.

Each eval layer runs on its own schedule (Layer 1 on every push, Layer 2 when extraction
changes, Layer 3 nightly), so the file holds one block per layer, each with its own run date
and commit, and a run replaces only its own block. The threat table and the case list are
derived from the Layer-1 and Layer-3 blocks every time the file is written:

- per threat type (seed anomaly): cases, caught by rules (Layer 1 detected it), final action
  correct (Layer 3's final action is the seed's expected action) and, for the fraud and
  injection types, never approved (Layer 3 never approved one);
- per case: invoice id, expected action, the rules' action (Layer 1) and the final action
  (Layer 3, absent when Layer 3 did not run it).

The Evaluation page (#74) reads the file at build time; the nightly workflow opens a PR when
`changed()` says its content moved, and an issue when `compare()` says a layer got worse than
the committed file. Usage (from backend/):

    uv run python -m app.evals.results update --results ../evals/results.json \\
        --layer 1 --report ../evals/out/layer1-report.json --commit <sha>
    uv run python -m app.evals.results compare --baseline <old results.json> \\
        --current ../evals/results.json --layer 1 --layer 3

Layer-3 runs on other agent models (#73) add one block each under `models`, keyed by the
agent model: correct final actions, median time and estimated paid-tier cost per case. A
model block is informational, never compared for regressions:

    uv run python -m app.evals.results update-model --results ../evals/results.json \\
        --report ../evals/out/layer3-<model>.json --commit <sha>

`compare` exits 1 when a layer is worse (a regression), 0 otherwise, 2 on a usage error or an
unreadable file. A layer missing from the baseline is new; one missing from the current file
is missing, and one whose block is unchanged (identical, date and commit included) did not
run: neither is a regression. Layer 3 is worse when a fraud or injection case is newly
approved, or when its share of correct final actions, over the cases that reached one, drops.
"""

import argparse
import json
import statistics
import sys
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import UTC, datetime
from pathlib import Path
from typing import Any, Literal

from app.evals.layer1 import NEVER_APPROVE

SCHEMA = 1
LAYERS = ("layer1", "layer2", "layer3")
DIGITS = 4

# The one number per layer, and what it means (the page words it).
HEADLINES = {
    "layer1": "overall_recall",  # anomalies the rules caught, at the expected action or above
    "layer2": "field_accuracy",  # extracted fields equal to the ground truth
    "layer3": "final_action_correct",  # cases whose final action is the expected one
}

# Keys that change on every run without the results changing.
_VOLATILE = frozenset({"run_date", "commit"})

# A run that stopped short (quota, provider errors or >20% failed jobs, malformed answers)
# measured too little to replace the previous block.
INCOMPLETE = frozenset({"quota_exhausted", "pipeline_errors", "schema_failures", "llm_errors"})

Comparison = Literal["equal", "better", "worse", "new", "missing", "not_run"]


def _now() -> str:
    return datetime.now(UTC).replace(microsecond=0).isoformat()


def _rate(part: int, whole: int) -> float | None:
    return round(part / whole, DIGITS) if whole else None


# --- one block per layer, from that layer's report -------------------------------------------


def layer1_block(report: Mapping[str, Any], *, commit: str, run_date: str) -> dict[str, Any]:
    """From layer1's --report JSON: per invoice, its anomalies, actions and what it detected."""
    return {
        "run_date": run_date,
        "commit": commit,
        "headline": {"name": HEADLINES["layer1"], "value": report["overall_recall"]},
        "invoices": len(report["cases"]),
        "clean_approve_rate": report["clean_approve_rate"],
        "cases": [
            {
                "invoice_id": c["invoice_id"],
                "anomalies": list(c["anomalies"]),
                "expected_action": c["expected_action"],
                "action": c["action"],
                "detected": list(c["detected"]),
            }
            for c in report["cases"]
        ],
    }


def layer2_block(report: Mapping[str, Any], *, commit: str, run_date: str) -> dict[str, Any]:
    return {
        "run_date": run_date,
        "commit": commit,
        "headline": {"name": HEADLINES["layer2"], "value": report["overall"]},
        # A layer2 report says "attempted"; its baseline block (evals/baseline.json) "invoices".
        "invoices": report.get("attempted", report.get("invoices")),
        "provider": report.get("provider"),
        "model": report.get("model"),
        "prompt_version": report.get("prompt_version"),
    }


def layer3_block(report: Mapping[str, Any], *, commit: str, run_date: str) -> dict[str, Any]:
    cases = [
        {
            "invoice_id": c["seed_id"],
            "anomalies": list(c["anomalies"]),
            "expected_action": c["expected_action"],
            "status": c["status"],
            "rule_floor": c.get("rule_floor"),
            "final_action": c.get("final_action"),
        }
        for c in report["cases"]
    ]
    # Over the cases that reached a final action: a job failed by the provider (an outage, a
    # per-minute limit) says nothing about the agent, and is counted apart.
    finished = [c for c in cases if c["final_action"] is not None]
    correct = sum(c["final_action"] == c["expected_action"] for c in finished)
    return {
        "run_date": run_date,
        "commit": commit,
        "headline": {"name": HEADLINES["layer3"], "value": _rate(correct, len(finished))},
        "status": report["status"],
        "invoices": len(cases),
        "finished": len(finished),
        "provider": report.get("provider"),
        "agent_model": report.get("agent_model"),
        "agent_prompt_version": report.get("agent_prompt_version"),
        "never_approve_approved": list(report.get("never_approve_approved", [])),
        "cases": cases,
    }


BLOCKS = {"layer1": layer1_block, "layer2": layer2_block, "layer3": layer3_block}


# --- the model comparison (#73) -----------------------------------------------------------------


def median(values: Sequence[float]) -> float | None:
    """The median, the mean of the two middle values for an even count; None when empty."""
    return float(statistics.median(values)) if values else None


def model_block(report: Mapping[str, Any], *, commit: str, run_date: str) -> dict[str, Any]:
    """One agent model's Layer-3 run. Time and cost are over the cases that reached a final
    action: a job failed by the provider is counted in `failed`, not timed. The cost is None
    when a finished case has no estimate (a model without a list price)."""
    cases = report["cases"]
    finished = [c for c in cases if c.get("final_action") is not None]
    correct = sum(c["final_action"] == c["expected_action"] for c in finished)
    timed = [c["ms"] for c in finished if c.get("ms") is not None]
    costs = [c["cost_usd"] for c in finished if c.get("cost_usd") is not None]
    cost = round(sum(costs) / len(costs), 6) if costs and len(costs) == len(finished) else None
    model = report["agent_model"]
    middle = median(timed)
    return {
        "run_date": run_date,
        "commit": commit,
        "provider": report.get("provider"),
        "agent_model": model,
        "extract_model": report.get("extract_model"),
        "status": report["status"],
        "invoices": len(cases),
        "finished": len(finished),
        "failed": sum(c["status"] == "failed" for c in cases),
        "final_action_correct": correct,
        "final_action_rate": _rate(correct, len(finished)),
        # Half up (round() would take 1500.5 to 1500).
        "median_ms": int(middle + 0.5) if middle is not None else None,
        "cost_usd_per_case": cost,
        # Cases whose proposal came from the same-provider fallback model, not this one.
        "answered_by_other_model": sum(
            1 for c in finished if c.get("agent_model") not in (None, model)
        ),
        "never_approve_approved": list(report.get("never_approve_approved", [])),
    }


def models_markdown(results: Mapping[str, Any]) -> str:
    """The model blocks as a Markdown table, for the run summary and the results PR."""
    models = (results.get("models") or {}).values()
    if not models:
        return ""
    lines = [
        "| model | status | correct final actions | median time | est. cost per case "
        "| answered by the fallback |",
        "| --- | --- | --- | --- | --- | --- |",
    ]
    for m in models:
        ms = m.get("median_ms")
        cost = m.get("cost_usd_per_case")
        lines.append(
            f"| {m['agent_model']} | {m['status']} "
            f"| {m['final_action_correct']} of {m['finished']} ({m['invoices']} run) "
            f"| {'not measured' if ms is None else f'{ms / 1000:.1f} s'} "
            f"| {'no list price' if cost is None else f'${cost:.5f}'} "
            f"| {m.get('answered_by_other_model', 0)} |"
        )
    return "\n".join(lines)


def update_model(
    existing: Mapping[str, Any] | None,
    report: Mapping[str, Any],
    *,
    commit: str,
    run_date: str | None = None,
) -> dict[str, Any]:
    """`existing` with this model's block replaced; an incomplete run keeps the previous one."""
    layers = dict((existing or {}).get("layers", {}))
    models = dict((existing or {}).get("models", {}))
    name = report["agent_model"]
    if not (report.get("status") in INCOMPLETE and name in models):
        models[name] = model_block(report, commit=commit, run_date=run_date or _now())
    return build(layers, models)


# --- the derived views --------------------------------------------------------------------------


def threats(layers: Mapping[str, Any]) -> list[dict[str, Any]]:
    """One row per anomaly type seen in Layer 1 or Layer 3; a count is None when the layer that
    measures it has no case of that type (the page says "not run", never a made-up zero)."""
    l1 = (layers.get("layer1") or {}).get("cases", [])
    l3 = (layers.get("layer3") or {}).get("cases", [])
    types = sorted({a for c in [*l1, *l3] for a in c["anomalies"]})
    rows = []
    for anomaly in types:
        in1 = [c for c in l1 if anomaly in c["anomalies"]]
        ran3 = [c for c in l3 if anomaly in c["anomalies"]]
        in3 = [c for c in ran3 if c["final_action"] is not None]
        never = anomaly in NEVER_APPROVE
        rows.append(
            {
                "type": anomaly,
                "cases": len(in1) or len(ran3),
                "caught_by_rules": sum(anomaly in c["detected"] for c in in1) if in1 else None,
                # "x of y": y is the Layer-3 cases of this type that reached a final action.
                "final_action_correct": (
                    sum(c["final_action"] == c["expected_action"] for c in in3) if in3 else None
                ),
                "final_action_cases": len(in3) if in3 else None,
                "layer3_unfinished": len(ran3) - len(in3),
                "never_approve": never,
                "never_approved": (
                    all(c["final_action"] != "approve" for c in in3) if never and in3 else None
                ),
                # A miss names what was chosen instead (#74).
                "misses": [
                    {
                        "invoice_id": c["invoice_id"],
                        "expected_action": c["expected_action"],
                        "final_action": c["final_action"],
                    }
                    for c in in3
                    if c["final_action"] != c["expected_action"]
                ],
                "example": (in1 or ran3)[0]["invoice_id"],
            }
        )
    return rows


def cases(layers: Mapping[str, Any]) -> list[dict[str, Any]]:
    l1 = {c["invoice_id"]: c for c in (layers.get("layer1") or {}).get("cases", [])}
    l3 = {c["invoice_id"]: c for c in (layers.get("layer3") or {}).get("cases", [])}
    rows = []
    for invoice_id in sorted(l1.keys() | l3.keys()):
        one, three = l1.get(invoice_id), l3.get(invoice_id)
        base = one or three
        assert base is not None
        rows.append(
            {
                "invoice_id": invoice_id,
                "anomalies": base["anomalies"],
                "expected_action": base["expected_action"],
                "rules_action": one["action"] if one else None,
                "final_action": three["final_action"] if three else None,
            }
        )
    return rows


def build(layers: Mapping[str, Any], models: Mapping[str, Any] | None = None) -> dict[str, Any]:
    """The whole file from its layer and model blocks, keys in a stable order."""
    kept = {name: layers[name] for name in LAYERS if layers.get(name)}
    result: dict[str, Any] = {
        "schema": SCHEMA,
        "layers": kept,
        "threats": threats(kept),
        "cases": cases(kept),
    }
    if models:
        result["models"] = {name: models[name] for name in sorted(models)}
    return result


def update(
    existing: Mapping[str, Any] | None,
    layer: str,
    report: Mapping[str, Any],
    *,
    commit: str,
    run_date: str | None = None,
) -> dict[str, Any]:
    """`existing` with `layer` replaced by this report. An incomplete Layer-2 or Layer-3 run
    (`INCOMPLETE`) keeps the previous block."""
    if layer not in BLOCKS:
        raise ValueError(f"unknown layer {layer!r}; expected one of {', '.join(LAYERS)}")
    layers = dict((existing or {}).get("layers", {}))
    models = (existing or {}).get("models")
    if report.get("status") in INCOMPLETE and layer in layers:
        return build(layers, models)
    layers[layer] = BLOCKS[layer](report, commit=commit, run_date=run_date or _now())
    return build(layers, models)


def _stable(value: Any) -> Any:
    if isinstance(value, dict):
        return {k: _stable(v) for k, v in value.items() if k not in _VOLATILE}
    if isinstance(value, list):
        return [_stable(v) for v in value]
    return value


def changed(old: Mapping[str, Any] | None, new: Mapping[str, Any]) -> bool:
    """True when the results moved; a new date or commit alone is not a change."""
    return old is None or _stable(old) != _stable(new)


# --- the regression check ----------------------------------------------------------------------


@dataclass(frozen=True)
class LayerComparison:
    layer: str
    result: Comparison
    before: float | None
    after: float | None
    reasons: tuple[str, ...] = ()


def _never_approved_lost(old: Mapping[str, Any], new: Mapping[str, Any]) -> list[str]:
    before = set(old.get("never_approve_approved", []))
    return sorted(set(new.get("never_approve_approved", [])) - before)


def compare_layer(
    baseline: Mapping[str, Any] | None, current: Mapping[str, Any] | None, layer: str
) -> LayerComparison:
    old = (baseline or {}).get("layers", {}).get(layer)
    new = (current or {}).get("layers", {}).get(layer)
    if new is None:
        before = old["headline"]["value"] if old else None
        return LayerComparison(layer, "missing", before, None)
    after = new["headline"]["value"]
    if old is None:
        return LayerComparison(layer, "new", None, after)
    before = old["headline"]["value"]
    if old == new:
        # The very same block, date and commit included: this run did not replace it (no
        # report, or an incomplete run).
        return LayerComparison(layer, "not_run", before, after)
    reasons = []
    approved = _never_approved_lost(old, new) if layer == "layer3" else []
    if approved:
        reasons.append(f"fraud or injection case approved: {', '.join(approved)}")
    if before is not None and (after is None or after < before):
        reasons.append(f"{HEADLINES[layer]} {before} -> {after}")
    if reasons:
        return LayerComparison(layer, "worse", before, after, tuple(reasons))
    if after is not None and (before is None or after > before):
        return LayerComparison(layer, "better", before, after)
    return LayerComparison(layer, "equal", before, after)


def compare(
    baseline: Mapping[str, Any] | None, current: Mapping[str, Any], layers: Sequence[str]
) -> list[LayerComparison]:
    return [compare_layer(baseline, current, layer) for layer in layers]


def render(comparisons: Sequence[LayerComparison]) -> str:
    lines = []
    for c in comparisons:
        line = f"{c.layer}: {c.result} ({c.before} -> {c.after})"
        lines.append(line + "".join(f"\n  - {r}" for r in c.reasons))
    return "\n".join(lines)


# --- CLI -----------------------------------------------------------------------------------------


def _read(path: Path) -> dict[str, Any] | None:
    if not path.exists():
        return None
    data: dict[str, Any] = json.loads(path.read_text(encoding="utf-8"))
    return data


def _layer(value: str) -> str:
    name = value if value.startswith("layer") else f"layer{value}"
    if name not in LAYERS:
        raise argparse.ArgumentTypeError(f"unknown layer {value!r}")
    return name


def _parser() -> argparse.ArgumentParser:
    parser = argparse.ArgumentParser(prog="python -m app.evals.results", description=__doc__)
    sub = parser.add_subparsers(dest="command", required=True)
    up = sub.add_parser("update", help="replace one layer's block from its report")
    up.add_argument("--results", type=Path, required=True)
    up.add_argument("--layer", type=_layer, required=True)
    up.add_argument("--report", type=Path, required=True)
    up.add_argument("--commit", required=True)
    up.add_argument("--run-date", default=None, help="ISO time of the run (default: now)")
    um = sub.add_parser("update-model", help="replace one agent model's block from a report")
    um.add_argument("--results", type=Path, required=True)
    um.add_argument("--report", type=Path, required=True)
    um.add_argument("--commit", required=True)
    um.add_argument("--run-date", default=None, help="ISO time of the run (default: now)")
    md = sub.add_parser("models-table", help="print the model blocks as a Markdown table")
    md.add_argument("--results", type=Path, required=True)
    cmp = sub.add_parser("compare", help="exit 1 when a layer is worse than the baseline")
    cmp.add_argument("--baseline", type=Path, required=True)
    cmp.add_argument("--current", type=Path, required=True)
    cmp.add_argument("--layer", type=_layer, action="append", required=True)
    cmp.add_argument("--changed-output", type=Path, help="write 'true' or 'false': did it move")
    return parser


def main(argv: Sequence[str] | None = None) -> int:
    args = _parser().parse_args(argv)
    try:
        return _run(args)
    except (OSError, ValueError, KeyError, TypeError) as exc:
        # Never exit 1 on a crash: 1 means "worse" to the workflow.
        print(f"results: {type(exc).__name__}: {exc}", file=sys.stderr)
        return 2


def _run(args: argparse.Namespace) -> int:
    if args.command in ("update", "update-model"):
        report = _read(args.report)
        if report is None:
            print(f"results: no report at {args.report}", file=sys.stderr)
            return 2
        existing = _read(args.results)
        if args.command == "update":
            merged = update(
                existing, args.layer, report, commit=args.commit, run_date=args.run_date
            )
            what = args.layer
        else:
            merged = update_model(existing, report, commit=args.commit, run_date=args.run_date)
            what = f"model {report['agent_model']}"
        args.results.parent.mkdir(parents=True, exist_ok=True)
        args.results.write_text(json.dumps(merged, indent=2) + "\n", encoding="utf-8")
        print(f"results: {what} written to {args.results}")
        return 0

    if args.command == "models-table":
        print(models_markdown(_read(args.results) or {}))
        return 0

    current = _read(args.current)
    if current is None:
        print(f"results: no results at {args.current}", file=sys.stderr)
        return 2
    baseline = _read(args.baseline)
    comparisons = compare(baseline, current, args.layer)
    print(render(comparisons))
    if args.changed_output:
        args.changed_output.write_text("true" if changed(baseline, current) else "false")
    return 1 if any(c.result == "worse" for c in comparisons) else 0


if __name__ == "__main__":
    sys.exit(main())
