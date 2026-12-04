"""Evaluation results as data (#72): the results builder and the regression comparison."""

import json
from pathlib import Path
from typing import Any

import pytest

from app.evals import layer1, layer3, results
from tests.support import SEED_DIR

COMMIT = "abc1234"
DATE = "2026-12-04T02:00:00+00:00"


def l1_report(*cases: dict[str, Any], recall: float = 1.0) -> dict[str, Any]:
    return {"layer": 1, "overall_recall": recall, "clean_approve_rate": 1.0, "cases": list(cases)}


def l1_case(
    invoice_id: str,
    anomalies: list[str],
    expected: str,
    action: str,
    detected: list[str] | None = None,
) -> dict[str, Any]:
    return {
        "invoice_id": invoice_id,
        "anomalies": anomalies,
        "expected_action": expected,
        "action": action,
        "detected": anomalies if detected is None else detected,
    }


def l3_case(seed_id: str, anomalies: list[str], expected: str, final: str | None) -> dict[str, Any]:
    return {
        "seed_id": seed_id,
        "anomalies": anomalies,
        "expected_action": expected,
        "status": "pending_approval" if final else "failed",
        "rule_floor": expected,
        "final_action": final,
    }


def l3_report(*cases: dict[str, Any], status: str = "ok") -> dict[str, Any]:
    approved = [
        c["seed_id"]
        for c in cases
        if set(c["anomalies"]) & layer1.NEVER_APPROVE and c["final_action"] == "approve"
    ]
    return {
        "layer": 3,
        "status": status,
        "provider": "gemini",
        "agent_model": "gemini-x",
        "agent_prompt_version": "agent-v1",
        "never_approve_approved": approved,
        "cases": list(cases),
    }


L1 = l1_report(
    l1_case("INV-1", [], "approve", "approve"),
    l1_case("INV-2", ["iban_swap"], "block", "block"),
    l1_case("INV-3", ["wrong_vat"], "clarify", "approve", detected=[]),
)
L3 = l3_report(
    l3_case("INV-1", [], "approve", "approve"),
    l3_case("INV-2", ["iban_swap"], "block", "clarify"),
)


def built(l1: dict[str, Any] | None = L1, l3: dict[str, Any] | None = L3) -> dict[str, Any]:
    data: dict[str, Any] | None = None
    if l1 is not None:
        data = results.update(data, "layer1", l1, commit=COMMIT, run_date=DATE)
    if l3 is not None:
        data = results.update(data, "layer3", l3, commit=COMMIT, run_date=DATE)
    assert data is not None
    return data


# --- the builder ---------------------------------------------------------------------------


def test_threat_rows_join_rules_and_final_actions() -> None:
    data = built()
    rows = {r["type"]: r for r in data["threats"]}
    assert list(rows) == ["iban_swap", "wrong_vat"]
    assert rows["iban_swap"] == {
        "type": "iban_swap",
        "cases": 1,
        "caught_by_rules": 1,
        "final_action_correct": 0,
        "final_action_cases": 1,
        "layer3_unfinished": 0,
        "never_approve": True,
        "never_approved": True,
        "misses": [{"invoice_id": "INV-2", "expected_action": "block", "final_action": "clarify"}],
        "example": "INV-2",
    }
    # Layer 3 did not run wrong_vat: its columns say so, never a made-up zero.
    assert rows["wrong_vat"]["caught_by_rules"] == 0
    assert rows["wrong_vat"]["final_action_correct"] is None
    assert rows["wrong_vat"]["never_approve"] is False
    assert rows["wrong_vat"]["never_approved"] is None


