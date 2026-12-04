"""How the agent reached its proposal (#70): the steps of one case's newest run, in order.

`build_trace` is pure: it turns what the pipeline stored (the rules and agent stage outputs
in jobs.stage_outputs, the run's agent rows of llm_calls) into steps for the review page:

1. the rules: the floor and the flag codes;
2. each tool call and each model call, in the order they ran;
3. each reference the proposal cited that no tool returned ("refused");
4. the decision: the agent's action, the stop reason and the final action.

What never leaves this module: the model and provider names (DESIGN.md: no model names in
the UI), the prompt, the invoice text, the agent's prose, the raw tool outputs and anything
else the model wrote (the clause search query; a refused reference that is not in our own
`ev-<tag>-<n>` format is replaced by a fixed placeholder). Tool inputs and results are
summarised in our own words from the structured outputs.

Model calls are the run's agent llm_calls rows within the agent stage's own window
(`started_at`/`finished_at` in its output, worker clock), so an earlier job's or attempt's
loop never shows up next to this one's tools. A model call of a loop the gateway abandoned
for a fallback model inside that window does show: it was made and counted.

Runs recorded before #70 have no tool timings or stage window: their tool steps carry
`ms: None` and sit after the first model call, and their model calls are the agent rows
within the processing run's window (best effort).
"""

import re
from collections.abc import Mapping, Sequence
from dataclasses import dataclass
from datetime import datetime
from typing import Annotated, Any, Literal
from uuid import UUID

from pydantic import BaseModel, Field
from sqlalchemy import Connection, text

from app.llm.types import Limits

AGENT_PURPOSE = "agent"
# Providers whose agent calls run on a free tier (phase 2): their calls cost $0.
FREE_PROVIDERS = frozenset({"gemini", "groq"})
# The refs our tools issue (app.agent.tools): anything else a proposal cited is model text.
ISSUED_REF = re.compile(r"ev-[0-9a-z]{1,16}-[0-9]{1,6}")
UNKNOWN_REF = "(a reference in an unknown format)"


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
    # The search words are the model's (it read the invoice): never shown.
    "search_contract_clauses": "The contract clauses of the invoice's vendor",
}

_IBAN_STATUS = {
    "current": "is the vendor's current account",
    "past_account": "is a past account of the vendor",
    "never_seen": "was never seen for this vendor",
    "not_printed": "is not printed",
}


def _plural(n: int, word: str) -> str:
    return f"{n} {word}" if n == 1 else f"{n} {word}s"


def tool_input(tool: str) -> str:
    return _INPUTS.get(tool, "The invoice under review")


def refused_ref(ref: Any) -> str:
    """A refused ref as shown: ours verbatim, anything else (model text) as a placeholder."""
    return ref if isinstance(ref, str) and ISSUED_REF.fullmatch(ref) else UNKNOWN_REF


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
        parsed = datetime.fromisoformat(value)
    except ValueError:
        return None
    # A naive time cannot be compared with the ledger's aware ones: treat it as missing.
    return parsed if parsed.tzinfo is not None else None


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
    stored_limit = agent.get("max_tool_calls")
    limit = (
        max_tool_calls
        if max_tool_calls is not None
        else stored_limit
        if isinstance(stored_limit, int)
        else Limits().max_tool_calls
    )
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
                    input=tool_input(tool),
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
    steps += [RefusedStep(ref=refused_ref(ref)) for ref in agent.get("forged_refs") or []]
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
    """The invoice exists but no run of its newest proposal has finished yet."""


_CALLS = (
    "SELECT purpose, provider, status, input_tokens, output_tokens, latency_ms, created_at "
    "FROM llm_calls WHERE invoice_id = :invoice_id AND purpose = :purpose AND {window} "
    "ORDER BY created_at, id"
)
# The agent stage's own window (#70 onwards), on the worker clock like created_at.
_STAGE_WINDOW = (
    "created_at >= CAST(:since AS timestamptz) AND created_at <= CAST(:until AS timestamptz)"
)
# Runs before #70: the processing run's window (best effort; it spans every job of the run).
_RUN_WINDOW = (
    "created_at >= (SELECT started_at FROM processing_runs WHERE id = :run_id) "
    "AND created_at <= COALESCE((SELECT finished_at FROM processing_runs WHERE id = :run_id), "
    "now())"
)


def load_trace(conn: Connection, invoice_id: UUID) -> Trace | None:
    """The trace of the invoice's newest proposal, from the newest job that finished it;
    None for an unknown invoice."""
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
        # Only a job past the policy gate: before it, final_action still holds the floor.
        outputs: dict[str, Any] | None = conn.execute(
            text(
                "SELECT stage_outputs FROM jobs WHERE invoice_id = :invoice_id "
                "AND stage_outputs -> 'rules' ->> 'proposal_id' = :proposal_id "
                "AND stage_outputs -> 'agent' IS NOT NULL "
                "AND stage_outputs -> 'propose' IS NOT NULL "
                "ORDER BY created_at DESC, id DESC LIMIT 1"
            ),
            {"invoice_id": invoice_id, "proposal_id": str(proposal.id)},
        ).scalar_one_or_none()
        if not outputs:
            raise TraceNotReady
        agent = outputs["agent"]
        params: dict[str, Any] = {"invoice_id": invoice_id, "purpose": AGENT_PURPOSE}
        if agent.get("started_at") and agent.get("finished_at"):
            window = _STAGE_WINDOW
            params |= {"since": agent["started_at"], "until": agent["finished_at"]}
        else:
            window = _RUN_WINDOW
            params["run_id"] = proposal.run_id
        rows = conn.execute(text(_CALLS.format(window=window)), params).all()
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
        invoice_id, proposal.id, outputs["rules"], agent, proposal.final_action, calls
    )
