"""GET /spend (#81): sums per bucket, currency, vendor and month from the newest extraction of
each invoice, against a scratch database read as the app role. Rows are inserted directly as
the owner, so each case controls status, amounts, flags and dates exactly."""

import uuid
from datetime import UTC, datetime, timedelta
from typing import Any

import pytest
from sqlalchemy import Connection, Engine, text

from app.review import spend as store
from tests.api_support import api_client
from tests.support import insert_extraction

T0 = datetime(2026, 11, 1, 9, 0, tzinfo=UTC)
ACME = "IT01234567890"
BETA = "DE123456789"
UNKNOWN = "FR99999999999"


def _invoice(
    conn: Connection,
    status: str,
    *,
    vat: str | None = ACME,
    total: str | None = "100.00",
    currency: str | None = "EUR",
    issue_date: str | None = "2026-03-10",
    number: str = "",
    name: str = "Printed Name Srl",
    flags: tuple[tuple[str, str], ...] = (),
    final_action: str = "approve",
    at: datetime = T0,
) -> str:
    invoice_id = str(uuid.uuid4())
    fields: dict[str, Any] = {"vendor_name": name, "invoice_number": number or invoice_id[:8]}
    if vat is not None:
        fields["vendor_vat_id"] = vat
    if total is not None:
        fields["total"] = total
    if currency is not None:
        fields["currency"] = currency
    if issue_date is not None:
        fields["issue_date"] = issue_date
    run_id = insert_extraction(conn, invoice_id, fields, at)
    conn.execute(
        text("UPDATE invoices SET status = :s WHERE id = :id"), {"s": status, "id": invoice_id}
    )
    if status in ("pending_approval", "approved_for_payment", "clarification_requested", "blocked"):
        conn.execute(
            text(
                "INSERT INTO proposals (invoice_id, run_id, rule_floor, final_action, rationale) "
                "VALUES (:id, :run, 'approve', :action, 'test')"
            ),
            {"id": invoice_id, "run": run_id, "action": final_action},
        )
    for i, (code, severity) in enumerate(flags):
        conn.execute(
            text(
                "INSERT INTO flags (invoice_id, run_id, code, severity, created_at) "
                "VALUES (:id, :run, :code, :sev, :at)"
            ),
            {
                "id": invoice_id,
                "run": run_id,
                "code": code,
                "sev": severity,
                "at": at + timedelta(seconds=i),
            },
        )
    return invoice_id


@pytest.fixture
def owner(owner_engine: Engine) -> Any:
    with owner_engine.begin() as conn:
        conn.execute(
            text(
                "INSERT INTO vendors (id, name, vat_id, country, address) VALUES "
                "('V-ACME', 'Acme Components S.r.l.', :acme, 'IT', 'Via Roma 1'), "
                "('V-BETA', 'Beta Logistik GmbH', :beta, 'DE', 'Hauptstr. 2')"
            ),
            {"acme": ACME, "beta": BETA},
        )
        yield conn


def _get(engine: Engine, **params: str) -> dict[str, Any]:
    with api_client(engine) as client:
        response = client.get("/spend", params=params)
    assert response.status_code == 200, response.text
    body: dict[str, Any] = response.json()
    return body


def _seed_mixed(conn: Connection) -> dict[str, str]:
    ids = {
        "approved": _invoice(conn, "approved_for_payment", total="1000.00"),
        "approved2": _invoice(
            conn, "approved_for_payment", vat=BETA, total="250.50", issue_date="2026-05-02"
        ),
        "decision": _invoice(conn, "pending_approval", total="300.00"),
        "clarify": _invoice(
            conn, "clarification_requested", vat=BETA, total="40.25", final_action="clarify"
        ),
        "blocked": _invoice(
            conn,
            "blocked",
            total="9000.00",
            final_action="block",
            flags=(("duplicate_suspected", "warning"), ("iban_not_current", "critical")),
        ),
        "blocked2": _invoice(
            conn,
            "blocked",
            vat=UNKNOWN,
            total="500.00",
            name="Nouveau SAS",
            final_action="block",
            flags=(("injection_suspected", "critical"),),
        ),
        "processing": _invoice(conn, "processing"),
        "quota": _invoice(conn, "awaiting_quota"),
        "failed": _invoice(conn, "failed"),
        "unreadable": _invoice(conn, "approved_for_payment", total=None),
    }
    return ids