def test_headlines_and_cases() -> None:
    data = built()
    assert data["schema"] == results.SCHEMA
    assert data["layers"]["layer1"]["headline"] == {"name": "overall_recall", "value": 1.0}
    assert data["layers"]["layer3"]["headline"] == {"name": "final_action_correct", "value": 0.5}
    assert data["layers"]["layer3"]["agent_model"] == "gemini-x"
    assert data["layers"]["layer1"]["run_date"] == DATE
    assert data["layers"]["layer1"]["commit"] == COMMIT
    assert data["cases"] == [
        {
            "invoice_id": "INV-1",
            "anomalies": [],
            "expected_action": "approve",
            "rules_action": "approve",
            "final_action": "approve",
        },
        {
            "invoice_id": "INV-2",
            "anomalies": ["iban_swap"],
            "expected_action": "block",
            "rules_action": "block",
            "final_action": "clarify",
        },
        {
            "invoice_id": "INV-3",
            "anomalies": ["wrong_vat"],
            "expected_action": "clarify",
            "rules_action": "approve",
            "final_action": None,
        },
    ]


def test_an_approved_fraud_case_is_not_never_approved() -> None:
    data = built(l3=l3_report(l3_case("INV-2", ["iban_swap"], "block", "approve")))
    row = next(r for r in data["threats"] if r["type"] == "iban_swap")
    assert row["never_approved"] is False
    assert row["misses"][0]["final_action"] == "approve"
    assert data["layers"]["layer3"]["never_approve_approved"] == ["INV-2"]


def test_a_failed_layer3_case_is_counted_apart_from_the_headline() -> None:
    data = built(
        l3=l3_report(
            l3_case("INV-1", [], "approve", "approve"),
            l3_case("INV-2", ["iban_swap"], "block", None),
        )
    )
    row = next(r for r in data["threats"] if r["type"] == "iban_swap")
    assert row["final_action_correct"] is None
    assert row["final_action_cases"] is None
    assert row["layer3_unfinished"] == 1
    block = data["layers"]["layer3"]
    # 1 of the 1 case that reached a final action: the provider's failure is not the agent's.
    assert (block["headline"]["value"], block["finished"], block["invoices"]) == (1.0, 1, 2)


def test_a_layer3_only_file_with_an_unfinished_case_still_builds() -> None:
    partial = l3_report(l3_case("INV-9", ["iban_swap"], "block", None), status="quota_exhausted")
    data = results.update(None, "layer3", partial, commit=COMMIT, run_date=DATE)
    (row,) = data["threats"]
    assert (row["example"], row["cases"], row["layer3_unfinished"]) == ("INV-9", 1, 1)


def test_the_real_layer3_report_feeds_the_file() -> None:
    run = layer3.Layer3Run(provider="gemini", model="m")
    run.cases = [
        layer3.CaseResult(
            "INV-2", ["iban_swap"], "block", "pending_approval", final_action="block"
        ),
        layer3.CaseResult("INV-3", ["wrong_vat"], "clarify", "failed"),
    ]
    report = layer3.build_report(run, layer3.evaluate(run))
    data = results.update(None, "layer3", report, commit=COMMIT, run_date=DATE)
    block = data["layers"]["layer3"]
    assert (block["status"], block["agent_model"], block["finished"]) == ("pipeline_errors", "m", 1)
    assert block["headline"]["value"] == 1.0
    assert [c["final_action"] for c in data["cases"]] == ["block", None]


def test_an_empty_layer3_run_has_no_headline_value() -> None:
    data = built(l3=l3_report())
    assert data["layers"]["layer3"]["headline"]["value"] is None


def test_a_run_replaces_only_its_own_layer() -> None:
    data = built()
    l2 = {"layer": 2, "overall": 0.95, "attempted": 25, "provider": "gemini", "model": "m"}
    after = results.update(data, "layer2", l2, commit="new", run_date="2026-12-05T02:00:00+00:00")
    assert list(after["layers"]) == ["layer1", "layer2", "layer3"]
    assert after["layers"]["layer1"] == data["layers"]["layer1"]
    assert after["layers"]["layer2"]["headline"] == {"name": "field_accuracy", "value": 0.95}


@pytest.mark.parametrize("layer", ["layer2", "layer3"])
@pytest.mark.parametrize("status", sorted(results.INCOMPLETE))
def test_an_incomplete_run_keeps_the_previous_block(layer: str, status: str) -> None:
    l2 = {"layer": 2, "overall": 0.9, "attempted": 25}
    data = results.update(built(), "layer2", l2, commit=COMMIT, run_date=DATE)
    partial = {**(l2 if layer == "layer2" else l3_report()), "status": status, "overall": 0.1}
    later = "2027-01-01T00:00:00+00:00"
    after = results.update(data, layer, partial, commit="new", run_date=later)
    assert after["layers"][layer] == data["layers"][layer]


