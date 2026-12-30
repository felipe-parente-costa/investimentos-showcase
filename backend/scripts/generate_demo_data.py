"""Generate a fully synthetic demo portfolio and load it through the API.

Every transaction produced here is fictional. The tickers are real, liquid
symbols and a trade is priced at the public market close of its day (so the
demo's returns are ones the market did offer), but which assets are held,
how much, and when each was bought or sold are random draws from a fixed
seed: they do not describe any real account.

The closes come from demo_prices.json, a small file with one session per
week, so a run needs no network and always yields the same portfolio.
refresh_demo_prices.py rebuilds it when the period is extended.

Usage:
    uv run python scripts/generate_demo_data.py --dry-run
    uv run python scripts/generate_demo_data.py --api-url http://localhost:8001

The target API must be a fresh database: the script POSTs manual
transactions and never deletes anything.
"""

from __future__ import annotations

import argparse
import json
import random
from dataclasses import dataclass
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from pathlib import Path

import httpx

PERIOD_START = date(2023, 8, 1)
PERIOD_END = date(2026, 12, 18)
US_START = date(2024, 8, 1)  # US/crypto sleeve starts later, like a real account
CRYPTO_START = date(2024, 10, 1)
PRICES_FILE = Path(__file__).with_name("demo_prices.json")


@dataclass(frozen=True)
class AssetSpec:
    """One asset of the universe. `ticket` is the range, in the transaction
    currency, a single purchase is drawn from. `income` is what one payment
    is worth as a fraction of the price: a made-up rate, not the paper's."""

    ticker: str
    asset_class: str
    market: str
    currency: str
    name: str
    ticket: tuple[int, int]
    quantum: Decimal  # quantity granularity (1 = whole shares)
    income: Decimal = Decimal(0)
    price_places: int = 2
    indexer: str | None = None


def _spec(t, cls, mkt, cur, name, ticket, quantum="1", income="0", places=2, indexer=None):
    return AssetSpec(
        t, cls, mkt, cur, name, ticket, Decimal(quantum), Decimal(income), places, indexer
    )


def _stock(t, name, income):
    return _spec(t, "stock", "br", "BRL", name, (350, 1100), income=income)


def _fii(t, name, income):
    return _spec(t, "fii", "br", "BRL", name, (500, 1300), income=income)


def _bond(t, indexer, ticket):
    return _spec(t, "fixed_income", "br", "BRL", t, ticket, quantum="0.01", indexer=indexer)


# Submitted as "stock" on purpose: ASSET_CLASS_OVERRIDES reclassifies the
# ETFs at read time, which is exactly the mechanism the demo showcases.
def _us(t, name, income, ticket=(90, 420)):
    return _spec(t, "stock", "us", "USD", name, ticket, quantum="0.01", income=income)


def _coin(t, name, quantum, places=2):
    return _spec(t, "crypto", "crypto", "BRL", name, (500, 1700), quantum=quantum, places=places)


BR_STOCKS = [
    _stock("HYPE3", "Hypera ON", "0.019"),
    _stock("RENT3", "Localiza ON", "0.016"),
    _stock("TOTS3", "Totvs ON", "0.009"),
    _stock("B3SA3", "B3 ON", "0.021"),
    _stock("RAIL3", "Rumo ON", "0.011"),
    _stock("EQTL3", "Equatorial ON", "0.017"),
    _stock("PRIO3", "PetroRio ON", "0.006"),
]
# Bought for a while, then sold in full: a closed position, which the search
# finds and the realized result keeps.
CLOSED_STOCK = _stock("UGPA3", "Ultrapar ON", "0.018")
CLOSED_ON = date(2026, 3, 2)

FIIS = [
    _fii("KNRI11", "Kinea Renda Imobiliária FII", "0.0066"),
    _fii("XPML11", "XP Malls FII", "0.0088"),
    _fii("BTLG11", "BTG Logística FII", "0.0077"),
    _fii("HGCR11", "Pátria Recebíveis FII", "0.0099"),
    _fii("HGRU11", "Pátria Renda Urbana FII", "0.0074"),
]

BONDS = [
    _bond("Tesouro Selic 2029", "selic", (2200, 5200)),
    _bond("Tesouro IPCA+ 2035", "ipca", (1500, 3800)),
    _bond("Tesouro Prefixado 2031", "prefixado", (900, 2400)),
]
CDB = _bond("CDB Banco Demo 110% CDI", "selic", (4000, 9000))

