"""How the agent reached its proposal (#70): the steps of one case's newest run, in order.

`build_trace` is pure: it turns what the pipeline stored (the rules and agent stage outputs
in jobs.stage_outputs, the run's agent rows of llm_calls) into steps for the review page:

1. the rules: the floor and the flag codes;
2. each tool call and each model call, in the order they ran;
3. each reference the proposal cited that no tool returned ("refused");
4. the decision: the agent's action, the stop reason and the final action.

What never leaves this module: the model and provider names (DESIGN.md: no model names in
the UI), the prompt, the invoice text, the agent's prose and the raw tool outputs. Tool
inputs and results are summarised in our own words from the structured outputs; the only
model-written text is the clause search query, bounded and stripped like all agent text.

Runs recorded before #70 have no tool timings: their tool steps carry `ms: None` and sit
after the first model call, in the order the tools returned them.
"""

from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import Connection, text

from app.agent.text import plain_text
from app.llm.types import Limits

AGENT_PURPOSE = "agent"
# Providers whose agent calls run on a free tier (phase 2): their calls cost $0.
FREE_PROVIDERS = frozenset({"gemini", "groq"})
QUERY_SHOWN_MAX = 80


class RulesStep(BaseModel):
    kind: Literal["rules"] = "rules"
    floor: str
    flags: list[str]


class ToolStep(BaseModel):
    kind: Literal["tool"] = "tool"
    tool: str
    input: str
    result: str
    ref: str
    ms: int | None
    cited: bool


class ModelStep(BaseModel):
    kind: Literal["model"] = "model"
    purpose: str
    status: str
    input_tokens: int
    output_tokens: int
    ms: int | None


class RefusedStep(BaseModel):
    kind: Literal["refused"] = "refused"
    ref: str


class DecisionStep(BaseModel):
    kind: Literal["decision"] = "decision"
    rule_floor: str
    # The model's own action before vetting; None when it never proposed one.
    proposed_action: str | None
    agent_action: str | None
    final_action: str | None
    stop_reason: str | None


Step = Annotated[
    RulesStep | ToolStep | ModelStep | RefusedStep | DecisionStep, Field(discriminator="kind")
]


class TraceTotals(BaseModel):
    tool_calls: int
    max_tool_calls: int
    ms: int
    input_tokens: int
    output_tokens: int
    # 0.0 when every model call ran on a free tier; None when one did not (unknown here).
    cost_usd: float | None


class Trace(BaseModel):
    invoice_id: UUID
    proposal_id: UUID
    agent_ran: bool
    # Why the agent did not run ("no_flags"), None when it ran.
    skipped: str | None
    steps: list[Step]
    totals: TraceTotals


@dataclass(frozen=True)
class ModelCall:
    """One llm_calls row of the run's agent loop, as the trace needs it."""

    purpose: str
    provider: str
    status: str
    input_tokens: int
    output_tokens: int
    latency_ms: int | None
    created_at: datetime


# --- tool summaries: our words, from the structured outputs ------------------------------------

_INPUTS = {
    "get_vendor": "The invoice's vendor in master data",
    "get_purchase_order": "The purchase order printed on the invoice",
    "find_similar_invoices": "Earlier invoices of the same vendor",
    "check_vat": "The invoice's VAT rate and totals",
}

_IBAN_STATUS = {
    "current": "is the vendor's current account",
    "past_account": "is a past account of the vendor",
    "never_seen": "was never seen for this vendor",
    "not_printed": "is not printed",
}