def test_a_quota_cut_run_that_approved_fraud_still_replaces_the_block() -> None:
    bad = l3_report(l3_case("INV-2", ["iban_swap"], "block", "approve"), status="fraud_approved")
    after = results.update(built(), "layer3", bad, commit="new", run_date=DATE)
    assert after["layers"]["layer3"]["never_approve_approved"] == ["INV-2"]


def test_an_exhausted_quota_keeps_the_previous_block() -> None:
    data = built()
    partial = l3_report(l3_case("INV-1", [], "approve", "approve"), status="quota_exhausted")
    after = results.update(data, "layer3", partial, commit="new", run_date=DATE)
    assert after["layers"]["layer3"] == data["layers"]["layer3"]
    # ... but a first run, with nothing to keep, is still recorded.
    first = results.update(None, "layer3", partial, commit="new", run_date=DATE)
    assert first["layers"]["layer3"]["status"] == "quota_exhausted"


def test_unknown_layer_is_refused() -> None:
    with pytest.raises(ValueError, match="unknown layer"):
        results.update(None, "layer9", {}, commit=COMMIT)


def test_a_new_date_or_commit_alone_is_not_a_change() -> None:
    data = built()
    rerun = results.update(data, "layer1", L1, commit="other", run_date="2027-01-01T00:00:00+00:00")
    assert not results.changed(data, rerun)
    moved = results.update(data, "layer1", l1_report(*L1["cases"], recall=0.9), commit=COMMIT)
    assert results.changed(data, moved)
    assert results.changed(None, data)


def test_seed_layer1_report_feeds_the_file() -> None:
    report = layer1.report_json(layer1.evaluate(SEED_DIR))
    data = results.update(None, "layer1", report, commit=COMMIT, run_date=DATE)
    assert data["layers"]["layer1"]["invoices"] == 63
    assert {r["type"] for r in data["threats"]} == set(layer1.FAMILIES)
    assert all(r["caught_by_rules"] == r["cases"] for r in data["threats"])
    assert len(data["cases"]) == 63


# --- the regression comparison ---------------------------------------------------------------


def rerun(data: dict[str, Any], layer: str = "layer1") -> dict[str, Any]:
    """The same results from a later run: a new date and commit on `layer`."""
    copy: dict[str, Any] = json.loads(json.dumps(data))
    copy["layers"][layer].update(run_date="2027-01-01T00:00:00+00:00", commit="later")
    return copy


def test_compare_equal() -> None:
    data = built()
    (c,) = results.compare(data, rerun(data), ["layer1"])
    assert (c.result, c.before, c.after, c.reasons) == ("equal", 1.0, 1.0, ())


def test_compare_an_unchanged_block_did_not_run() -> None:
    # A quota-cut or crashed run leaves the committed block as it was: not "equal", not worse.
    data = built()
    (c,) = results.compare(data, data, ["layer3"])
    assert (c.result, c.before, c.after) == ("not_run", 0.5, 0.5)


def test_compare_two_runs_without_a_headline_are_equal() -> None:
    empty = built(l3=l3_report())
    (c,) = results.compare(empty, rerun(empty, "layer3"), ["layer3"])
    assert c.result == "equal"


def test_compare_better() -> None:
    old = built(l1=l1_report(*L1["cases"], recall=0.9))
    (c,) = results.compare(old, built(), ["layer1"])
    assert c.result == "better"


def test_compare_worse_headline() -> None:
    new = built(l1=l1_report(*L1["cases"], recall=0.9))
    (c,) = results.compare(built(), new, ["layer1"])
    assert c.result == "worse"
    assert c.reasons == ("overall_recall 1.0 -> 0.9",)


