import hashlib
import re
from datetime import datetime
from typing import Annotated, Literal
from urllib.parse import quote
from uuid import UUID

from fastapi import APIRouter, Depends, Header, Query, Response, UploadFile
from fastapi.concurrency import run_in_threadpool
from fastapi.responses import JSONResponse
from pydantic import BaseModel, ConfigDict, Field
from sqlalchemy import Connection

from app.api.auth import DemoToken, require_demo_token
from app.api.common import ErrorResponse, error_response, get_app_settings
from app.api.proposals import UNPROCESSABLE, BankCallOut, bank_call_out, parse_if_match
from app.config import Settings
from app.db import get_connection
from app.ingestion import store
from app.ingestion.upload import (
    UploadRejected,
    check_content_type,
    check_magic,
    check_size,
    inspect_pdf,
)
from app.jobs import queue
from app.review import bank
from app.review.common import NOTE_MAX, ProposalNotFound, StaleProposal, proposal_etag
from app.review.machine import ReviewError
from app.review.store import current_proposal_id
from app.review.trace import Trace, TraceNotReady, load_trace

router = APIRouter(prefix="/invoices", tags=["invoices"])

FILENAME_MAX = 255
DEFAULT_FILENAME = "upload.pdf"
# The client chose the stored name: only these characters reach the header's plain form.
_HEADER_UNSAFE = re.compile(r"[^A-Za-z0-9._-]")


class InvoiceAccepted(BaseModel):
    id: UUID
    status: str
    sha256: str


class JobState(BaseModel):
    """The invoice's newest job, for polling. `run_after`: when a queued job is due (a retry
    backoff, or the quota reset for an invoice in awaiting_quota)."""

    status: str
    stage: str
    attempts: int
    run_after: datetime


class InvoiceSummary(BaseModel):
    id: UUID
    status: str
    sha256: str
    filename: str
    page_count: int
    created_at: datetime
    job: JobState | None
    # The newest proposal (GET /proposals/{id}); None until the rules stage has run.
    proposal_id: UUID | None


class InvoiceCard(BaseModel):
    """A gallery entry (DESIGN.md, "Case card"). The printed values come from the newest
    extraction, as printed (`total` is a decimal string); all None before extraction."""

    id: UUID
    status: str
    filename: str
    created_at: datetime
    proposal_id: UUID | None
    final_action: str | None
    vendor_name: str | None
    invoice_number: str | None
    total: str | None
    currency: str | None
    # The code of the newest proposal's most severe flag; the UI words it. None without one.
    top_flag: str | None


class InvoicePage(BaseModel):
    items: list[InvoiceCard]
    total: int
    limit: int
    offset: int


def _base_name(filename: str | None) -> str:
    # Only the last path segment of the client's name is kept, whatever its separators.
    name = (filename or "").replace("\\", "/").rsplit("/", 1)[-1].strip()
    return name[:FILENAME_MAX] or DEFAULT_FILENAME


def _content_disposition(filename: str) -> str:
    """`inline` with the stored name: an ASCII-only fallback, plus the exact name encoded per
    RFC 6266/5987, so no quote, separator or line break of the client's name is sent raw."""
    fallback = _HEADER_UNSAFE.sub("_", filename)
    return f"inline; filename=\"{fallback}\"; filename*=UTF-8''{quote(filename, safe='')}"


def _accepted(record: store.InvoiceRecord) -> InvoiceAccepted:
    return InvoiceAccepted(id=record.id, status=record.status, sha256=record.sha256)


@router.post(
    "",
    status_code=202,
    response_model=InvoiceAccepted,
    responses={
        200: {"model": InvoiceAccepted, "description": "Same bytes already uploaded"},
        401: {"model": ErrorResponse},
        413: {"model": ErrorResponse},
        415: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
    },
)
async def upload_invoice(
    file: UploadFile,
    response: Response,
    conn: Annotated[Connection, Depends(get_connection)],
    settings: Annotated[Settings, Depends(get_app_settings)],
    _token: Annotated[DemoToken, Depends(require_demo_token)],
) -> InvoiceAccepted | JSONResponse:
    """Accept one PDF (202), or return the invoice already stored for the same bytes (200).
    Needs the demo token (401 otherwise).

    Async, so the event loop owns only the cheap work: PDF parsing and every DB call run in
    the thread pool.
    """
    try:
        check_content_type(file.content_type)
        # Never more than limit + 1 bytes in memory: one extra byte proves the file too big.
        data = await file.read(settings.max_upload_bytes + 1)
        check_size(data, settings.max_upload_bytes)
        check_magic(data)
    except UploadRejected as exc:
        return error_response(exc.status_code, exc.code, exc.message)

    sha256 = hashlib.sha256(data).hexdigest()
    existing = await run_in_threadpool(store.find_by_sha256, conn, sha256)
    if existing is not None:
        response.status_code = 200
        return _accepted(existing)

    try:
        page_count = await run_in_threadpool(inspect_pdf, data, settings.max_pages)
    except UploadRejected as exc:
        return error_response(exc.status_code, exc.code, exc.message)

    record, created = await run_in_threadpool(
        store.store_invoice, conn, data, sha256, _base_name(file.filename), page_count
    )
    if not created:
        response.status_code = 200
    return _accepted(record)


@router.get("", response_model=InvoicePage)
def list_invoices(
    conn: Annotated[Connection, Depends(get_connection)],
    limit: Annotated[int, Query(ge=1, le=100)] = 20,
    offset: Annotated[int, Query(ge=0)] = 0,
) -> InvoicePage:
    """The gallery: a page of invoices, newest first."""
    items, total = store.list_invoices(conn, limit, offset)
    return InvoicePage(
        items=[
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
            for i in items
        ],
        total=total,
        limit=limit,
        offset=offset,
    )


