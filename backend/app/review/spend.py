"""Spend by vendor (#81): what the checked invoices add up to, by what happened to them.

Every figure comes from the newest extraction of each invoice (its total, currency, vendor VAT
id and issue date) and the invoice's status. Amounts are summed per currency and never
converted. Invoices that cannot be summed (still processing, waiting for quota, failed, or
without a readable total, currency or vendor) are counted by reason instead. A blocked invoice
without a readable total is still blocked (#84): it is in the blocked count, flags and list,
with no amount, and counted apart as "blocked_unreadable"; it is never summed.
"""

from collections.abc import Iterable
from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal
from typing import Any
from uuid import UUID

from sqlalchemy import Connection, text

# Statuses that are summed, by bucket. "Waiting" keeps its two parts apart.
APPROVED = "approved"
DECISION = "decision"  # pending_approval: a proposal waits for the reviewer
CLARIFY = "clarify"  # clarification_requested
BLOCKED = "blocked"
SUMMED = (APPROVED, DECISION, CLARIFY, BLOCKED)

# Reasons an invoice is left out of the sums, in the order the page lists them.
EXCLUDED = ("processing", "awaiting_quota", "failed", "unreadable", "blocked_unreadable")

BLOCKED_LIST_LIMIT = 50
VENDOR_INVOICES_LIMIT = 100

# The newest extraction of every invoice, its bucket, filtered by vendor and issue date.
# A filter on the date leaves out invoices without one (nothing to place in the period).
_CLASSIFIED = """
WITH latest AS (
    SELECT i.id, i.status, i.created_at, e.vendor_vat_id AS vat, e.total, e.issue_date,
           upper(nullif(btrim(e.fields ->> 'currency'), '')) AS currency,
           nullif(btrim(e.fields ->> 'vendor_name'), '') AS vendor_name,
           e.fields ->> 'invoice_number' AS invoice_number
    FROM invoices i
    LEFT JOIN LATERAL (
        SELECT vendor_vat_id, total, issue_date, fields FROM extractions
        WHERE invoice_id = i.id ORDER BY created_at DESC, id DESC LIMIT 1
    ) e ON true
    WHERE (CAST(:vat AS text) IS NULL OR e.vendor_vat_id = CAST(:vat AS text))
      AND (CAST(:date_from AS date) IS NULL OR e.issue_date >= CAST(:date_from AS date))
      AND (CAST(:date_to AS date) IS NULL OR e.issue_date <= CAST(:date_to AS date))
),
classified AS (
    SELECT *, CASE
        WHEN status IN ('received', 'processing') THEN 'processing'
        WHEN status = 'awaiting_quota' THEN 'awaiting_quota'
        WHEN status = 'failed' THEN 'failed'
        WHEN status = 'blocked' AND (total IS NULL OR currency IS NULL OR vat IS NULL)
            THEN 'blocked_unreadable'
        WHEN total IS NULL OR currency IS NULL OR vat IS NULL THEN 'unreadable'
        WHEN status = 'approved_for_payment' THEN 'approved'
        WHEN status = 'pending_approval' THEN 'decision'
        WHEN status = 'clarification_requested' THEN 'clarify'
        WHEN status = 'blocked' THEN 'blocked'
        ELSE 'unreadable'
    END AS bucket
    FROM latest
)
"""

_SUMS = (
    "count(*) FILTER (WHERE bucket = 'approved') AS approved_n, "
    "coalesce(sum(total) FILTER (WHERE bucket = 'approved'), 0) AS approved, "
    "count(*) FILTER (WHERE bucket = 'decision') AS decision_n, "
    "coalesce(sum(total) FILTER (WHERE bucket = 'decision'), 0) AS decision, "
    "count(*) FILTER (WHERE bucket = 'clarify') AS clarify_n, "
    "coalesce(sum(total) FILTER (WHERE bucket = 'clarify'), 0) AS clarify, "
    "count(*) FILTER (WHERE bucket = 'blocked') AS blocked_n, "
    "coalesce(sum(total) FILTER (WHERE bucket = 'blocked'), 0) AS blocked"
)

_SEVERITY_RANK = (
    "CASE severity WHEN 'critical' THEN 0 WHEN 'warning' THEN 1 WHEN 'info' THEN 2 ELSE 3 END"
)

# The newest proposal of an invoice and its most severe flag, as on the inbox card.
_PROPOSAL_AND_FLAG = (
    "LEFT JOIN LATERAL (SELECT id, run_id, final_action FROM proposals "
    "WHERE invoice_id = c.id ORDER BY created_at DESC, id DESC LIMIT 1) p ON true "
    "LEFT JOIN LATERAL (SELECT code FROM flags WHERE invoice_id = c.id AND run_id = p.run_id "
    f"ORDER BY {_SEVERITY_RANK}, created_at, id LIMIT 1) f ON true "
)


