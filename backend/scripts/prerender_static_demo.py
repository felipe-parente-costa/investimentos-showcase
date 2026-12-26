"""Freeze the demo API into static JSON for the published showcase.

The public showcase has no backend: it is the same React app reading files
instead of an API. That removes every write endpoint and every moving part
from the public surface (nothing to attack, nothing to keep running, no
cost) at the price of enumerating what the UI can ask for.

Two endpoints have a parameter space too large to enumerate (the returns
chart toggles segments and benchmarks independently; the transactions list
filters, sorts and paginates), so those are frozen as a superset and the
static client filters them in the browser. The planning screen takes typed
values, which have no closed list either: the demo offers a few fixed
choices instead (the DEMO_* and FRONTIER constants below). Everything else
is a small, closed list, written here, one asset page per ticker included.

Usage (from backend/, with the demo database):
    APP_DATABASE_URL="sqlite:///$PWD/demo.db" \
    APP_SCHEDULER_ENABLED=false \
    .venv/bin/python scripts/prerender_static_demo.py
"""

from __future__ import annotations

import json
import multiprocessing
import os
import re
import sys
from concurrent.futures import ProcessPoolExecutor
from datetime import date, datetime
from pathlib import Path
from typing import Any
from urllib.parse import parse_qsl, quote, urlsplit
from zoneinfo import ZoneInfo

if os.environ.get("APP_SCHEDULER_ENABLED", "").lower() not in {"false", "0", "no"}:
    sys.exit("refuse to run with the scheduler on: set APP_SCHEDULER_ENABLED=false")

# Runnable as `python scripts/...` from backend/, like the demo generator.
sys.path.insert(0, str(Path(__file__).resolve().parents[1]))

OUT = Path(__file__).resolve().parents[2] / "frontend" / "public" / "data"
WORKERS = 5

PERIODS = ("1M", "3M", "6M", "YTD", "1A", "2A", "MAX")
MAX_MONTHS = 120  # MAX_MONTHS in ContributionsChart.tsx
GRANULARITIES = ("daily", "weekly", "monthly")
SEGMENTS = "total,br,us,crypto,rf"
BENCHMARKS = "cdi,ibov,sp500,btc,ipca6,dolar5"

# DEMO_CONTRIBUTIONS in TargetAllocation.tsx (0 = nothing typed), formatted
# as the client sends them (toFixed(2)).
DEMO_CONTRIBUTIONS = ("0.00", "1000.00", "5000.00", "10000.00")
# DEMO_YEARS in ProjectionSection.tsx.
DEMO_YEARS = (5, 10, 20)
# The caps FrontierSection.tsx offers.
FRONTIER_CAPS = ("0.4", "0.6", "0.8", "1")

# The published page has no server to back up, so that check says nothing.
BACKUP_KEY = "backup"
BACKUP_TITLE = "Backup"


def slug(path: str, query: str = "") -> str:
    """Same rule the static client uses to find a file: path and sorted
    query, everything that is not alphanumeric collapsed to a dash."""
    raw = path.strip("/")
    if query:
        raw += "--" + "&".join(sorted(query.split("&")))
    return re.sub(r"[^A-Za-z0-9]+", "-", raw).strip("-") + ".json"


def months_for(period: str, today: date) -> int:
    """monthsFor in ContributionsChart.tsx."""
    if period == "MAX":
        return MAX_MONTHS
    if period == "YTD":
        return today.month
    return {"1M": 1, "3M": 3, "6M": 6, "1A": 12, "2A": 24}[period] + 1


def paths(client: Any, today: date) -> list[str]:
    tickers = [asset["ticker"] for asset in client.get("/portfolio/assets").json()]
    months = [item["year_month"] for item in client.get("/reports/monthly").json()["items"]]
    spans = {months_for(period, today) for period in PERIODS}
    # The browser's setMonth overflows into the next month when the day does
    # not exist there (31 May - 3 months = 3 March): one month less.
    spans |= {span - 1 for span in spans if span > 1} | {24}
    return [
        "/health",
        "/market",
        "/market/movers",
        "/alerts",
        "/alerts/rules",
        "/reports/monthly",
        "/reports/annual",
        "/portfolio",
        "/portfolio/assets",
        "/portfolio/usdbrl-market",
        "/portfolio/returns-summary",
        "/portfolio/income-calendar",
        "/portfolio/data-health",
        "/portfolio/dca",
        "/portfolio/projection",
        "/portfolio/frontier",
        *(f"/portfolio/allocation?contribution={c}" for c in DEMO_CONTRIBUTIONS),
        *(f"/portfolio/projection?years={y}&allocation={a}"
          for y in DEMO_YEARS for a in ("target", "current")),
        *(f"/portfolio/frontier?max_weight={w}" for w in FRONTIER_CAPS),
        *(f"/portfolio/history?granularity={g}" for g in GRANULARITIES),
        *(f"/portfolio/contributions?months={m}" for m in sorted(spans)),
        *(f"/reports/monthly/{m}" for m in months),
        *(f"/portfolio/asset?ticker={quote(t, safe='')}" for t in tickers),
        *(
            path
            for p in PERIODS
            for path in (
                f"/portfolio/attribution?period={p}",
                f"/portfolio/capm?period={p}",
                f"/portfolio/correlation?period={p}",
                *(f"/portfolio/correlation?period={p}&segment={s}" for s in ("br", "us", "crypto")),
                *(f"/portfolio/risk?period={p}&group_by={g}" for g in ("sector", "subsector")),
                # Superset: every segment and benchmark, narrowed in the browser.
                *(f"/portfolio/returns?segments={SEGMENTS}&benchmarks={BENCHMARKS}"
                  f"&period={p}&currency={c}" for c in ("BRL", "USD")),
            )
        ),
    ]


