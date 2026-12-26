"""Where the result came from: price, sales, income, dollar and costs.

The gain is the return summary's own (value now - value at the start - net
contributions), taken one ticker at a time and split so the parts add up to
it exactly:

- income: dividends, JCP and yields, at the PTAX of the day they were paid;
- fx: what the dollar's move did to the value carried from one day to the
  next. Only tickers priced in USD have it; crypto is priced in BRL here, so
  its dollar is inside the price;
- realized: sales over the average cost *inside the window*, where the
  position held at the start enters at its value on that day. Over the whole
  history that is the usual realized profit; over 12 months it leaves out
  what had been earned before them;
- costs: brokerage and fees recorded with the trades;
- unexplained: corrections of the book (stock-loan legs, rounding pairs)
  entered at a price other than the day's close. They move the patrimony
  without the market having moved, so they are shown and not blended in;
- price: what is left, the change in price of what is still held.
"""

from dataclasses import dataclass, field
from datetime import date
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.enums import Market, Operation
from app.models.transaction import Transaction
from app.services.adjustments import TRADES, adjustment_ids
from app.services.history import (
    MarketData,
    _apply_with_flow,
    _position_value_brl,
    load_market_data,
    transactions_by_day,
)
from app.services.periods import normalize_period
from app.services.portfolio import Position, resolve_asset_class
from app.services.returns import window_start_index
from app.services.segments import SEGMENT_KEYS, SEGMENT_LABELS, segment_of

ZERO = Decimal("0")
ONE = Decimal("1")
INCOME_OPS = (Operation.dividend, Operation.jcp, Operation.yield_)
PARTS = ("price_brl", "realized_brl", "income_brl", "fx_brl", "costs_brl", "unexplained_brl")


@dataclass
class Parts:
    price_brl: Decimal = ZERO
    realized_brl: Decimal = ZERO
    income_brl: Decimal = ZERO
    fx_brl: Decimal = ZERO
    costs_brl: Decimal = ZERO
    unexplained_brl: Decimal = ZERO

    @property
    def gain_brl(self) -> Decimal:
        return sum((getattr(self, name) for name in PARTS), ZERO)

    def add(self, other: "Parts") -> None:
        for name in PARTS:
            setattr(self, name, getattr(self, name) + getattr(other, name))


@dataclass
class AttributionRow:
    key: str
    label: str | None
    section: str
    is_open: bool
    parts: Parts


@dataclass
class Attribution:
    period: str
    start: date
    end: date
    total: Parts = field(default_factory=Parts)
    sections: list[AttributionRow] = field(default_factory=list)
    assets: list[AttributionRow] = field(default_factory=list)


def build_attribution(
    db: Session,
    period: str = "1A",
    live_values: dict[str, Decimal] | None = None,
) -> Attribution | None:
    """`live_values` (BRL by ticker) closes each open position at the
    patrimony the screen shows instead of the last close, as the return
    summary does. None when the ledger is empty."""
    transactions = list(db.execute(select(Transaction)).scalars())
    if not transactions:
        return None
    period = normalize_period(period, "1A")
    data = load_market_data(db, transactions)
    start = window_start_index(period, data.days)
    result = Attribution(period=period, start=data.days[start], end=data.days[-1])
    corrections = adjustment_ids(transactions)

    by_ticker: dict[str, list[Transaction]] = {}
    for tx in transactions:
        by_ticker.setdefault(tx.ticker, []).append(tx)
    sections = {key: Parts() for key in SEGMENT_KEYS}
    open_sections: set[str] = set()
    for ticker, own in by_ticker.items():
        parts, position, moved = _ticker_parts(
            own, data, start, corrections, (live_values or {}).get(ticker)
        )
        if not moved:
            continue
        section = (
            segment_of(position.market, resolve_asset_class(ticker, position.asset_class)) or "br"
        )
        is_open = position.quantity != 0
        result.assets.append(
            AttributionRow(ticker, position.asset_name, section, is_open, parts)
        )
        sections[section].add(parts)
        result.total.add(parts)
        if is_open:
            open_sections.add(section)

    result.assets.sort(key=lambda row: (-row.parts.gain_brl, row.key))
    present = {row.section for row in result.assets}
    result.sections = [
        AttributionRow(key, SEGMENT_LABELS[key], key, key in open_sections, sections[key])
        for key in SEGMENT_KEYS
        if key in present
    ]
    return result


def _ticker_parts(
    own: list[Transaction],
    data: MarketData,
    start: int,
    corrections: set[str],
    live_value: Decimal | None,
) -> tuple[Parts, Position, bool]:
    """The ticker's parts from the end of day `start` (or from the first day
    of the book when it is 0) to the last day, its closing position, and
    whether it had anything at all in the window."""
    by_day = transactions_by_day(own, data)
    head = own[0]
    position = Position(
        ticker=head.ticker,
        asset_name=next((t.asset_name for t in reversed(own) if t.asset_name), None),
        asset_class=head.asset_class,
        market=head.market,
        currency=head.currency,
    )
    in_usd = head.market is Market.us or head.currency == "USD"
    closes = data.closes.get(head.ticker)
    first = start + 1 if start > 0 else 0

    def rate(index: int) -> Decimal:
        if not in_usd:
            return ONE
        return (data.fx[index] if data.fx else None) or ZERO

    parts = Parts()
    flows = ZERO
    opening = previous = ZERO
    # Cost of the shares held, in the ticker's own currency, counted from
    # the start of the window.
    cost = ZERO
    moved = False
    for index, day in enumerate(data.days):
        rows = by_day.get(day, ())
        inside = index >= first
        if inside and in_usd and previous and rate(index - 1):
            parts.fx_brl += previous * (rate(index) / rate(index - 1) - ONE)
        for tx in rows:
            before = position.quantity
            flow = _apply_with_flow(position, tx, [], index, data.closes, data.fx)
            if not inside:
                continue
            moved = True
            flows += flow
            applied = position.quantity - before
            average = cost / before if before else ZERO
            close = closes[index] if closes else None
            if tx.operation in INCOME_OPS:
                parts.income_brl -= flow
            elif tx.operation in TRADES:
                if applied or tx.operation is Operation.buy:
                    parts.costs_brl -= (tx.fees or ZERO) * rate(index)
                if tx.id in corrections:
                    if close is not None:
                        parts.unexplained_brl += applied * (close - tx.unit_price) * rate(index)
                    cost += applied * (average or close or tx.unit_price)
                elif tx.operation is Operation.buy:
                    cost += applied * tx.unit_price
                else:
                    parts.realized_brl -= applied * (tx.unit_price - average) * rate(index)
                    cost += applied * average
            elif tx.operation is Operation.transfer:
                # In at the close, the price the patrimony gives it; out at
                # the average, so what stays keeps its own.
                entry = close if close is not None else tx.unit_price
                cost += applied * (entry if applied > 0 else average)
            if position.quantity == 0:
                cost = ZERO
        if in_usd or rows or index in (start, len(data.days) - 1):
            previous = (
                _position_value_brl(position, index, data.closes, data.fx)
                if position.quantity
                else ZERO
            )
        if index == start and start > 0:
            opening = previous
            cost = previous / rate(index) if rate(index) else ZERO

    closing = live_value if live_value is not None and position.quantity else previous
    rest = closing - opening - flows - parts.gain_brl
    if position.quantity:
        parts.price_brl = rest
    else:
        # Nothing left to be priced: the rounding between the dollar of each
        # day and the dollar of the sale belongs to the sale.
        parts.realized_brl += rest
    return parts, position, moved or bool(opening)
