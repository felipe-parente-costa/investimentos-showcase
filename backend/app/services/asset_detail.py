"""One asset, end to end: the position, what it earned, and its path.

Everything comes from the same engines the rest of the app reads — the
position from compute_positions (custodies of the same ticker summed, as
the risk module does for concentration), the value, TWR and money-weighted
return from the patrimony engine run over this ticker's transactions alone.
Prices are the cached as-traded closes; nothing is fetched here beyond what
load_market_data already does for every screen.

Amounts are in the asset's own currency unless the name ends in _brl. The
returns (TWR, TIR, gain) are in BRL, FX included: that is what the position
did to the patrimony.

The daily path is on TODAY'S share basis. The stored closes are as-traded,
so a 1:2 split is a 50% cliff in them and every purchase before it sits at
twice the price of everything after; read against today's average price
that is a chart of the split, not of the asset. Prices, average price and
trades before each split are divided by its ratio (quantities multiplied),
which leaves every value — price x quantity — exactly as it was.

Trades are what the POSITION did, not what the ledger lists. The ledger
carries custody legs of share lending and the manual legs that cancel them
(a "buy" of N answered by a buy of -N, a 1-share pair at a few cents that
only carries a rounding). A day is a trade when the quantity held changed
through a priced buy or sell; legs that cancel within the day are not.
"""

from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.enums import AssetClass, Market, Operation
from app.models.quote import Quote
from app.models.transaction import Transaction
from app.services.adjustments import adjustment_ids, is_correction_leg
from app.services.assets import get_asset_meta
from app.services.benchmarks import benchmark_index_series
from app.services.history import (
    SplitStep,
    _holding_windows,
    compute_value_twr_and_flows,
    load_market_data,
    split_steps,
)
from app.services.irr import ReturnWindow, window_return
from app.services.portfolio import (
    Position,
    _apply,
    _engine_order,
    compute_positions,
    resolve_asset_class,
)
from app.services.quotes import get_quote

ZERO = Decimal("0")
CENTS = Decimal("0.01")
RATIO = Decimal("0.000001")
INCOME_OPS = (Operation.dividend, Operation.jcp, Operation.yield_)
# A closed position's chart runs a little past the exit, so the last sale
# is not glued to the right edge.
CLOSED_TAIL = timedelta(days=30)


@dataclass
class AssetPoint:
    date: date
    close: Decimal | None  # as-traded, asset currency; None before any close
    average_price: Decimal | None  # None while nothing is held
    quantity: Decimal
    value_brl: Decimal
    # Return since the purchase, income included, in BRL, and the index's
    # over the days the asset was held. Base 100; None on days not held.
    return_index: Decimal | None = None
    benchmark_index: Decimal | None = None


@dataclass
class AssetTrade:
    date: date
    side: str  # "buy" | "sell"
    quantity: Decimal  # net change in the quantity held, today's share basis
    price: Decimal  # average price of the day's fills, today's share basis


@dataclass
class AssetSplit:
    date: date  # the day the price moved to the new unit
    ratio: Decimal  # new quantity / old quantity


@dataclass
class AssetDetail:
    ticker: str
    asset_name: str | None
    asset_class: AssetClass
    market: Market
    currency: str
    institution: str | None
    sector: str | None
    is_open: bool
    first_date: date
    last_held: date | None  # None while the position is open
    quantity: Decimal
    average_price: Decimal
    total_cost: Decimal
    realized_pnl: Decimal
    income_total: Decimal
    income_12m: Decimal
    quote_price: Decimal | None
    quote_date: date | None
    market_value: Decimal | None
    unrealized_pnl: Decimal | None
    unrealized_pct: Decimal | None
    dy_12m_pct: Decimal | None  # trailing-12m income / market value
    yield_on_cost_pct: Decimal | None  # trailing-12m income / cost
    value_brl: Decimal  # engine value on the last day (official closes)
    weight_pct: Decimal | None  # of the whole portfolio, same engine and day
    returns: ReturnWindow | None
    # The stored closes came split-adjusted from the source (rows marked
    # "-adj": the as-traded conversion could not be verified), so trades
    # made before a later bonus or split sit away from the price line.
    price_adjusted_by_source: bool = False
    benchmark: str | None = None  # cdi | ibov | ifix | sp500 | btc
    points: list[AssetPoint] = field(default_factory=list)
    trades: list[AssetTrade] = field(default_factory=list)
    splits: list[AssetSplit] = field(default_factory=list)
    transactions: list[Transaction] = field(default_factory=list)
    adjustment_ids: set[str] = field(default_factory=set)


def _benchmark_of(ticker: str, market: Market, asset_class: AssetClass) -> str:
    """The index the asset is read against."""
    if asset_class is AssetClass.fixed_income:
        return "cdi"
    if market is Market.crypto:
        return "cdi" if ticker == "BTC" else "btc"
    if market is Market.us:
        return "sp500"
    return "ifix" if asset_class is AssetClass.fii else "ibov"