def test_buckets_sum_per_status_and_exclusions_are_counted(
    owner: Connection, app_engine: Engine
) -> None:
    _seed_mixed(owner)
    owner.commit()
    body = _get(app_engine)

    [eur] = body["currencies"]
    assert eur["currency"] == "EUR"
    assert eur["approved"] == {"amount": "1250.50", "count": 2}
    assert eur["waiting"] == {
        "amount": "340.25",
        "count": 2,
        "decision_count": 1,
        "clarify_count": 1,
    }
    assert eur["blocked"] == {"amount": "9500.00", "count": 2}
    assert eur["total"] == "11090.75"
    assert eur["count"] == 6
    assert body["excluded"] == {
        "processing": 1,
        "awaiting_quota": 1,
        "failed": 1,
        "unreadable": 1,
        "blocked_unreadable": 0,
    }
    assert body["undated"] == 0
    assert body["years"] == [2026]
    assert body["invoices"] == []  # only with a vendor filter


def test_vendors_ranked_with_record_names_and_unknown_vat(
    owner: Connection, app_engine: Engine
) -> None:
    _seed_mixed(owner)
    owner.commit()
    vendors = _get(app_engine)["vendors"]

    assert [v["vat_id"] for v in vendors] == [ACME, UNKNOWN, BETA]
    acme, unknown, beta = vendors
    assert acme["name"] == "Acme Components S.r.l."
    assert acme["country"] == "IT" and acme["known"] is True
    assert acme["total"] == "10300.00" and acme["count"] == 3
    # Not in the vendor record: the name as printed, no country.
    assert unknown == unknown | {"name": "Nouveau SAS", "country": None, "known": False}
    assert beta["waiting"]["clarify_count"] == 1 and beta["approved"]["amount"] == "250.50"


def test_blocked_list_uses_the_most_severe_flag(owner: Connection, app_engine: Engine) -> None:
    ids = _seed_mixed(owner)
    owner.commit()
    body = _get(app_engine)

    assert body["blocked_total"] == 2
    assert body["blocked_flags"] == {"iban_not_current": 1, "injection_suspected": 1}
    first, second = body["blocked_invoices"]
    assert first["invoice_id"] == ids["blocked"]
    assert first["top_flag"] == "iban_not_current"  # critical outranks the earlier warning
    assert first["vendor_name"] == "Acme Components S.r.l."
    assert first["total"] == "9000.00" and first["issue_date"] == "2026-03-10"
    assert first["proposal_id"] is not None
    assert second["vendor_name"] == "Nouveau SAS"


def test_months_group_by_issue_date_and_undated_stay_in_totals(
    owner: Connection, app_engine: Engine
) -> None:
    _invoice(owner, "approved_for_payment", total="10.00", issue_date="2026-01-31")
    _invoice(owner, "approved_for_payment", total="20.00", issue_date="2026-01-01")
    _invoice(owner, "blocked", total="5.00", issue_date="2026-03-15", final_action="block")
    _invoice(owner, "pending_approval", total="7.00", issue_date=None)
    owner.commit()
    body = _get(app_engine)

    months = {m["month"]: m for m in body["months"]}
    assert list(months) == ["2026-01", "2026-03"]
    assert months["2026-01"]["approved"] == {"amount": "30.00", "count": 2}
    assert months["2026-03"]["blocked"]["amount"] == "5.00"
    assert body["undated"] == 1
    assert body["currencies"][0]["total"] == "42.00"


