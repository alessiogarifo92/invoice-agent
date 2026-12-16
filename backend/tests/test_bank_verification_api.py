"""Bank change verification (#90): POST /invoices/{id}/bank-verification, the hold it lifts or
confirms in the case payload, and the decision refusing Approve while the hold is open."""

import json
from collections.abc import Iterator
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, text

from app.agent import AgentDecision
from app.audit import verify_chain
from app.review.bank import hold_state
from tests.api_support import AUTH, api_client
from tests.jobs_support import load_seed_master, rows, scalar
from tests.support import SEED_DIR, ScratchDatabase
from tests.test_proposals_api import (
    CLEAN,
    IBAN_SWAP,
    REVIEWER,
    Case,
    _assert_error,
    _decide,
    _etag,
    _process,
)

NOTE = "Spoke to Giulia Rossi, accounts receivable: confirmed the new account."


@pytest.fixture
def seeded(test_db: ScratchDatabase) -> ScratchDatabase:
    load_seed_master(test_db)
    return test_db


@pytest.fixture
def swap(seeded: ScratchDatabase, app_engine: Engine) -> Case:
    """Changed IBAN: floor clarify, the agent agrees (clarify)."""
    decision = AgentDecision(
        action="clarify", rationale="The IBAN changed.", evidence_refs=(), evidence=()
    )
    return _process(app_engine, IBAN_SWAP, decision)


@pytest.fixture
def clean(seeded: ScratchDatabase, app_engine: Engine) -> Case:
    return _process(app_engine, CLEAN, None)


@pytest.fixture
def client(app_engine: Engine) -> Iterator[TestClient]:
    with api_client(app_engine, headers=AUTH) as c:
        yield c


@pytest.fixture
def anon(app_engine: Engine) -> Iterator[TestClient]:
    with api_client(app_engine) as c:
        yield c


def _call(
    client: TestClient,
    case: Case,
    outcome: str,
    etag: str | None,
    note: str | None = None,
    **extra: Any,
) -> Any:
    headers = {} if etag is None else {"If-Match": etag}
    body: dict[str, Any] = {"outcome": outcome, **extra}
    if note is not None:
        body["note"] = note
    return client.post(f"/invoices/{case.invoice_id}/bank-verification", json=body, headers=headers)


def _check(client: TestClient, case: Case) -> Any:
    return client.get(f"/proposals/{case.proposal_id}").json()["bank_check"]


def _record_phone(engine: Engine, case: Case) -> str:
    """The phone of the vendor whose IBAN the swap invoice replaced, from the seed."""
    master = json.loads((SEED_DIR / "master.json").read_text(encoding="utf-8"))
    name = _check_vendor_name(engine, case)
    phone: str = next(v["phone"] for v in master["vendors"] if v["name"] == name)
    return phone


def _check_vendor_name(engine: Engine, case: Case) -> str:
    fields = scalar(
        engine,
        "SELECT e.fields FROM extractions e JOIN proposals p ON p.run_id = e.run_id "
        "WHERE p.id = :id",
        id=case.proposal_id,
    )
    name: str = fields["vendor_name"]
    return name


def _calls(engine: Engine) -> list[Any]:
    return rows(engine, "SELECT * FROM bank_verifications ORDER BY created_at, id")


def _call_events(engine: Engine) -> list[Any]:
    return rows(
        engine,
        "SELECT actor, entity_id, payload FROM audit_events "
        "WHERE event_type = 'review.bank_call_logged' ORDER BY seq",
    )


# --- the hold in the case payload -----------------------------------------------------------


def test_an_iban_change_puts_an_open_hold_with_the_record_phone(
    anon: TestClient, app_engine: Engine, swap: Case
) -> None:
    check = _check(anon, swap)
    assert check["state"] == "open"
    assert check["calls"] == []
    assert check["phone"] == _record_phone(app_engine, swap)
    assert check["phone_label"] == "Accounts receivable"
    assert check["phone_since"] == "2024-01-01"
    assert check["vendor_name"] == _check_vendor_name(app_engine, swap)
    flagged = [
        f["details"]["iban"]
        for f in anon.get(f"/proposals/{swap.proposal_id}").json()["flags"]
        if f["code"] == "iban_not_current"
    ]
    assert check["ibans"][0] == flagged[0]
    # The account to pay is never one of the vendor's current ones.
    assert check["current_ibans"] and check["ibans"][0] not in check["current_ibans"]


def test_a_clean_invoice_has_no_hold(anon: TestClient, clean: Case) -> None:
    assert _check(anon, clean) is None