def _while_held(
    index: list[Decimal | None] | None, totals: list[Decimal]
) -> list[Decimal | None]:
    """The index compounded only over the days the asset was in the book,
    so an exit and a later return are not charged with the time away."""
    if index is None:
        return [None] * len(totals)
    level = Decimal("100")
    out: list[Decimal | None] = [level if totals[0] else None]
    for i in range(1, len(totals)):
        before, now = index[i - 1], index[i]
        if totals[i - 1] and before and now is not None:
            level *= now / before
        out.append(level if totals[i] and now is not None else None)
    return out


def build_asset_detail(db: Session, ticker: str) -> AssetDetail | None:
    everything = db.execute(select(Transaction)).scalars().all()
    own = sorted((t for t in everything if t.ticker == ticker), key=_engine_order)
    if not own:
        return None

    # Position: every custody of the ticker, summed.
    legs = [p for p in compute_positions(everything).positions.values() if p.ticker == ticker]
    quantity = sum((p.quantity for p in legs), ZERO)
    total_cost = sum((p.total_cost for p in legs), ZERO)
    head = max(legs, key=lambda p: p.quantity)
    asset_class = resolve_asset_class(ticker, own[0].asset_class)
    market, currency = own[0].market, own[0].currency

    data = load_market_data(db, everything)
    today = data.days[-1]
    first_date, last_day = _holding_windows(own, today)[ticker]
    is_open = quantity != 0
    last_held = None if is_open else last_day

    year_ago = today - timedelta(days=365)
    income_total = sum((t.total_value or ZERO for t in own if t.operation in INCOME_OPS), ZERO)
    income_12m = sum(
        (t.total_value or ZERO for t in own if t.operation in INCOME_OPS and t.date >= year_ago),
        ZERO,
    )

    quote = get_quote(db, ticker, market, asset_class, live=False) if is_open else None
    comparable = quote is not None and quote.currency == currency
    market_value = quantity * quote.price if comparable else None
    unrealized = market_value - total_cost if market_value is not None else None
    no_yield = asset_class is AssetClass.fixed_income

    totals, twr, flows = compute_value_twr_and_flows(own, data)
    portfolio_totals, _, _ = compute_value_twr_and_flows(everything, data)
    start = data.days.index(first_date)
    end = data.days.index(last_day) if not is_open else len(data.days) - 1
    returns = window_return(
        "max",
        data.days[start : end + 1],
        totals[start : end + 1],
        twr[start : end + 1],
        flows[start : end + 1],
        0,
    )

    chart_end = min(len(data.days) - 1, end + (0 if is_open else CLOSED_TAIL.days))
    closes = data.closes.get(ticker)
    steps = [step for step in split_steps(own, data) if step.found]
    state = _state_by_day(own, steps)
    points: list[AssetPoint] = []
    held_quantity, held_average = ZERO, None
    for index in range(start, chart_end + 1):
        day = data.days[index]
        if day in state:
            held_quantity, held_average = state[day]
        basis = _basis(day, steps)
        close = closes[index] if closes else None
        points.append(
            AssetPoint(
                date=day,
                close=close / basis if close is not None else None,
                average_price=held_average / basis if held_average is not None else None,
                quantity=held_quantity * basis,
                value_brl=_cents(totals[index]),
            )
        )

    benchmark = _benchmark_of(ticker, market, asset_class)
    series = benchmark_index_series(db, data.days, (benchmark,))[0].get(benchmark)
    held_index = _while_held(series, totals)
    for index, point in zip(range(start, chart_end + 1), points):
        if totals[index]:
            point.return_index = twr[index].quantize(RATIO)
            if held_index[index] is not None:
                point.benchmark_index = held_index[index].quantize(RATIO)

    meta = get_asset_meta(db, ticker, market, asset_class)
    return AssetDetail(
        ticker=ticker,
        asset_name=head.asset_name,
        asset_class=asset_class,
        market=market,
        currency=currency,
        institution=head.institution,
        sector=meta.sector,
        is_open=is_open,
        first_date=first_date,
        last_held=last_held,
        quantity=quantity,
        average_price=total_cost / quantity if quantity else ZERO,
        total_cost=_cents(total_cost),
        realized_pnl=_cents(sum((p.realized_pnl for p in legs), ZERO)),
        income_total=_cents(income_total),
        income_12m=_cents(income_12m),
        quote_price=quote.price if quote else None,
        quote_date=quote.quote_date if quote else None,
        market_value=_cents(market_value),
        unrealized_pnl=_cents(unrealized),
        unrealized_pct=_ratio(
            unrealized / total_cost if unrealized is not None and total_cost > 0 else None
        ),
        dy_12m_pct=_ratio(
            income_12m / market_value if market_value and not no_yield else None
        ),
        yield_on_cost_pct=_ratio(
            income_12m / total_cost if total_cost > 0 and not no_yield else None
        ),
        value_brl=_cents(totals[-1]),
        weight_pct=_ratio(
            totals[-1] / portfolio_totals[-1] if portfolio_totals[-1] > 0 else None
        ),
        returns=returns,
        benchmark=benchmark if series else None,
        price_adjusted_by_source=_adjusted_by_source(db, ticker, first_date, last_day),
        points=points,
        trades=_trades(own, steps),
        splits=[AssetSplit(date=step.effective, ratio=step.ratio) for step in steps],
        transactions=sorted(own, key=_engine_order, reverse=True),
        adjustment_ids=adjustment_ids(own),
    )