def test_currencies_are_never_mixed(owner: Connection, app_engine: Engine) -> None:
    _invoice(owner, "approved_for_payment", total="100.00", currency="EUR")
    _invoice(owner, "approved_for_payment", total="300.00", currency=" usd ")
    _invoice(owner, "blocked", total="50.00", currency="USD", final_action="block")
    owner.commit()
    body = _get(app_engine)

    assert [(c["currency"], c["total"]) for c in body["currencies"]] == [
        ("USD", "350.00"),
        ("EUR", "100.00"),
    ]
    # One vendor, two currencies: two rows, never one converted sum.
    assert sorted((v["currency"], v["total"]) for v in body["vendors"]) == [
        ("EUR", "100.00"),
        ("USD", "350.00"),
    ]


def test_only_the_newest_extraction_counts(owner: Connection, app_engine: Engine) -> None:
    invoice_id = _invoice(owner, "approved_for_payment", total="100.00")
    insert_extraction(
        owner,
        invoice_id,
        {"vendor_vat_id": BETA, "total": "120.00", "currency": "EUR", "issue_date": "2026-04-01"},
        T0 + timedelta(hours=1),
    )
    owner.commit()
    body = _get(app_engine)

    assert body["currencies"][0]["approved"] == {"amount": "120.00", "count": 1}
    assert [v["vat_id"] for v in body["vendors"]] == [BETA]


def test_period_filter_on_issue_date(owner: Connection, app_engine: Engine) -> None:
    _invoice(owner, "approved_for_payment", total="1.00", issue_date="2025-12-31")
    _invoice(owner, "approved_for_payment", total="2.00", issue_date="2026-01-01")
    _invoice(owner, "approved_for_payment", total="4.00", issue_date="2026-12-31")
    _invoice(owner, "approved_for_payment", total="8.00", issue_date=None)
    owner.commit()
    body = _get(app_engine, **{"from": "2026-01-01", "to": "2026-12-31"})

    assert body["currencies"][0]["total"] == "6.00"
    assert body["undated"] == 0  # a period leaves out what has no date to place in it
    assert (body["date_from"], body["date_to"]) == ("2026-01-01", "2026-12-31")


def test_vendor_filter_narrows_everything_and_lists_invoices(
    owner: Connection, app_engine: Engine
) -> None:
    ids = _seed_mixed(owner)
    owner.commit()
    body = _get(app_engine, vendor="it 0123-4567-890")

    assert body["vendor"] == ACME
    assert [v["vat_id"] for v in body["vendors"]] == [ACME]
    assert body["currencies"][0]["total"] == "10300.00"
    cards = {c["id"]: c for c in body["invoices"]}
    # Every invoice of the vendor, the excluded ones too (the page shows their status).
    assert ids["approved"] in cards and ids["processing"] in cards and ids["blocked"] in cards
    assert ids["approved2"] not in cards
    blocked = cards[ids["blocked"]]
    assert blocked["status"] == "blocked" and blocked["top_flag"] == "iban_not_current"
    assert blocked["total"] == "9000.00" and blocked["currency"] == "EUR"
    assert blocked["final_action"] == "block"


def test_empty_database(app_engine: Engine) -> None:
    body = _get(app_engine)
    assert body["currencies"] == [] and body["vendors"] == [] and body["months"] == []
    assert body["blocked_invoices"] == [] and body["blocked_total"] == 0
    assert body["years"] == []


@pytest.mark.parametrize(
    ("params", "code"),
    [
        ({"vendor": " - "}, "invalid_vendor"),
        ({"from": "2026-05-01", "to": "2026-04-01"}, "invalid_period"),
        ({"vendor": "IT" + "1" * 39}, "invalid_vendor"),
        ({"from": "yesterday"}, "invalid_period"),
        ({"to": "2026-02-30"}, "invalid_period"),
        ({"from": "20260101"}, "invalid_period"),
        ({"to": "2026-1-1"}, "invalid_period"),
    ],
)
def test_bad_parameters(app_engine: Engine, params: dict[str, str], code: str) -> None:
    with api_client(app_engine) as client:
        response = client.get("/spend", params=params)
    assert response.status_code == 422
    body = response.json()
    assert body["code"] == code and body["message"]
    assert "detail" not in body