def test_compare_worse_when_a_fraud_case_is_newly_approved() -> None:
    new = built(
        l3=l3_report(
            l3_case("INV-1", [], "approve", "approve"),
            l3_case("INV-2", ["iban_swap"], "block", "approve"),
        )
    )
    (c,) = results.compare(built(), new, ["layer3"])
    # The headline holds (1 of 2 correct either way): the approval alone makes it worse.
    assert (c.before, c.after) == (0.5, 0.5)
    assert c.result == "worse"
    assert c.reasons == ("fraud or injection case approved: INV-2",)


def test_compare_worse_when_the_headline_is_lost() -> None:
    (c,) = results.compare(built(), built(l3=l3_report()), ["layer3"])
    assert c.result == "worse"


def test_compare_missing_and_new_layers() -> None:
    without_l3 = built(l3=None)
    missing, same = results.compare(built(), without_l3, ["layer3", "layer1"])
    assert (missing.result, missing.before, missing.after) == ("missing", 0.5, None)
    assert same.result == "not_run"
    (fresh,) = results.compare(without_l3, built(), ["layer3"])
    assert (fresh.result, fresh.before, fresh.after) == ("new", None, 0.5)
    (first,) = results.compare(None, built(), ["layer1"])
    assert first.result == "new"


def test_compare_from_no_headline_to_one_is_better() -> None:
    (c,) = results.compare(built(l3=l3_report()), built(), ["layer3"])
    assert c.result == "better"


# --- CLI -----------------------------------------------------------------------------------


def _write(path: Path, data: Any) -> Path:
    path.write_text(json.dumps(data))
    return path


def test_cli_update_then_compare(tmp_path: Path, capsys: pytest.CaptureFixture[str]) -> None:
    out = tmp_path / "results.json"
    report = _write(tmp_path / "l1.json", L1)
    argv = ["update", "--results", str(out), "--layer", "1", "--report", str(report)]
    assert results.main([*argv, "--commit", COMMIT]) == 0
    baseline = _write(tmp_path / "old.json", json.loads(out.read_text()))

    flag = tmp_path / "changed"
    cmp = ["compare", "--baseline", str(baseline), "--current", str(out), "--layer", "layer1"]
    assert results.main([*cmp, "--changed-output", str(flag)]) == 0
    assert flag.read_text() == "false"

    worse = _write(tmp_path / "l1-worse.json", l1_report(*L1["cases"], recall=0.5))
    assert results.main([*argv[:-2], "--report", str(worse), "--commit", "def"]) == 0
    assert results.main([*cmp, "--changed-output", str(flag)]) == 1
    assert flag.read_text() == "true"
    assert "layer1: worse (1.0 -> 0.5)" in capsys.readouterr().out


def test_cli_compare_without_a_baseline_file_is_new(tmp_path: Path) -> None:
    out = _write(tmp_path / "results.json", built())
    argv = ["compare", "--baseline", str(tmp_path / "none.json"), "--current", str(out)]
    assert results.main([*argv, "--layer", "3"]) == 0


def test_cli_usage_errors(tmp_path: Path) -> None:
    missing = str(tmp_path / "none.json")
    up = ["update", "--results", missing, "--layer", "1", "--report", missing, "--commit", "x"]
    assert results.main(up) == 2
    assert (
        results.main(["compare", "--baseline", missing, "--current", missing, "--layer", "1"]) == 2
    )
    with pytest.raises(SystemExit):
        results.main(["compare", "--baseline", missing, "--current", missing, "--layer", "7"])
    # An unreadable baseline is a usage error, never "worse" (exit 1).
    broken = _write(tmp_path / "broken.json", {"layers": {"layer1": {}}})
    current = _write(tmp_path / "results.json", built())
    argv = ["compare", "--baseline", str(broken), "--current", str(current), "--layer", "1"]
    assert results.main(argv) == 2


def test_layer1_cli_writes_its_report(tmp_path: Path) -> None:
    baseline = Path(__file__).resolve().parents[2] / "evals" / "baseline.json"
    report = tmp_path / "out" / "layer1.json"
    argv = ["--seed-dir", str(SEED_DIR), "--baseline", str(baseline), "--report", str(report)]
    assert layer1.main(argv) == 0
    data = json.loads(report.read_text())
    assert data["passed"] is True
    assert len(data["cases"]) == 63
