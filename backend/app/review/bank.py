"""Bank change verification (#90): a callback to the vendor's record phone before Approve.

When the proposal carries an IBAN flag (`iban_not_current`, `iban_in_text_not_current`),
the invoice asks for payment to an account that is not the vendor's current one: the
classic business-email-compromise move. The case is then *held*: Approve is refused
until the reviewer logs a call to the number in the vendor record (never one printed on the
invoice) with the outcome "confirmed". "Denied" raises the proposal to Block and marks the
case as attempted fraud; "no answer" keeps the hold, and calls can be logged again.

The hold belongs to one proposal: a newer proposal for the invoice starts with no calls.
The same reviewer logs the call and decides (one demo token): four-eyes is a known limit.
"""

from collections.abc import Collection, Sequence
from dataclasses import dataclass
from datetime import date, datetime
from typing import Any, Literal
from uuid import UUID

from sqlalchemy import Connection, text

from app.audit import append_event
from app.matching.sql import find_vendor
from app.review.common import ProposalNotFound, StaleProposal, clean_note, proposal_etag
from app.review.machine import (
    REVIEW_STATUS,
    AlreadyDecided,
    InvalidTransition,
    NoteRequired,
    ProposalSuperseded,
    ReviewError,
)
from app.rules.facts import parse_facts

HOLD_CODES = ("iban_not_current", "iban_in_text_not_current")
_HOLD_SQL = "('iban_not_current', 'iban_in_text_not_current')"
EVENT_TYPE = "review.bank_call_logged"

Outcome = Literal["confirmed", "denied", "no_answer"]
OUTCOMES: tuple[Outcome, ...] = ("confirmed", "denied", "no_answer")
# open: no decisive call yet (Approve refused). confirmed: Approve allowed. denied: fraud.
HoldState = Literal["open", "confirmed", "denied"]


class NoBankChange(ReviewError):
    code = "no_bank_change"


class NoPhoneOnFile(ReviewError):
    code = "no_phone_on_file"


class BankCheckClosed(ReviewError):
    code = "bank_check_closed"


class UnknownOutcome(ReviewError):
    code = "unknown_outcome"


@dataclass(frozen=True)
class BankCall:
    id: UUID
    outcome: Outcome
    iban: str
    phone: str
    note: str | None
    actor: str
    created_at: datetime


@dataclass(frozen=True)
class BankCheck:
    state: HoldState
    # The accounts the invoice asks for that are not the vendor's current one, flag order.
    ibans: list[str]
    vendor_id: str | None
    vendor_name: str | None
    # The vendor record's callback number: the only number a call may be logged against.
    phone: str | None
    phone_label: str | None
    phone_since: date | None
    current_ibans: list[str]
    calls: list[BankCall]


@dataclass(frozen=True)
class BankCallResult:
    call: BankCall
    invoice_id: UUID
    state: HoldState
    final_action: str
    invoice_version: int


def hold_state(outcomes: Sequence[str]) -> HoldState:
    """A denial wins over everything; otherwise a confirmation lifts the hold."""
    if "denied" in outcomes:
        return "denied"
    if "confirmed" in outcomes:
        return "confirmed"
    return "open"


def _flagged_ibans(conn: Connection, run_id: UUID) -> list[str]:
    """The IBANs the run's hold flags name, `iban_not_current` (the account to pay) first."""
    rows = conn.execute(
        text(
            "SELECT code, evidence FROM flags WHERE run_id = :run_id AND code IN "
            f"{_HOLD_SQL} ORDER BY code = 'iban_not_current' DESC, created_at, id"
        ),
        {"run_id": run_id},
    ).all()
    ibans: list[str] = []
    for row in rows:
        details = (row.evidence or {}).get("details") or {}
        iban = details.get("iban")
        if isinstance(iban, str) and iban and iban not in ibans:
            ibans.append(iban)
    return ibans


