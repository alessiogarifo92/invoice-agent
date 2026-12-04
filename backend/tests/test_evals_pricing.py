"""List prices for the model comparison (#73)."""

from datetime import date

from app.evals import pricing


def test_the_price_in_force_follows_the_date() -> None:
    before = pricing.price_on("gemini-3.6-flash", date(2026, 12, 31))
    after = pricing.price_on("gemini-3.6-flash", date(2027, 1, 1))
    assert before is not None and (before.input_per_m, before.output_per_m) == (0.75, 3.75)
    assert after is not None and (after.input_per_m, after.output_per_m) == (1.50, 7.50)


def test_an_unknown_model_or_a_date_before_any_price_has_none() -> None:
    assert pricing.price_on("no-such-model", date(2026, 12, 4)) is None
    assert pricing.price_on("gemini-3.6-flash", date(2025, 12, 31)) is None


def test_estimate_sums_every_model_of_the_case() -> None:
    tokens = {"gemini-3.5-flash-lite": (1_000_000, 0), "gemini-3.6-flash": (0, 1_000_000)}
    assert pricing.estimate_usd(tokens, date(2026, 12, 4)) == 0.30 + 3.75


def test_estimate_of_a_small_case_keeps_its_digits() -> None:
    assert pricing.estimate_usd({"openai/gpt-oss-120b": (3000, 500)}, date(2026, 12, 4)) == round(
        (3000 * 0.33 + 500 * 0.71) / 1e6, 6
    )


def test_one_unpriced_model_makes_the_whole_estimate_unknown() -> None:
    tokens = {"gemini-3.6-flash": (10, 10), "no-such-model": (10, 10)}
    assert pricing.estimate_usd(tokens, date(2026, 12, 4)) is None


def test_no_calls_cost_nothing() -> None:
    assert pricing.estimate_usd({}, date(2026, 12, 4)) == 0.0