def _cents(value: Decimal | None) -> Decimal | None:
    return value.quantize(CENTS, rounding=ROUND_HALF_UP) if value is not None else None


def _ratio(value: Decimal | None) -> Decimal | None:
    return value.quantize(RATIO, rounding=ROUND_HALF_UP) if value is not None else None


def _adjusted_by_source(db: Session, ticker: str, first: date, last: date) -> bool:
    """True when a close that actually VALUES the window is an "-adj" row.
    The readers take the newest row per date, so an adjusted row shadowed by
    an official close written later (the 2026-11-12 correction) no longer
    counts — only the winner of each date does."""
    winner: dict[date, str] = {}
    for row in db.execute(
        select(Quote.date, Quote.source)
        .where(
            Quote.ticker == ticker,
            Quote.kind == "close",
            Quote.date >= first,
            Quote.date <= last,
        )
        .order_by(Quote.date, Quote.fetched_at)
    ):
        winner[row.date] = row.source
    return any(source.endswith("-adj") for source in winner.values())


def _basis(day: date, steps: list[SplitStep]) -> Decimal:
    """What one share of `day` is in today's shares: the product of the
    ratios of every split still ahead of it."""
    basis = Decimal("1")
    for step in steps:
        if day < step.effective:
            basis *= step.ratio
    return basis


def _trades(ordered: list[Transaction], steps: list[SplitStep]) -> list[AssetTrade]:
    """The days the quantity held really changed through a priced buy or
    sell, on today's share basis. Splits and bonuses are not trades."""
    position: Position | None = None
    sink: list[str] = []
    moved: dict[date, Decimal] = {}
    fills: dict[date, dict[Operation, list[tuple[Decimal, Decimal]]]] = {}
    for tx in ordered:
        if position is None:
            position = Position(
                ticker=tx.ticker,
                asset_name=tx.asset_name,
                asset_class=tx.asset_class,
                market=tx.market,
                currency=tx.currency,
            )
        delta = _apply(position, tx, sink)
        if tx.operation in (Operation.split, Operation.bonus):
            continue
        moved[tx.date] = moved.get(tx.date, ZERO) + delta
        if (
            tx.operation in (Operation.buy, Operation.sell)
            and tx.quantity > 0
            and tx.unit_price > 0
            and not is_correction_leg(tx)
        ):
            fills.setdefault(tx.date, {}).setdefault(tx.operation, []).append(
                (tx.quantity, tx.unit_price)
            )
    trades: list[AssetTrade] = []
    for day in sorted(moved):
        delta = moved[day]
        if delta == 0:
            continue
        side = Operation.buy if delta > 0 else Operation.sell
        day_fills = fills.get(day, {}).get(side)
        if not day_fills:
            continue  # the quantity moved without a priced trade (a transfer)
        filled = sum((quantity for quantity, _ in day_fills), ZERO)
        price = sum((quantity * unit for quantity, unit in day_fills), ZERO) / filled
        basis = _basis(day, steps)
        trades.append(
            AssetTrade(
                date=day,
                side=side.value,
                quantity=abs(delta) * basis,
                price=price / basis,
            )
        )
    return trades


def _state_by_day(
    ordered: list[Transaction], steps: list[SplitStep]
) -> dict[date, tuple[Decimal, Decimal | None]]:
    """(quantity, average price) at the end of each day with a transaction,
    custody collapsed — the step line the price is read against. A split
    counts from the day its price stepped, not the day it was credited, so
    the old average never stands next to the new price."""
    effective = {(step.ticker, step.credited): step.effective for step in steps}

    def day_of(tx: Transaction) -> date:
        if tx.operation is Operation.split:
            return effective.get((tx.ticker, tx.date), tx.date)
        return tx.date

    ordered = sorted(ordered, key=lambda tx: (day_of(tx), _engine_order(tx)))
    position: Position | None = None
    state: dict[date, tuple[Decimal, Decimal | None]] = {}
    sink: list[str] = []
    for tx in ordered:
        if position is None:
            position = Position(
                ticker=tx.ticker,
                asset_name=tx.asset_name,
                asset_class=tx.asset_class,
                market=tx.market,
                currency=tx.currency,
            )
        _apply(position, tx, sink)
        state[day_of(tx)] = (
            position.quantity,
            position.average_price if position.quantity else None,
        )
    return state