def _calls(conn: Connection, proposal_id: UUID) -> list[BankCall]:
    rows = conn.execute(
        text(
            "SELECT id, outcome, iban, phone, note, actor, created_at FROM bank_verifications "
            "WHERE proposal_id = :id ORDER BY created_at, id"
        ),
        {"id": proposal_id},
    ).all()
    return [BankCall(r.id, r.outcome, r.iban, r.phone, r.note, r.actor, r.created_at) for r in rows]


def _vendor(conn: Connection, run_id: UUID) -> Any:
    """The vendor record the rules matched for this run (VAT id, then IBAN, then name)."""
    fields = conn.execute(
        text("SELECT fields FROM extractions WHERE run_id = :run_id"), {"run_id": run_id}
    ).scalar_one_or_none()
    facts = parse_facts(fields or {})
    match = find_vendor(conn, facts.vendor_vat_id, facts.iban, facts.vendor_name)
    if match is None:
        return None
    return conn.execute(
        text(
            "SELECT v.id, v.name, v.phone, v.phone_label, v.phone_since, "
            "ARRAY(SELECT a.iban FROM vendor_bank_accounts a WHERE a.vendor_id = v.id "
            "AND (a.valid_to IS NULL OR a.valid_to >= current_date) "
            "ORDER BY a.valid_from, a.iban) AS current_ibans "
            "FROM vendors v WHERE v.id = :id"
        ),
        {"id": match.vendor.id},
    ).one_or_none()


def load_bank_check(conn: Connection, proposal_id: UUID, run_id: UUID) -> BankCheck | None:
    """The proposal's hold, or None when no IBAN flag puts one on it. In the caller's
    transaction."""
    flagged = conn.execute(
        text(f"SELECT EXISTS (SELECT 1 FROM flags WHERE run_id = :r AND code IN {_HOLD_SQL})"),
        {"r": run_id},
    ).scalar_one()
    if not flagged:
        return None
    calls = _calls(conn, proposal_id)
    vendor = _vendor(conn, run_id)
    return BankCheck(
        state=hold_state([c.outcome for c in calls]),
        ibans=_flagged_ibans(conn, run_id),
        vendor_id=None if vendor is None else vendor.id,
        vendor_name=None if vendor is None else vendor.name,
        phone=None if vendor is None else vendor.phone,
        phone_label=None if vendor is None else vendor.phone_label,
        phone_since=None if vendor is None else vendor.phone_since,
        current_ibans=[] if vendor is None else list(vendor.current_ibans),
        calls=calls,
    )


def proposal_hold(conn: Connection, proposal_id: UUID) -> HoldState | None:
    """Just the hold's state, for the decision transaction (no vendor lookup)."""
    run_id = conn.execute(
        text("SELECT run_id FROM proposals WHERE id = :id"), {"id": proposal_id}
    ).scalar_one()
    flagged = conn.execute(
        text(f"SELECT EXISTS (SELECT 1 FROM flags WHERE run_id = :r AND code IN {_HOLD_SQL})"),
        {"r": run_id},
    ).scalar_one()
    if not flagged:
        return None
    outcomes = conn.execute(
        text("SELECT outcome FROM bank_verifications WHERE proposal_id = :id"),
        {"id": proposal_id},
    ).scalars()
    return hold_state(list(outcomes))


def _outcome(value: str) -> Outcome:
    for outcome in OUTCOMES:
        if outcome == value:
            return outcome
    raise UnknownOutcome(f"unknown outcome {value!r}: expected confirmed, denied or no_answer")