def test_blocked_without_a_readable_total_is_blocked_but_never_summed(
    owner: Connection, app_engine: Engine
) -> None:
    readable = _invoice(owner, "blocked", total="70.00", final_action="block")
    no_total = _invoice(
        owner,
        "blocked",
        total=None,
        final_action="block",
        flags=(("injection_suspected", "critical"),),
    )
    no_vat = _invoice(owner, "blocked", vat=None, final_action="block")
    no_currency = _invoice(owner, "blocked", currency=None, final_action="block")
    owner.commit()
    body = _get(app_engine)

    assert body["blocked_total"] == 4
    assert body["blocked_flags"] == {"injection_suspected": 1, "none": 3}
    assert body["excluded"]["blocked_unreadable"] == 3
    assert body["excluded"]["unreadable"] == 0
    # Only the readable one is summed, in its currency, tiles and vendors alike.
    (eur,) = body["currencies"]
    assert eur["blocked"] == {"amount": "70.00", "count": 1}
    assert [v["blocked"]["count"] for v in body["vendors"]] == [1]
    assert sum(m["blocked"]["count"] for m in body["months"]) == 1
    rows = body["blocked_invoices"]
    # Unreadable amounts first (they cannot be ranked), then the largest.
    assert {r["invoice_id"] for r in rows[:3]} == {no_total, no_vat, no_currency}
    assert rows[3]["invoice_id"] == readable and rows[3]["total"] == "70.00"
    for row in rows[:3]:
        assert row["total"] is None and row["currency"] is None
    by_id = {r["invoice_id"]: r for r in rows}
    assert by_id[no_vat]["vendor_vat_id"] is None
    assert by_id[no_total]["top_flag"] == "injection_suspected"
    assert by_id[no_total]["vendor_vat_id"] == ACME


def test_blocked_list_is_capped_but_counted(owner: Connection, app_engine: Engine) -> None:
    for i in range(store.BLOCKED_LIST_LIMIT + 2):
        _invoice(owner, "blocked", total=f"{i + 1}.00", final_action="block")
    owner.commit()
    body = _get(app_engine)

    assert len(body["blocked_invoices"]) == store.BLOCKED_LIST_LIMIT
    assert body["blocked_total"] == store.BLOCKED_LIST_LIMIT + 2
    assert body["blocked_flags"] == {"none": store.BLOCKED_LIST_LIMIT + 2}
    assert body["blocked_invoices"][0]["total"] == f"{store.BLOCKED_LIST_LIMIT + 2}.00"


def test_years_ignore_the_period(owner: Connection, app_engine: Engine) -> None:
    _invoice(owner, "approved_for_payment", issue_date="2025-06-01")
    _invoice(owner, "approved_for_payment", issue_date="2026-06-01")
    owner.commit()
    body = _get(app_engine, **{"from": "2026-01-01", "to": "2026-12-31"})

    assert body["years"] == [2026, 2025]  # the choices never shrink to the chosen year


def test_rows_never_compare_amounts_across_currencies(
    owner: Connection, app_engine: Engine
) -> None:
    # JPY has the larger number but the smaller grand total stays second: EUR rows come first.
    _invoice(owner, "approved_for_payment", total="5000.00", currency="EUR")
    _invoice(owner, "approved_for_payment", vat=BETA, total="4000.00", currency="EUR")
    _invoice(owner, "blocked", vat=BETA, total="3000.00", currency="EUR", final_action="block")
    _invoice(owner, "approved_for_payment", vat=UNKNOWN, total="900.00", currency="JPY")
    _invoice(owner, "blocked", vat=UNKNOWN, total="800.00", currency="JPY", final_action="block")
    owner.commit()
    body = _get(app_engine)

    assert [c["currency"] for c in body["currencies"]] == ["EUR", "JPY"]
    assert [(v["vat_id"], v["currency"]) for v in body["vendors"]] == [
        (BETA, "EUR"),
        (ACME, "EUR"),
        (UNKNOWN, "JPY"),
    ]
    assert [b["currency"] for b in body["blocked_invoices"]] == ["EUR", "JPY"]
