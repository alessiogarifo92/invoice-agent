"""The in-memory ledger keeps the same rules as SqlLedger (the gateway tests rely on it)."""

from datetime import UTC, datetime, timedelta

from app.llm.ledger import InMemoryLedger

NOW = datetime(2026, 11, 14, 15, 30, tzinfo=UTC)


def test_a_later_write_with_an_earlier_reset_does_not_shorten_a_block() -> None:
    # #54: two workers hit the same quota; the shorter reset must not win.
    ledger = InMemoryLedger()
    ledger.set_exhausted_until("gemini", NOW + timedelta(hours=8), "gemini-3.6-flash")
    ledger.set_exhausted_until("gemini", NOW + timedelta(seconds=30), "gemini-3.6-flash")
    assert ledger.exhausted_until("gemini", "gemini-3.6-flash") == NOW + timedelta(hours=8)


def test_a_later_reset_extends_a_block() -> None:
    ledger = InMemoryLedger()
    ledger.set_exhausted_until("groq", NOW + timedelta(seconds=30))
    ledger.set_exhausted_until("groq", NOW + timedelta(hours=2))
    assert ledger.exhausted_until("groq") == NOW + timedelta(hours=2)


def test_scopes_do_not_mix() -> None:
    ledger = InMemoryLedger()
    ledger.set_exhausted_until("gemini", NOW + timedelta(hours=8))
    ledger.set_exhausted_until("gemini", NOW + timedelta(hours=1), "gemini-3.6-flash")
    assert ledger.exhausted_until("gemini", "gemini-3.6-flash") == NOW + timedelta(hours=1)
    assert ledger.exhausted_until("groq") is None