US_STOCKS = [
    _us("V", "Visa Inc", "0.0018"),
    _us("PEP", "PepsiCo Inc", "0.0092"),
    _us("PG", "Procter & Gamble Co", "0.0063"),
    _us("ORCL", "Oracle Corp", "0.0022"),
]
US_ETFS = [
    _us("QQQ", "Invesco QQQ Trust", "0.0013", (150, 520)),
    _us("VTI", "Vanguard Total Stock Market ETF", "0.0031", (180, 620)),
]

CRYPTO = [
    _coin("SOL", "Solana", "0.0001"),
    _coin("ADA", "Cardano", "0.1", places=4),
    _coin("XRP", "XRP", "0.1", places=4),
]

UNIVERSE = [*BR_STOCKS, CLOSED_STOCK, *FIIS, *BONDS, *US_STOCKS, *US_ETFS, *CRYPTO]

BR_BROKER = "Corretora Demo"
US_BROKER = "Broker Demo International"
EXCHANGE = "Exchange Demo"


# --------------------------------------------------------------------------
# Prices: public closes, one session per week.
# --------------------------------------------------------------------------


class Prices:
    def __init__(self, closes: dict[str, dict[str, str]]) -> None:
        self._closes = {
            ticker: {date.fromisoformat(day): Decimal(close) for day, close in series.items()}
            for ticker, series in closes.items()
        }

    def sessions(self, ticker: str, month: date) -> list[date]:
        return [d for d in self._closes[ticker] if (d.year, d.month) == (month.year, month.month)
                and d <= PERIOD_END]

    def close(self, ticker: str, day: date) -> Decimal | None:
        """The last close known on that day."""
        known = [d for d in self._closes[ticker] if d <= day]
        return self._closes[ticker][max(known)] if known else None


def quantize_qty(spec: AssetSpec, raw: Decimal) -> Decimal:
    q = (raw / spec.quantum).to_integral_value(ROUND_HALF_UP) * spec.quantum
    return max(q, spec.quantum)


def month_starts(start: date, end: date) -> list[date]:
    out, cur = [], date(start.year, start.month, 1)
    while cur <= end:
        out.append(cur)
        cur = date(cur.year + (cur.month == 12), cur.month % 12 + 1, 1)
    return out


def payment_day(rng: random.Random, month: date) -> date:
    day = month + timedelta(days=rng.randint(9, 16))
    while day.weekday() >= 5:
        day += timedelta(days=1)
    return day


# --------------------------------------------------------------------------
# Portfolio simulation
# --------------------------------------------------------------------------


