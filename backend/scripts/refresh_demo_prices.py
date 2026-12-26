"""Rebuild demo_prices.json: public closes for the demo's tickers, one
session per week, read through the app's own history service (which caches
them in the database it runs on).

Usage (from backend/, with the demo database):
    APP_DATABASE_URL="sqlite:///$PWD/demo.db" APP_SCHEDULER_ENABLED=false \\
    .venv/bin/python scripts/refresh_demo_prices.py
"""

import json
import random
import sys
from datetime import date, timedelta
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parent))
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

from generate_demo_data import PERIOD_END, PERIOD_START, PRICES_FILE, UNIVERSE  # noqa: E402

from app.core.db import SessionLocal  # noqa: E402
from app.models.enums import Market  # noqa: E402
from app.services.history import TREASURY_FETCHER, get_daily_closes  # noqa: E402


def main() -> None:
    rng = random.Random(7)
    monday = PERIOD_START - timedelta(days=PERIOD_START.weekday())
    chosen: list[date] = []
    while monday <= PERIOD_END:
        chosen.append(monday + timedelta(days=rng.randrange(5)))
        monday += timedelta(days=7)

    out: dict[str, dict[str, str]] = {}
    with SessionLocal() as db:
        for spec in UNIVERSE:
            bond = spec.asset_class == "fixed_income"
            closes = get_daily_closes(
                db, spec.ticker, None if bond else Market(spec.market), PERIOD_START, PERIOD_END,
                **({"fetcher": TREASURY_FETCHER, "currency": "BRL", "source": "tesouro-history"}
                   if bond else {}),
            )
            places = max(spec.price_places, 2)
            # A holiday has no close: that week is simply skipped.
            out[spec.ticker] = {
                d.isoformat(): f"{closes[d]:.{places}f}" for d in chosen if d in closes
            }
            print(f"{spec.ticker:<26}{len(out[spec.ticker])} semanas")
    PRICES_FILE.write_text(json.dumps(out, ensure_ascii=False, indent=0) + "\n")


if __name__ == "__main__":
    main()