# --- the decision refuses approve while the hold is open --------------------------------------


def test_approve_is_refused_while_no_call_confirmed_the_change(
    client: TestClient, app_engine: Engine, swap: Case
) -> None:
    etag = _etag(client, swap.proposal_id)
    response = _decide(client, swap.proposal_id, "approve", etag, note="Looks fine to me.")
    _assert_error(response, 409, "bank_change_unverified")
    assert scalar(app_engine, "SELECT count(*) FROM approvals") == 0
    # Clarify and block stay available.
    assert _decide(client, swap.proposal_id, "clarify", etag).status_code == 200


def test_no_answer_logs_the_record_number_and_keeps_the_hold(
    client: TestClient, app_engine: Engine, swap: Case
) -> None:
    etag = _etag(client, swap.proposal_id)
    response = _call(client, swap, "no_answer", etag)
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["state"], body["final_action"], body["fraud_attempt"]) == (
        "open",
        "clarify",
        False,
    )
    assert body["call"]["phone"] == _record_phone(app_engine, swap)
    assert body["call"]["actor"] == REVIEWER
    # Every call bumps the version: the old ETag is stale, the new one comes back.
    new_etag = response.headers["etag"]
    assert new_etag != etag and new_etag == _etag(client, swap.proposal_id)
    _assert_error(_call(client, swap, "no_answer", etag), 412, "stale_proposal")

    approve = _decide(client, swap.proposal_id, "approve", new_etag, note="n")
    _assert_error(approve, 409, "bank_change_unverified")
    # Calls can be logged again after no answer.
    again = _call(client, swap, "no_answer", new_etag)
    assert again.status_code == 200, again.text
    assert [c.outcome for c in _calls(app_engine)] == ["no_answer", "no_answer"]
    assert [c["outcome"] for c in _check(client, swap)["calls"]] == ["no_answer", "no_answer"]


def test_a_confirmation_needs_a_note_then_lifts_the_hold(
    client: TestClient, app_engine: Engine, swap: Case
) -> None:
    etag = _etag(client, swap.proposal_id)
    _assert_error(_call(client, swap, "confirmed", etag), 422, "note_required")
    _assert_error(_call(client, swap, "confirmed", etag, note="   "), 422, "note_required")
    assert _calls(app_engine) == []

    response = _call(client, swap, "confirmed", etag, note=NOTE)
    assert response.status_code == 200, response.text
    assert response.json()["state"] == "confirmed"
    assert _check(client, swap)["state"] == "confirmed"

    # Approve is less severe than the proposed clarify: still needs its own note.
    etag = response.headers["etag"]
    _assert_error(_decide(client, swap.proposal_id, "approve", etag), 422, "note_required")
    decided = _decide(client, swap.proposal_id, "approve", etag, note="Vendor confirmed by phone.")
    assert decided.status_code == 200, decided.text
    assert decided.json()["invoice_status"] == "approved_for_payment"
    payload = scalar(
        app_engine,
        "SELECT payload FROM audit_events WHERE event_type = 'review.decided'",
    )
    assert payload["bank_check"] == "confirmed"
    # A decided proposal takes no more calls.
    late = _call(client, swap, "denied", decided.headers["etag"])
    _assert_error(late, 409, "already_decided")


def test_a_denial_raises_the_proposal_to_block_and_marks_fraud(
    client: TestClient, app_engine: Engine, swap: Case
) -> None:
    etag = _etag(client, swap.proposal_id)
    response = _call(client, swap, "denied", etag, note="They never changed bank.")
    assert response.status_code == 200, response.text
    body = response.json()
    assert (body["state"], body["final_action"], body["fraud_attempt"]) == (
        "denied",
        "block",
        True,
    )
    proposal = client.get(f"/proposals/{swap.proposal_id}").json()
    assert proposal["final_action"] == "block"
    assert proposal["bank_check"]["state"] == "denied"

    etag = response.headers["etag"]
    approve = _decide(client, swap.proposal_id, "approve", etag, note="n")
    _assert_error(approve, 409, "bank_change_denied")
    # The check is closed: no more calls, a confirmation cannot undo a denial.
    _assert_error(_call(client, swap, "confirmed", etag, note=NOTE), 409, "bank_check_closed")
    assert _decide(client, swap.proposal_id, "block", etag).status_code == 200

    [event] = _call_events(app_engine)
    assert event.actor == REVIEWER and event.entity_id == str(swap.invoice_id)
    assert event.payload["fraud_attempt"] is True
    assert (event.payload["final_action_before"], event.payload["final_action"]) == (
        "clarify",
        "block",
    )
    assert event.payload["phone"] == _record_phone(app_engine, swap)