_client_memo: Any = None


def _client() -> Any:
    # Without `with`, so the app's lifespan (the scheduler) never starts.
    # One per process: the engine's shared market data stays warm in it.
    global _client_memo
    if _client_memo is None:
        from fastapi.testclient import TestClient

        from app.main import app

        _client_memo = TestClient(app)
    return _client_memo


def _get(path: str) -> Any:
    parts = urlsplit(path)
    response = _client().get(parts.path, params=dict(parse_qsl(parts.query)))
    if response.status_code != 200:
        raise RuntimeError(f"{path} answered {response.status_code}: {response.text[:200]}")
    return response.json()


def _without_backup_check(path: str, answer: Any) -> Any:
    if path == "/portfolio/data-health":
        answer["issues"] = [i for i in answer["issues"] if i["key"] != BACKUP_KEY]
        answer["warnings"] = sum(i["severity"] == "warning" for i in answer["issues"])
    if path == "/alerts":
        answer["items"] = [a for a in answer["items"] if a["title"] != BACKUP_TITLE]
        answer["unread"] = sum(a["seen_at"] is None for a in answer["items"])
    return answer


def _write(name: str, answer: Any) -> None:
    body = json.dumps(answer, ensure_ascii=False, separators=(",", ":"))
    (OUT / name).write_text(body, encoding="utf-8")


def freeze(path: str) -> str:
    """Values travel encoded; the file is named after the decoded ones, as
    the static client does (Tesouro and CDB tickers have spaces and "+")."""
    parts = urlsplit(path)
    name = slug(parts.path, "&".join(f"{k}={v}" for k, v in parse_qsl(parts.query)))
    _write(name, _without_backup_check(path, _get(path)))
    return name


def _warm() -> list[str]:
    """Fills every cache the answers write to (closes, sectors, rates), so
    the workers after it only read; and says what is to be frozen."""
    _get("/portfolio/risk?period=MAX&group_by=sector")
    _get("/portfolio/returns?segments=total,us,crypto&benchmarks=cdi,ibov,sp500,btc,ipca6,dolar5"
         "&period=MAX&currency=USD")
    _get("/portfolio/income-calendar")
    _get("/market")
    return paths(_client(), date.today())


def _transactions() -> None:
    """The whole ledger in one file: the client filters, sorts and pages it."""
    items: list[dict] = []
    while True:
        page = _get(f"/transactions?limit=200&offset={len(items)}")
        items += page["items"]
        if not page["items"] or len(items) >= page["total"]:
            break
    _write("transactions-all.json", {"items": items, "total": len(items)})


def _meta() -> None:
    """The banner needs dates the visitor can trust: when this bundle was
    built, and the last day the demo book has data for. Dated in São Paulo:
    a build finished at 22h here is still today, not tomorrow in UTC."""
    points = _get("/portfolio/history?granularity=daily")["points"]
    _write("meta.json", {
        "generated_at": datetime.now(ZoneInfo("America/Sao_Paulo")).date().isoformat(),
        "data_through": points[-1]["date"] if points else None,
        "positions": len(_get("/portfolio")["positions"]),
    })


def main() -> None:
    OUT.mkdir(parents=True, exist_ok=True)
    for stale in OUT.glob("*.json"):
        stale.unlink()
    with ProcessPoolExecutor(WORKERS, multiprocessing.get_context("spawn")) as pool:
        wanted = pool.submit(_warm).result()
        rest = [pool.submit(_transactions), pool.submit(_meta)]
        # The slow ones (risk) come last in the list: hand them out first.
        names = list(pool.map(freeze, reversed(wanted)))
        for job in rest:
            job.result()
    if len(set(names)) != len(names):
        raise SystemExit("two answers share a file name")
    size = sum(f.stat().st_size for f in OUT.glob("*.json"))
    print(f"{len(names) + 2} arquivos, {size / 1e6:.1f} MB em {OUT}")


if __name__ == "__main__":
    main()
