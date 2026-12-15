"""GET /spend (#81): totals of the checked invoices, by vendor and by month, read-only and open
like the inbox. Amounts are decimal strings, summed per currency and never converted."""

import re
from datetime import date
from decimal import Decimal
from typing import Annotated
from uuid import UUID

from fastapi import APIRouter, Depends, Query
from fastapi.responses import JSONResponse
from pydantic import BaseModel
from sqlalchemy import Connection

from app.api.common import ErrorResponse, error_response
from app.api.invoices import InvoiceCard
from app.db import get_connection
from app.matching.base import compact_id
from app.review import spend as store

router = APIRouter(prefix="/spend", tags=["spend"])


class Bucket(BaseModel):
    amount: str
    count: int


class Waiting(Bucket):
    # Of the waiting invoices: those whose proposal waits for a decision, and those the
    # reviewer sent back for clarification.
    decision_count: int
    clarify_count: int


class Totals(BaseModel):
    currency: str
    approved: Bucket
    waiting: Waiting
    blocked: Bucket
    total: str
    count: int


class VendorRow(Totals):
    vat_id: str
    name: str | None
    country: str | None
    # False when the VAT id is not in the vendor record (the name is then as printed).
    known: bool


class MonthRow(Totals):
    month: str


class BlockedRow(BaseModel):
    invoice_id: UUID
    proposal_id: UUID | None
    vendor_vat_id: str | None
    vendor_name: str | None
    invoice_number: str | None
    issue_date: date | None
    # Both None when the newest extraction has no readable total, currency or VAT id (#84).
    total: str | None
    currency: str | None
    # The most severe flag of the newest proposal; the UI words it (flagTitle).
    top_flag: str | None


class Excluded(BaseModel):
    processing: int
    awaiting_quota: int
    failed: int
    unreadable: int
    # Blocked invoices without a readable total: in the blocked count and list, never summed.
    blocked_unreadable: int


class SpendResponse(BaseModel):
    vendor: str | None
    date_from: date | None
    date_to: date | None
    currencies: list[Totals]
    excluded: Excluded
    undated: int
    vendors: list[VendorRow]
    months: list[MonthRow]
    blocked_flags: dict[str, int]
    blocked_invoices: list[BlockedRow]
    blocked_total: int
    years: list[int]
    # The vendor's invoices, newest issue date first; empty without a vendor filter.
    invoices: list[InvoiceCard]


def money(value: Decimal) -> str:
    """Two decimals, no exponent: what the page prints and the tests compare."""
    return f"{value.quantize(Decimal('0.01')):f}"


def _totals(currency: str, sums: store.Sums) -> dict[str, object]:
    return {
        "currency": currency,
        "approved": Bucket(amount=money(sums.approved), count=sums.approved_count),
        "waiting": Waiting(
            amount=money(sums.waiting),
            count=sums.decision_count + sums.clarify_count,
            decision_count=sums.decision_count,
            clarify_count=sums.clarify_count,
        ),
        "blocked": Bucket(amount=money(sums.blocked), count=sums.blocked_count),
        "total": money(sums.total),
        "count": sums.count,
    }


VENDOR_MAX_LENGTH = 40
_ISO_DATE = re.compile(r"\d{4}-\d{2}-\d{2}")


def _parse_date(value: str | None) -> date | None:
    """YYYY-MM-DD or nothing; raises ValueError otherwise."""
    if value is None:
        return None
    if not _ISO_DATE.fullmatch(value):
        raise ValueError(value)
    return date.fromisoformat(value)


# The parameters arrive as plain strings and are checked here, not by FastAPI, so every 422 of
# this endpoint has the app's {code, message} shape (#84).
@router.get("", response_model=SpendResponse, responses={422: {"model": ErrorResponse}})
def get_spend(
    conn: Annotated[Connection, Depends(get_connection)],
    vendor: Annotated[str | None, Query(description="A VAT id")] = None,
    raw_from: Annotated[str | None, Query(alias="from", description="YYYY-MM-DD")] = None,
    raw_to: Annotated[str | None, Query(alias="to", description="YYYY-MM-DD")] = None,
) -> SpendResponse | JSONResponse:
    """Spend per bucket, vendor and month for invoices issued in [from, to] (both optional);
    `vendor` (a VAT id, spaces and dashes ignored) narrows everything to one vendor and adds
    its invoices."""
    vat = compact_id(vendor) if vendor is not None else None
    if vendor is not None and (len(vendor) > VENDOR_MAX_LENGTH or not vat):
        return error_response(422, "invalid_vendor", "The vendor must be a VAT id.")
    try:
        date_from = _parse_date(raw_from)
        date_to = _parse_date(raw_to)
    except ValueError:
        return error_response(422, "invalid_period", "Dates must be written as YYYY-MM-DD.")
    if date_from is not None and date_to is not None and date_from > date_to:
        return error_response(422, "invalid_period", "The period starts after it ends.")
    data = store.load_spend(conn, vat_id=vat, date_from=date_from, date_to=date_to)
    return SpendResponse(
        vendor=vat,
        date_from=date_from,
        date_to=date_to,
        currencies=[Totals(**_totals(c.currency, c.sums)) for c in data.currencies],  # type: ignore[arg-type]
        excluded=Excluded(**data.excluded),
        undated=data.undated,
        vendors=[
            VendorRow(
                vat_id=v.vat_id,
                name=v.name,
                country=v.country,
                known=v.known,
                **_totals(v.currency, v.sums),  # type: ignore[arg-type]
            )
            for v in data.vendors
        ],
        months=[MonthRow(month=m.month, **_totals(m.currency, m.sums)) for m in data.months],  # type: ignore[arg-type]
        blocked_flags=data.blocked_flags,
        blocked_invoices=[
            BlockedRow(
                invoice_id=b.invoice_id,
                proposal_id=b.proposal_id,
                vendor_vat_id=b.vendor_vat_id,
                vendor_name=b.vendor_name,
                invoice_number=b.invoice_number,
                issue_date=b.issue_date,
                total=money(b.total) if b.total is not None else None,
                currency=b.currency,
                top_flag=b.top_flag,
            )
            for b in data.blocked_invoices
        ],
        blocked_total=data.blocked_total,
        years=data.years,
        invoices=[
            InvoiceCard(
                id=i.id,
                status=i.status,
                filename=i.filename,
                created_at=i.created_at,
                proposal_id=i.proposal_id,
                final_action=i.final_action,
                vendor_name=i.vendor_name,
                invoice_number=i.invoice_number,
                total=i.total,
                currency=i.currency,
                top_flag=i.top_flag,
            )
            for i in data.invoices
        ],
    )