def test_every_call_is_an_audit_event_in_a_valid_chain(
    client: TestClient, app_engine: Engine, swap: Case
) -> None:
    etag = _etag(client, swap.proposal_id)
    first = _call(client, swap, "no_answer", etag)
    second = _call(client, swap, "confirmed", first.headers["etag"], note=NOTE)
    assert second.status_code == 200, second.text
    events = _call_events(app_engine)
    assert [e.payload["outcome"] for e in events] == ["no_answer", "confirmed"]
    assert [e.payload["hold"] for e in events] == ["open", "confirmed"]
    assert events[1].payload["note"] == NOTE
    with app_engine.connect() as conn:
        assert verify_chain(conn).ok


# --- refusals ----------------------------------------------------------------------------------


def test_the_number_cannot_be_sent_by_the_client(
    client: TestClient, app_engine: Engine, swap: Case
) -> None:
    etag = _etag(client, swap.proposal_id)
    response = _call(client, swap, "confirmed", etag, note=NOTE, phone="+1 555 0100")
    assert response.status_code == 422
    assert _calls(app_engine) == []


def test_an_unknown_outcome_is_422(client: TestClient, app_engine: Engine, swap: Case) -> None:
    etag = _etag(client, swap.proposal_id)
    for outcome in ("maybe", "CONFIRMED", ""):
        assert _call(client, swap, outcome, etag).status_code == 422
    assert _calls(app_engine) == []


def test_a_call_needs_the_token_and_the_etag(
    anon: TestClient, client: TestClient, app_engine: Engine, swap: Case
) -> None:
    etag = _etag(anon, swap.proposal_id)
    _assert_error(_call(anon, swap, "no_answer", etag), 401, "unauthorized")
    _assert_error(_call(client, swap, "no_answer", None), 428, "precondition_required")
    _assert_error(_call(client, swap, "no_answer", "*"), 428, "precondition_required")
    _assert_error(_call(client, swap, "no_answer", '"other"'), 412, "stale_proposal")
    assert _calls(app_engine) == []


def test_an_invoice_without_a_bank_change_takes_no_call(
    client: TestClient, app_engine: Engine, clean: Case
) -> None:
    etag = _etag(client, clean.proposal_id)
    _assert_error(_call(client, clean, "confirmed", etag, note=NOTE), 409, "no_bank_change")
    assert _calls(app_engine) == []


def test_an_unknown_invoice_is_404(client: TestClient, seeded: ScratchDatabase) -> None:
    response = client.post(
        "/invoices/00000000-0000-0000-0000-000000000000/bank-verification",
        json={"outcome": "no_answer"},
        headers={"If-Match": '"x"'},
    )
    _assert_error(response, 404, "not_found")


def test_a_vendor_without_a_record_phone_cannot_be_called(
    client: TestClient, owner_engine: Engine, app_engine: Engine, swap: Case
) -> None:
    with owner_engine.begin() as conn:
        conn.execute(text("UPDATE vendors SET phone = NULL"))
    assert _check(client, swap)["phone"] is None
    etag = _etag(client, swap.proposal_id)
    _assert_error(_call(client, swap, "confirmed", etag, note=NOTE), 409, "no_phone_on_file")
    # The hold stays: approve is still refused.
    approve = _decide(client, swap.proposal_id, "approve", etag, note="n")
    _assert_error(approve, 409, "bank_change_unverified")


def test_the_app_role_cannot_edit_a_logged_call(
    client: TestClient, app_engine: Engine, swap: Case
) -> None:
    etag = _etag(client, swap.proposal_id)
    assert _call(client, swap, "no_answer", etag).status_code == 200
    with pytest.raises(Exception, match="permission denied"), app_engine.begin() as conn:
        conn.execute(text("UPDATE bank_verifications SET outcome = 'confirmed'"))


# --- the state rule ----------------------------------------------------------------------------


@pytest.mark.parametrize(
    ("outcomes", "state"),
    [
        ([], "open"),
        (["no_answer"], "open"),
        (["no_answer", "confirmed"], "confirmed"),
        (["confirmed", "denied"], "denied"),
        (["denied", "confirmed"], "denied"),
    ],
)
def test_hold_state(outcomes: list[str], state: str) -> None:
    assert hold_state(outcomes) == state