@router.get(
    "/{invoice_id}", response_model=InvoiceSummary, responses={404: {"model": ErrorResponse}}
)
def get_invoice(
    invoice_id: UUID, conn: Annotated[Connection, Depends(get_connection)]
) -> InvoiceSummary | JSONResponse:
    """The invoice and its job's progress; the UI polls this while the worker runs."""
    record = store.get_invoice(conn, invoice_id)
    if record is None:
        return error_response(404, "not_found", f"invoice {invoice_id} does not exist")
    job = queue.latest_job(conn, invoice_id)
    return InvoiceSummary(
        id=record.id,
        status=record.status,
        sha256=record.sha256,
        filename=record.filename,
        page_count=record.page_count,
        created_at=record.created_at,
        job=None
        if job is None
        else JobState(
            status=job.status, stage=job.stage, attempts=job.attempts, run_after=job.run_after
        ),
        proposal_id=current_proposal_id(conn, invoice_id),
    )


@router.get(
    "/{invoice_id}/pdf",
    response_class=Response,
    responses={
        200: {"content": {"application/pdf": {}}, "description": "The uploaded PDF"},
        404: {"model": ErrorResponse},
    },
)
def get_invoice_pdf(
    invoice_id: UUID, conn: Annotated[Connection, Depends(get_connection)]
) -> Response:
    """The stored PDF, for the review screen's drawer. Public like every read (the gallery
    is synthetic); its size was bounded at upload (MAX_UPLOAD_BYTES)."""
    stored = store.get_pdf(conn, invoice_id)
    if stored is None:
        return error_response(404, "not_found", f"invoice {invoice_id} does not exist")
    data, filename = stored
    return Response(
        content=data,
        media_type="application/pdf",
        headers={
            "Content-Disposition": _content_disposition(filename),
            "X-Content-Type-Options": "nosniff",
        },
    )


@router.get(
    "/{invoice_id}/trace",
    response_model=Trace,
    responses={404: {"model": ErrorResponse}, 409: {"model": ErrorResponse}},
)
def get_invoice_trace(
    invoice_id: UUID, conn: Annotated[Connection, Depends(get_connection)]
) -> Trace | JSONResponse:
    """How the agent reached the newest proposal (#70): rules, tool and model calls in order,
    refused references and the decision. Public like every read; never the model's name, the
    prompt or the invoice text. 409 while the run has not finished its agent stage."""
    try:
        trace = load_trace(conn, invoice_id)
    except TraceNotReady:
        return error_response(409, "not_ready", f"invoice {invoice_id} has no finished run yet")
    if trace is None:
        return error_response(404, "not_found", f"invoice {invoice_id} does not exist")
    return trace


class BankCallRequest(BaseModel):
    """A callback to the vendor's record phone. The number is never sent: the server logs
    the one in the vendor record."""

    model_config = ConfigDict(extra="forbid")

    outcome: Literal["confirmed", "denied", "no_answer"]
    # Who at the vendor answered, and what they said. Required for "confirmed".
    note: str | None = Field(default=None, max_length=NOTE_MAX)


class BankCallLogged(BaseModel):
    invoice_id: UUID
    proposal_id: UUID
    call: BankCallOut
    # open: Approve still refused; confirmed: Approve allowed; denied: raised to Block.
    state: Literal["open", "confirmed", "denied"]
    final_action: str
    fraud_attempt: bool


@router.post(
    "/{invoice_id}/bank-verification",
    response_model=BankCallLogged,
    responses={
        401: {"model": ErrorResponse},
        404: {"model": ErrorResponse},
        409: {"model": ErrorResponse},
        412: {"model": ErrorResponse},
        422: {"model": ErrorResponse},
        428: {"model": ErrorResponse},
    },
)
def log_bank_call(
    invoice_id: UUID,
    body: BankCallRequest,
    response: Response,
    conn: Annotated[Connection, Depends(get_connection)],
    token: Annotated[DemoToken, Depends(require_demo_token)],
    if_match: Annotated[str | None, Header()] = None,
) -> BankCallLogged | JSONResponse:
    """Log a call to the vendor's record phone about the new bank account (#90). If-Match
    carries the newest proposal's ETag, as for a decision; the new one comes back in ETag."""
    tags = parse_if_match(if_match)
    if tags is None:
        return error_response(
            428, "precondition_required", "send the proposal's ETag in an If-Match header"
        )
    proposal_id = current_proposal_id(conn, invoice_id)
    if proposal_id is None:
        return error_response(404, "not_found", f"invoice {invoice_id} has no proposal")
    try:
        result = bank.record_call(conn, proposal_id, body.outcome, body.note, token.reviewer, tags)
    except ProposalNotFound as exc:
        return error_response(404, "not_found", str(exc))
    except StaleProposal as exc:
        return error_response(412, "stale_proposal", str(exc))
    except ReviewError as exc:
        status = 422 if isinstance(exc, UNPROCESSABLE) else 409
        return error_response(status, exc.code, str(exc))
    response.headers["ETag"] = proposal_etag(proposal_id, result.invoice_version)
    return BankCallLogged(
        invoice_id=result.invoice_id,
        proposal_id=proposal_id,
        call=bank_call_out(result.call),
        state=result.state,
        final_action=result.final_action,
        fraud_attempt=result.state == "denied",
    )