def record_call(
    conn: Connection,
    proposal_id: UUID,
    outcome: str,
    note: str | None,
    reviewer: str,
    if_match: Collection[str],
) -> BankCallResult:
    """One transaction, under the invoice row's lock like a decision: check the ETag and the
    proposal's state, log the call to the record phone, raise the proposal to Block on a
    denial, bump the invoice version (every open ETag goes stale) and append the audit event.

    Raises ProposalNotFound, StaleProposal or a ReviewError; nothing is written then.
    """
    chosen = _outcome(outcome)
    note = clean_note(note)
    with conn.begin():
        invoice = conn.execute(
            text(
                "SELECT id, status, version FROM invoices "
                "WHERE id = (SELECT invoice_id FROM proposals WHERE id = :id) FOR UPDATE"
            ),
            {"id": proposal_id},
        ).one_or_none()
        if invoice is None:
            raise ProposalNotFound(f"proposal {proposal_id} does not exist")
        if proposal_etag(proposal_id, invoice.version) not in if_match:
            raise StaleProposal("the proposal changed since it was read: reload it")
        proposal = conn.execute(
            text(
                "SELECT p.run_id, p.final_action, "
                "NOT EXISTS (SELECT 1 FROM proposals q WHERE q.invoice_id = p.invoice_id "
                "AND (q.created_at, q.id) > (p.created_at, p.id)) AS is_current, "
                "EXISTS (SELECT 1 FROM approvals a WHERE a.proposal_id = p.id) AS decided "
                "FROM proposals p WHERE p.id = :id"
            ),
            {"id": proposal_id},
        ).one()
        if proposal.decided:
            raise AlreadyDecided("this proposal has already been decided")
        if not proposal.is_current:
            raise ProposalSuperseded("a newer proposal exists for this invoice")
        if invoice.status != REVIEW_STATUS:
            raise InvalidTransition(f"an invoice in status {invoice.status!r} cannot be decided")
        check = load_bank_check(conn, proposal_id, proposal.run_id)
        if check is None:
            raise NoBankChange("this invoice does not ask for a new bank account")
        if check.phone is None or check.vendor_id is None:
            raise NoPhoneOnFile(
                "the vendor record has no phone to call back: ask for clarification instead"
            )
        if check.state != "open":
            raise BankCheckClosed(f"the bank change was already {check.state} by a call")
        if chosen == "confirmed" and note is None:
            raise NoteRequired("a confirmation needs a note: who at the vendor confirmed it")
        iban = check.ibans[0] if check.ibans else ""
        row = conn.execute(
            text(
                "INSERT INTO bank_verifications (invoice_id, proposal_id, vendor_id, iban, phone, "
                "outcome, note, actor) VALUES (:invoice_id, :proposal_id, :vendor_id, :iban, "
                ":phone, :outcome, :note, :actor) RETURNING id, created_at"
            ),
            {
                "invoice_id": invoice.id,
                "proposal_id": proposal_id,
                "vendor_id": check.vendor_id,
                "iban": iban,
                "phone": check.phone,
                "outcome": chosen,
                "note": note,
                "actor": reviewer,
            },
        ).one()
        final_action: str = proposal.final_action
        if chosen == "denied" and final_action != "block":
            final_action = "block"
            conn.execute(
                text("UPDATE proposals SET final_action = 'block' WHERE id = :id"),
                {"id": proposal_id},
            )
        version: int = conn.execute(
            text(
                "UPDATE invoices SET version = version + 1, updated_at = now() "
                "WHERE id = :id RETURNING version"
            ),
            {"id": invoice.id},
        ).scalar_one()
        state = hold_state([*(c.outcome for c in check.calls), chosen])
        append_event(
            conn,
            reviewer,
            EVENT_TYPE,
            "invoice",
            str(invoice.id),
            {
                "proposal_id": str(proposal_id),
                "verification_id": str(row.id),
                "vendor_id": check.vendor_id,
                "iban": iban,
                "phone": check.phone,
                "outcome": chosen,
                "note": note,
                "hold": state,
                "fraud_attempt": chosen == "denied",
                "final_action_before": proposal.final_action,
                "final_action": final_action,
            },
        )
    return BankCallResult(
        call=BankCall(row.id, chosen, iban, check.phone, note, reviewer, row.created_at),
        invoice_id=invoice.id,
        state=state,
        final_action=final_action,
        invoice_version=version,
    )