@dataclass(frozen=True)
class Sums:
    """One currency's amounts and invoice counts per bucket."""

    approved: Decimal = Decimal(0)
    approved_count: int = 0
    decision: Decimal = Decimal(0)
    decision_count: int = 0
    clarify: Decimal = Decimal(0)
    clarify_count: int = 0
    blocked: Decimal = Decimal(0)
    blocked_count: int = 0

    @property
    def waiting(self) -> Decimal:
        return self.decision + self.clarify

    @property
    def total(self) -> Decimal:
        return self.approved + self.waiting + self.blocked

    @property
    def count(self) -> int:
        return self.approved_count + self.decision_count + self.clarify_count + self.blocked_count


@dataclass(frozen=True)
class CurrencyTotals:
    currency: str
    sums: Sums


@dataclass(frozen=True)
class VendorTotals:
    vat_id: str
    name: str | None  # from the vendor record, else as printed on the newest invoice
    country: str | None  # None when the VAT id is not in the vendor record
    known: bool
    currency: str
    sums: Sums


@dataclass(frozen=True)
class MonthTotals:
    month: str  # YYYY-MM of the issue date
    currency: str
    sums: Sums


@dataclass(frozen=True)
class BlockedInvoice:
    invoice_id: UUID
    proposal_id: UUID | None
    vendor_vat_id: str | None
    vendor_name: str | None
    invoice_number: str | None
    issue_date: date | None
    total: Decimal | None  # None (with currency or VAT id maybe None too): amount unreadable
    currency: str | None
    top_flag: str | None


@dataclass(frozen=True)
class VendorInvoice:
    """One of the vendor's invoices, in the inbox card's shape (amounts as printed)."""

    id: UUID
    status: str
    filename: str
    created_at: Any
    proposal_id: UUID | None
    final_action: str | None
    vendor_name: str | None
    invoice_number: str | None
    total: str | None
    currency: str | None
    top_flag: str | None


@dataclass(frozen=True)
class Spend:
    currencies: list[CurrencyTotals]
    excluded: dict[str, int]
    undated: int  # summed invoices without an issue date: in the totals, not in the months
    vendors: list[VendorTotals]
    months: list[MonthTotals]
    blocked_flags: dict[str, int]  # top flag code -> blocked invoices (None as "none")
    blocked_invoices: list[BlockedInvoice]
    blocked_total: int  # blocked invoices in all, the list may be shorter
    years: list[int]  # issue-date years with summed invoices, for the period choice
    invoices: list[VendorInvoice] = field(default_factory=list)  # only with a vendor filter


def _sums(row: Any) -> Sums:
    return Sums(
        approved=Decimal(row.approved),
        approved_count=row.approved_n,
        decision=Decimal(row.decision),
        decision_count=row.decision_n,
        clarify=Decimal(row.clarify),
        clarify_count=row.clarify_n,
        blocked=Decimal(row.blocked),
        blocked_count=row.blocked_n,
    )


def _rows(conn: Connection, sql: str, params: dict[str, Any]) -> Iterable[Any]:
    return conn.execute(text(_CLASSIFIED + sql), params).all()


