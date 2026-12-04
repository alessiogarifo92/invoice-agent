"""List prices of the LLM models the evals run, to estimate what a case would cost (#73).

Every eval runs on a free tier and is billed $0; the estimate says what the same tokens would
cost on the provider's paid tier, so that models can be compared on cost as well as accuracy
and speed. Prices are USD per million tokens, standard (non-batch) tier, text input; output
includes thinking tokens. A model missing from the table has no estimate (None), never a
made-up zero.

Checked on 2026-12-04:
- Gemini: https://aistudio.google.com/docs/pricing (gemini-3.6-flash is discounted
  through 2026-12-31, hence two rows).
- Groq: https://console.groq.com/docs/models (Llama 3.3 70B is Enterprise-only, without a
  list price, so the Groq comparison runs the app's Groq agent model, gpt-oss-120b).
"""

from collections.abc import Mapping
from dataclasses import dataclass
from datetime import date


@dataclass(frozen=True)
class Price:
    valid_from: date
    input_per_m: float
    output_per_m: float


PRICES: Mapping[str, tuple[Price, ...]] = {
    "gemini-3.6-flash": (
        Price(date(2026, 1, 1), 0.75, 3.75),
        Price(date(2027, 1, 1), 1.50, 7.50),
    ),
    "gemini-3.5-flash-lite": (Price(date(2026, 1, 1), 0.30, 2.50),),
    "openai/gpt-oss-120b": (Price(date(2026, 1, 1), 0.33, 0.71),),
    "openai/gpt-oss-20b": (Price(date(2026, 1, 1), 0.17, 0.36),),
}


def price_on(model: str, on: date) -> Price | None:
    """The price in force on `on`: the latest row that started on or before it."""
    rows = [p for p in PRICES.get(model, ()) if p.valid_from <= on]
    return max(rows, key=lambda p: p.valid_from) if rows else None


def estimate_usd(
    tokens: Mapping[str, tuple[int, int]], on: date, *, digits: int = 6
) -> float | None:
    """Paid-tier cost of `tokens` ({model: (input, output)}); None when any model is unpriced."""
    total = 0.0
    for model, (input_tokens, output_tokens) in tokens.items():
        price = price_on(model, on)
        if price is None:
            return None
        total += (input_tokens * price.input_per_m + output_tokens * price.output_per_m) / 1e6
    return round(total, digits)