def build_transactions(seed: int, prices: Prices) -> list[dict]:
    rng = random.Random(seed)
    txs: list[dict] = []
    moves: dict[str, list[tuple[date, Decimal]]] = {}

    def held(ticker: str, day: date) -> Decimal:
        return sum((q for d, q in moves.get(ticker, []) if d <= day), Decimal(0))

    def emit(spec: AssetSpec, day: date, op: str, qty: Decimal, price: Decimal,
             institution: str = BR_BROKER, **extra) -> None:
        txs.append({
            "date": day.isoformat(),
            "ticker": spec.ticker,
            "asset_name": spec.name,
            "asset_class": spec.asset_class,
            "market": spec.market,
            "institution": institution,
            "indexer": spec.indexer,
            "currency": spec.currency,
            "operation": op,
            "quantity": str(qty),
            "unit_price": str(price),
            "fees": "0",
            "notes": "synthetic demo data",
            **extra,
        })

    def trade_price(spec: AssetSpec, day: date) -> Decimal:
        # Within 0.8% of the close: nobody trades exactly at it.
        slip = Decimal(str(round(rng.uniform(0.992, 1.008), 5)))
        close = prices.close(spec.ticker, day)
        return (close * slip).quantize(Decimal(10) ** -spec.price_places, ROUND_HALF_UP)

    def buy(spec: AssetSpec, month: date, **extra) -> None:
        sessions = prices.sessions(spec.ticker, month)
        if not sessions:
            return
        day = rng.choice(sessions)
        price = trade_price(spec, day)
        qty = quantize_qty(spec, Decimal(rng.randint(*spec.ticket)) / price)
        emit(spec, day, "buy", qty, price, **extra)
        moves.setdefault(spec.ticker, []).append((day, qty))

    def sell(spec: AssetSpec, day: date, qty: Decimal) -> None:
        emit(spec, day, "sell", qty, trade_price(spec, day))
        moves[spec.ticker].append((day, -qty))

    def pay(spec: AssetSpec, month: date, op: str, institution: str = BR_BROKER) -> None:
        day = payment_day(rng, month)
        qty = held(spec.ticker, month)  # held before the month, as an ex-date asks
        close = prices.close(spec.ticker, month)
        if day > PERIOD_END or not qty or close is None:
            return
        rate = spec.income * Decimal(str(round(rng.uniform(0.9, 1.12), 4)))
        emit(spec, day, op, qty, (close * rate).quantize(Decimal("0.0001")), institution)

    # ---- B3 stocks: two or three purchases a month, a partial sale now and then.
    for month in month_starts(PERIOD_START, PERIOD_END):
        for spec in rng.sample(BR_STOCKS, rng.randint(2, 3)):
            buy(spec, month)
        if month < date(2025, 6, 1) and month.month % 4 == 0:
            buy(CLOSED_STOCK, month)
        if rng.random() < 0.3:
            candidates = [s for s in BR_STOCKS if held(s.ticker, month) > 60]
            if candidates:
                spec = rng.choice(candidates)
                day = rng.choice(prices.sessions(spec.ticker, month))
                sell(spec, day, held(spec.ticker, month) // 3)
    last = max(d for d in prices.sessions(CLOSED_STOCK.ticker, CLOSED_ON))
    sell(CLOSED_STOCK, last, held(CLOSED_STOCK.ticker, last))

    # ---- Stock income: dividend or JCP twice a year, spread over the months.
    for i, spec in enumerate([*BR_STOCKS, CLOSED_STOCK]):
        for month in month_starts(PERIOD_START, PERIOD_END)[2 + i % 6 :: 6]:
            pay(spec, month, rng.choice(["dividend", "jcp"]))

    # ---- FIIs: a purchase two months out of three, income every month.
    for i, month in enumerate(month_starts(PERIOD_START, PERIOD_END)):
        if i % 3 != 2:
            buy(FIIS[i % len(FIIS)] if i < 10 else rng.choice(FIIS), month)
        for spec in FIIS:
            pay(spec, month, "yield")

    # ---- Tesouro Direto: one purchase a month, rotating. CDB: two lumps.
    for i, month in enumerate(month_starts(PERIOD_START, PERIOD_END)):
        buy(BONDS[i % len(BONDS)], month)
    for month in (date(2024, 2, 1), date(2025, 9, 1)):
        emit(CDB, payment_day(rng, month), "buy", Decimal(rng.randint(*CDB.ticket)), Decimal(1))

    # ---- US sleeve (USD-native): one ETF and one or two stocks a month.
    for month in month_starts(US_START, PERIOD_END):
        for spec in [rng.choice(US_ETFS), *rng.sample(US_STOCKS, rng.randint(1, 2))]:
            buy(spec, month, institution=US_BROKER)
        if month.month % 3 == 0:
            for spec in [*US_STOCKS, *US_ETFS]:
                pay(spec, month, "dividend", US_BROKER)

    # ---- Crypto (BRL cost basis, on the exchange), then a cold-storage sweep.
    for i, month in enumerate(month_starts(CRYPTO_START, PERIOD_END)):
        if i < len(CRYPTO) or rng.random() < 0.7:
            spec = CRYPTO[i] if i < len(CRYPTO) else rng.choice(CRYPTO)
            buy(spec, month, institution=EXCHANGE, custody="binance")
    sol = CRYPTO[0]
    sweep_day = date(2026, 3, 10)
    emit(sol, sweep_day, "custody_transfer",
         quantize_qty(sol, held("SOL", sweep_day) * Decimal("0.6")), Decimal(0), EXCHANGE,
         custody_from="binance", custody_to="cold_wallet",
         notes="synthetic demo data: cold storage sweep")

    txs.sort(key=lambda t: t["date"])
    return txs


# --------------------------------------------------------------------------
# CLI
# --------------------------------------------------------------------------


# Planning layer: allocation targets, per-asset targets and alert rules.
# Synthetic like the rest — round numbers chosen for the demo, sized from the
# demo book itself at load time, never from any real account.
DEMO_TARGETS = {"br_stocks": "0.16", "fii": "0.08", "rf": "0.36", "us": "0.36", "crypto": "0.04"}
DEMO_ASSET_TARGET_BUCKET = "fii"  # equal weights across the FIIs held
DEMO_DRIFT_PP = "4"  # alert when a segment drifts 4 points from its target
# (ticker, direction, factor over the price at load time)
DEMO_PRICE_RULES = (("V", "above", "1.10"), ("RENT3", "below", "1.05"))


DEMO_CASH_BRL = "4820.50"
DEMO_CASH_USD = "735.40"


def seed_cash(client) -> None:
    """Made-up balances: the BRL one typed, the USD one from a one-line
    account statement, the two ways the app takes them."""
    day = f"{date.today():%d/%m/%Y}"
    statement = (
        "Data transação,Data liquidação,Descrição,Valor\n"
        f"{day},{day},Câmbio de real para dólar,{DEMO_CASH_USD}\n"
    )
    for resp in (
        client.put("/imports/cash", json={"amount": DEMO_CASH_BRL}),
        client.post("/imports/avenue", files={"file": ("demo.csv", statement.encode())}),
    ):
        if resp.status_code >= 400:
            raise SystemExit(f"cash -> {resp.status_code}: {resp.text[:200]}")


def seed_planning(client) -> None:
    """Load the planning layer through the API (any client with httpx's
    get/put/post: an httpx.Client against a demo backend, or FastAPI's
    TestClient in process)."""
    def ok(resp, what: str):
        if resp.status_code >= 400:
            raise SystemExit(f"{what} -> {resp.status_code}: {resp.text[:200]}")
        return resp.json()

    allocation = ok(client.put("/portfolio/allocation/targets", json={"targets": DEMO_TARGETS}),
                    "targets")
    bucket = next(b for b in allocation["buckets"] if b["key"] == DEMO_ASSET_TARGET_BUCKET)
    tickers = sorted(a["ticker"] for a in bucket.get("assets", []))
    if tickers:
        share = (Decimal(1) / len(tickers)).quantize(Decimal("0.0001"))
        targets = {t: str(share) for t in tickers[:-1]}
        targets[tickers[-1]] = str(Decimal(1) - share * (len(tickers) - 1))
        ok(client.put("/portfolio/allocation/asset-targets",
                      json={"bucket": DEMO_ASSET_TARGET_BUCKET, "targets": targets}),
           "asset targets")
    ok(client.put("/alerts/rules/allocation", json={"threshold_pp": DEMO_DRIFT_PP}), "drift rule")
    prices = {p["ticker"]: p["quote_price"] for p in ok(client.get("/portfolio"), "portfolio")["positions"]
              if p.get("quote_price")}
    for ticker, direction, factor in DEMO_PRICE_RULES:
        if ticker not in prices:
            print(f"  skip price rule: {ticker} not priced in the demo book")
            continue
        threshold = (Decimal(str(prices[ticker])) * Decimal(factor)).quantize(Decimal("0.01"))
        ok(client.post("/alerts/rules/price",
                       json={"ticker": ticker, "direction": direction, "threshold": str(threshold)}),
           f"price rule {ticker}")
    ok(client.post("/alerts/evaluate", json={}), "evaluate alerts")
    print(f"planning: {len(DEMO_TARGETS)} segment targets, {len(tickers)} asset targets "
          f"in {DEMO_ASSET_TARGET_BUCKET}, drift {DEMO_DRIFT_PP} pp, "
          f"{len(DEMO_PRICE_RULES)} price rules")


def main() -> None:
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument("--api-url", default="http://localhost:8001")
    parser.add_argument("--seed", type=int, default=42)
    parser.add_argument("--dry-run", action="store_true",
                        help="print a summary and a sample instead of POSTing")
    parser.add_argument("--planning-only", action="store_true",
                        help="only load targets and alert rules into an existing demo")
    args = parser.parse_args()

    if args.planning_only:
        with httpx.Client(base_url=args.api_url, timeout=60) as client:
            seed_planning(client)
        return

    txs = build_transactions(args.seed, Prices(json.loads(PRICES_FILE.read_text())))

    by_class: dict[str, int] = {}
    by_op: dict[str, int] = {}
    for t in txs:
        by_class[t["asset_class"]] = by_class.get(t["asset_class"], 0) + 1
        by_op[t["operation"]] = by_op.get(t["operation"], 0) + 1
    print(f"{len(txs)} synthetic transactions "
          f"({txs[0]['date']} .. {txs[-1]['date']})")
    print(f"  by class: {by_class}")
    print(f"  by operation: {by_op}")

    if args.dry_run:
        print("\nSample (first 12):")
        for t in txs[:12]:
            print(f"  {t['date']}  {t['operation']:<16} {t['ticker']:<26} "
                  f"qty={t['quantity']:<12} @ {t['unit_price']} {t['currency']}")
        return

    ok = 0
    with httpx.Client(base_url=args.api_url, timeout=30) as client:
        for t in txs:
            resp = client.post("/transactions", json=t)
            if resp.status_code == 201:
                ok += 1
            else:
                print(f"  FAILED {resp.status_code}: {t['date']} {t['ticker']} "
                      f"{t['operation']} -> {resp.text[:200]}")
        seed_cash(client)
        seed_planning(client)
    print(f"loaded {ok}/{len(txs)} transactions into {args.api_url}")


if __name__ == "__main__":
    main()