def load_spend(
    conn: Connection,
    *,
    vat_id: str | None = None,
    date_from: date | None = None,
    date_to: date | None = None,
) -> Spend:
    """All the page's figures in one read-only REPEATABLE READ transaction: every statement
    sees the same snapshot, so the tiles, ledger and blocked list agree."""
    params = {"vat": vat_id, "date_from": date_from, "date_to": date_to}
    conn.execution_options(isolation_level="REPEATABLE READ")
    with conn.begin():
        conn.execute(text("SET TRANSACTION READ ONLY"))
        currencies = [
            CurrencyTotals(row.currency, _sums(row))
            for row in _rows(
                conn,
                f"SELECT currency, {_SUMS} FROM classified WHERE bucket IN "
                "('approved', 'decision', 'clarify', 'blocked') "
                "GROUP BY currency ORDER BY sum(total) DESC, currency",
                params,
            )
        ]
        counts = {
            row.bucket: row.n
            for row in _rows(
                conn, "SELECT bucket, count(*) AS n FROM classified GROUP BY bucket", params
            )
        }
        undated = sum(
            row.n
            for row in _rows(
                conn,
                "SELECT count(*) AS n FROM classified WHERE issue_date IS NULL AND bucket IN "
                "('approved', 'decision', 'clarify', 'blocked')",
                params,
            )
        )
        vendors = [
            VendorTotals(
                vat_id=row.vat,
                name=row.record_name or row.printed_name,
                country=row.country,
                known=row.record_name is not None,
                currency=row.currency,
                sums=_sums(row),
            )
            for row in _rows(
                conn,
                "SELECT c.vat, c.currency, v.name AS record_name, v.country, "
                "(array_agg(c.vendor_name ORDER BY c.created_at DESC) "
                "FILTER (WHERE c.vendor_name IS NOT NULL))[1] AS printed_name, "
                f"{_SUMS} FROM classified c LEFT JOIN vendors v ON v.vat_id = c.vat "
                "WHERE c.bucket IN ('approved', 'decision', 'clarify', 'blocked') "
                "GROUP BY c.vat, c.currency, v.name, v.country "
                "ORDER BY sum(c.total) DESC, c.vat, c.currency",
                params,
            )
        ]
        months = [
            MonthTotals(row.month, row.currency, _sums(row))
            for row in _rows(
                conn,
                "SELECT to_char(issue_date, 'YYYY-MM') AS month, currency, "
                f"{_SUMS} FROM classified WHERE issue_date IS NOT NULL AND bucket IN "
                "('approved', 'decision', 'clarify', 'blocked') "
                "GROUP BY 1, currency ORDER BY 1, currency",
                params,
            )
        ]
        blocked_rows: list[Any] = list(
            _rows(
                conn,
                "SELECT c.id, c.bucket, c.vat, c.vendor_name, c.invoice_number, c.issue_date, "
                "c.total, c.currency, p.id AS proposal_id, f.code AS top_flag, "
                "v.name AS record_name "
                f"FROM classified c {_PROPOSAL_AND_FLAG}"
                "LEFT JOIN vendors v ON v.vat_id = c.vat "
                "WHERE c.bucket IN ('blocked', 'blocked_unreadable') ORDER BY c.total DESC, c.id",
                params,
            )
        )
        # Every year of the vendor (or of all vendors), whatever the period: the choices.
        years = [
            int(row.year)
            for row in _rows(
                conn,
                "SELECT DISTINCT extract(year FROM issue_date) AS year FROM classified "
                "WHERE issue_date IS NOT NULL AND bucket IN "
                "('approved', 'decision', 'clarify', 'blocked') ORDER BY 1 DESC",
                {**params, "date_from": None, "date_to": None},
            )
        ]
        invoices: list[VendorInvoice] = []
        if vat_id is not None:
            invoices = [
                VendorInvoice(
                    id=row.id,
                    status=row.status,
                    filename=row.filename,
                    created_at=row.created_at,
                    proposal_id=row.proposal_id,
                    final_action=row.final_action,
                    vendor_name=row.vendor_name,
                    invoice_number=row.invoice_number,
                    total=row.printed_total,
                    currency=row.printed_currency,
                    top_flag=row.top_flag,
                )
                for row in _rows(
                    conn,
                    "SELECT c.id, c.status, c.created_at, i.filename, c.vendor_name, "
                    "c.invoice_number, p.id AS proposal_id, p.final_action, f.code AS top_flag, "
                    "e.fields ->> 'total' AS printed_total, "
                    "e.fields ->> 'currency' AS printed_currency "
                    f"FROM classified c JOIN invoices i ON i.id = c.id {_PROPOSAL_AND_FLAG}"
                    "LEFT JOIN LATERAL (SELECT fields FROM extractions WHERE invoice_id = c.id "
                    "ORDER BY created_at DESC, id DESC LIMIT 1) e ON true "
                    "ORDER BY c.issue_date DESC NULLS LAST, c.created_at DESC, c.id "
                    f"LIMIT {VENDOR_INVOICES_LIMIT}",
                    params,
                )
            ]

    # Amounts in different currencies are never compared: rows follow the currencies' order
    # (largest grand total first), then the amount within their currency. Blocked invoices
    # without a readable amount cannot be ranked and are the most suspicious: they come first.
    rank = {c.currency: i for i, c in enumerate(currencies)}
    vendors.sort(key=lambda v: (rank.get(v.currency, len(rank)), -v.sums.total, v.vat_id))

    def _blocked_key(r: Any) -> tuple[int, int, Decimal, str]:
        if r.bucket == "blocked_unreadable":
            return (0, 0, Decimal(0), str(r.id))
        return (1, rank.get(r.currency, len(rank)), -Decimal(r.total), str(r.id))

    blocked_rows.sort(key=_blocked_key)

    blocked_flags: dict[str, int] = {}
    for row in blocked_rows:
        key = row.top_flag or "none"
        blocked_flags[key] = blocked_flags.get(key, 0) + 1
    return Spend(
        currencies=currencies,
        excluded={reason: counts.get(reason, 0) for reason in EXCLUDED},
        undated=undated,
        vendors=vendors,
        months=months,
        blocked_flags=blocked_flags,
        blocked_invoices=[
            BlockedInvoice(
                invoice_id=row.id,
                proposal_id=row.proposal_id,
                vendor_vat_id=row.vat,
                vendor_name=row.record_name or row.vendor_name,
                invoice_number=row.invoice_number,
                issue_date=row.issue_date,
                total=None if row.bucket == "blocked_unreadable" else Decimal(row.total),
                currency=None if row.bucket == "blocked_unreadable" else row.currency,
                top_flag=row.top_flag,
            )
            for row in blocked_rows[:BLOCKED_LIST_LIMIT]
        ],
        blocked_total=len(blocked_rows),
        years=years,
        invoices=invoices,
    )