def _plural(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


def tool_input(tool: str, arguments: Mapping[str, Any]) -> str:
    if tool == "search_contract_clauses":
        query = plain_text(" ".join(str(arguments.get("query") or "").split()), QUERY_SHOWN_MAX)
        return f"Contract clauses matching “{query}”" if query else "Contract clauses"
    return _INPUTS.get(tool, "The invoice under review")


def _vendor_result(out: Mapping[str, Any]) -> str:
    if not out.get("found"):
        return "Vendor not found in master data"
    vendor = out.get("vendor") or {}
    status = _IBAN_STATUS.get(str(out.get("invoice_iban_status")), "has an unknown status")
    accounts = _plural(len(out.get("bank_accounts") or []), "bank account")
    return f"Vendor {vendor.get('id', '?')}, {accounts}; the invoice's IBAN {status}"


def _po_result(out: Mapping[str, Any]) -> str:
    if not out.get("found"):
        if out.get("reason") == "no_po_number":
            return "No purchase order number on the invoice"
        return "The purchase order number on the invoice is not in master data"
    if not out.get("belongs_to_invoice_vendor"):
        return f"{out.get('id', '?')} exists but belongs to another vendor"
    billed = _plural(len(out.get("billed_invoice_ids") or []), "earlier invoice")
    remaining = f"{out.get('remaining_net')} {out.get('currency') or ''}".strip()
    return f"{out.get('id', '?')}: {billed} billed on it, remaining net {remaining}"


def _similar_result(out: Mapping[str, Any]) -> str:
    if not out.get("vendor_known"):
        return "Vendor unknown, nothing to compare"
    if not out.get("invoice_number_known"):
        return "No invoice number to compare"
    candidates = out.get("candidates") or []
    if not candidates:
        return "No possible duplicate"
    matches = sorted({str(c.get("match")) for c in candidates if c.get("match")})
    how = f" ({', '.join(matches)})" if matches else ""
    return f"{_plural(len(candidates), 'possible duplicate')}{how}"


def _vat_result(out: Mapping[str, Any]) -> str:
    codes = [str(f.get("code")) for f in out.get("findings") or [] if f.get("code")]
    rate = out.get("expected_rate_pct")
    expected = f"; expected rate {rate}%" if rate is not None else ""
    if not codes:
        return f"VAT and totals add up{expected}"
    return f"Findings: {', '.join(codes)}{expected}"


def _clauses_result(out: Mapping[str, Any]) -> str:
    if not out.get("vendor_known"):
        return "Vendor unknown, no contract to search"
    clauses = out.get("clauses") or []
    if not clauses:
        return "No matching clause"
    ids = ", ".join(f"{c.get('contract_id')}/{c.get('clause_no')}" for c in clauses)
    return f"{_plural(len(clauses), 'clause')}: {ids}"


_RESULTS = {
    "get_vendor": _vendor_result,
    "get_purchase_order": _po_result,
    "find_similar_invoices": _similar_result,
    "check_vat": _vat_result,
    "search_contract_clauses": _clauses_result,
}


def tool_result(tool: str, output: Mapping[str, Any]) -> str:
    summarise = _RESULTS.get(tool)
    return summarise(output) if summarise is not None else "Result recorded"


# --- the steps ----------------------------------------------------------------------------------


def _parse_time(value: Any) -> datetime | None:
    if not isinstance(value, str):
        return None
    try:
        return datetime.fromisoformat(value)
    except ValueError:
        return None


def _ordered(
    tools: Sequence[tuple[datetime | None, ToolStep]], models: Sequence[tuple[datetime, ModelStep]]
) -> list[ToolStep | ModelStep]:
    """Tool and model calls in the order they ran; untimed tools (runs before #70) go after
    the first model call, in their own order."""
    if all(at is not None for at, _ in tools):
        timed: list[tuple[datetime, int, ToolStep | ModelStep]] = [
            (at, 0, step) for at, step in models
        ]
        timed += [(at, 1, step) for at, step in tools if at is not None]
        # Stable: a model call and a tool call at the same instant keep model first.
        return [step for _, _, step in sorted(timed, key=lambda item: (item[0], item[1]))]
    ordered_models = [step for _, step in sorted(models, key=lambda item: item[0])]
    head, tail = ordered_models[:1], ordered_models[1:]
    return [*head, *(step for _, step in tools), *tail]


def build_trace(
    invoice_id: UUID,
    proposal_id: UUID,
    rules: Mapping[str, Any],
    agent: Mapping[str, Any] | None,
    final_action: str | None,
    calls: Sequence[ModelCall],
    max_tool_calls: int | None = None,
) -> Trace:
    """The trace of one run from its stored stage outputs and its agent llm_calls rows."""
    agent = agent or {}
    limit = max_tool_calls if max_tool_calls is not None else Limits().max_tool_calls
    floor = str(rules.get("rule_floor"))
    steps: list[Step] = [RulesStep(floor=floor, flags=[str(c) for c in rules.get("flags") or []])]
    agent_ran = agent.get("action") is not None or bool(agent.get("stop_reason"))

    cited = set(agent.get("evidence_refs") or [])
    tools: list[tuple[datetime | None, ToolStep]] = []
    for entry in agent.get("evidence") or []:
        tool = str(entry.get("tool"))
        ms = entry.get("ms")
        tools.append(
            (
                _parse_time(entry.get("started_at")),
                ToolStep(
                    tool=tool,
                    input=tool_input(tool, entry.get("arguments") or {}),
                    result=tool_result(tool, entry.get("output") or {}),
                    ref=str(entry.get("ref")),
                    ms=ms if isinstance(ms, int) else None,
                    cited=entry.get("ref") in cited,
                ),
            )
        )
    agent_calls = [c for c in calls if c.purpose == AGENT_PURPOSE] if agent_ran else []
    models = [
        (
            c.created_at,
            ModelStep(
                purpose=c.purpose,
                status=c.status,
                input_tokens=c.input_tokens,
                output_tokens=c.output_tokens,
                ms=c.latency_ms,
            ),
        )
        for c in agent_calls
    ]
    steps += _ordered(tools, models)
    steps += [RefusedStep(ref=str(ref)) for ref in agent.get("forged_refs") or []]
    steps.append(
        DecisionStep(
            rule_floor=floor,
            proposed_action=agent.get("proposed_action"),
            agent_action=agent.get("action"),
            final_action=final_action,
            stop_reason=agent.get("stop_reason") if agent_ran else None,
        )
    )

    timed = [s.ms for s in steps if isinstance(s, ToolStep | ModelStep) and s.ms is not None]
    providers = {c.provider for c in agent_calls}
    totals = TraceTotals(
        tool_calls=len(agent.get("tool_calls") or []),
        max_tool_calls=limit,
        ms=sum(timed),
        input_tokens=sum(c.input_tokens for c in agent_calls),
        output_tokens=sum(c.output_tokens for c in agent_calls),
        cost_usd=0.0 if providers <= FREE_PROVIDERS else None,
    )
    return Trace(
        invoice_id=invoice_id,
        proposal_id=proposal_id,
        agent_ran=agent_ran,
        skipped=None if agent_ran else agent.get("skipped"),
        steps=steps,
        totals=totals,
    )


# --- loading --------------------------------------------------------------------------------------


class TraceNotReady(Exception):
    """The invoice exists but its newest run has not finished the agent stage yet."""


def load_trace(conn: Connection, invoice_id: UUID) -> Trace | None:
    """The trace of the invoice's newest proposal; None for an unknown invoice."""
    with conn.begin():
        exists = conn.execute(
            text("SELECT 1 FROM invoices WHERE id = :id"), {"id": invoice_id}
        ).scalar_one_or_none()
        if exists is None:
            return None
        proposal = conn.execute(
            text(
                "SELECT id, run_id, final_action FROM proposals WHERE invoice_id = :id "
                "ORDER BY created_at DESC, id DESC LIMIT 1"
            ),
            {"id": invoice_id},
        ).one_or_none()
        if proposal is None:
            raise TraceNotReady
        outputs: dict[str, Any] | None = conn.execute(
            text(
                "SELECT stage_outputs FROM jobs WHERE invoice_id = :invoice_id "
                "AND stage_outputs -> 'rules' ->> 'proposal_id' = :proposal_id "
                "ORDER BY created_at DESC, id DESC LIMIT 1"
            ),
            {"invoice_id": invoice_id, "proposal_id": str(proposal.id)},
        ).scalar_one_or_none()
        if not outputs or "agent" not in outputs or "rules" not in outputs:
            raise TraceNotReady
        # The run's window scopes the invoice's agent calls to this run (a reprocess
        # starts a new run): from its start to its end, or to now while unfinished.
        rows = conn.execute(
            text(
                "SELECT c.purpose, c.provider, c.status, c.input_tokens, c.output_tokens, "
                "c.latency_ms, c.created_at FROM llm_calls c "
                "JOIN processing_runs r ON r.id = :run_id "
                "WHERE c.invoice_id = :invoice_id AND c.purpose = :purpose "
                "AND c.created_at >= r.started_at "
                "AND (r.finished_at IS NULL OR c.created_at <= r.finished_at) "
                "ORDER BY c.created_at, c.id"
            ),
            {"run_id": proposal.run_id, "invoice_id": invoice_id, "purpose": AGENT_PURPOSE},
        ).all()
    calls = [
        ModelCall(
            purpose=r.purpose,
            provider=r.provider,
            status=r.status,
            input_tokens=r.input_tokens,
            output_tokens=r.output_tokens,
            latency_ms=r.latency_ms,
            created_at=r.created_at,
        )
        for r in rows
    ]
    return build_trace(
        invoice_id,
        proposal.id,
        outputs["rules"],
        outputs["agent"],
        proposal.final_action,
        calls,
    )
