"""What is still to be received, and what a year of income looks like.

Two parts, kept apart on purpose because they are different kinds of
knowledge:

- ANNOUNCED: distributions an issuer has declared and not yet paid
  (dividend_events, read from B3). A fact: quantity held on the record
  date x the declared rate. Brazil only — there is no free, reliable
  calendar for the US holdings.
- PROJECTED: what the next twelve months pay if every asset repeats its
  last twelve. Built from the book's own ledger, not from an external
  per-share history: each payment actually received is scaled by how the
  position has changed since (quantity today / quantity when it was
  earned). That works the same for B3 and Avenue and arrives net of tax
  exactly as it landed (Avenue's withholding rows are negative income and
  are summed in). Its blind spot is a position younger than twelve
  months, which has not yet shown a full year: those are flagged, not
  guessed.

All amounts are net: JCP is announced gross and taxed 15% at source.
Nothing here reaches the network — the announced events come from the
table the daily job fills, the dollar from the newest PTAX already stored.
"""

from dataclasses import dataclass, field
from datetime import date, datetime, timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.dividend_event import DividendEvent
from app.models.enums import AssetClass, Market, Operation
from app.models.exchange_rate import ExchangeRate
from app.models.transaction import Transaction
from app.services.history import today_sp
from app.services.portfolio import Position, _apply, _engine_order, resolve_asset_class

ZERO = Decimal("0")
ONE = Decimal("1")
CENTS = Decimal("0.01")
RATIO = Decimal("0.000001")
JCP_WITHHOLDING = Decimal("0.15")
YEAR = timedelta(days=365)
INCOME_OPS = (Operation.dividend, Operation.jcp, Operation.yield_)
# A ledger payment is tied to the announced event paid within this many
# days of it, to learn its record date (the ledger only has the pay date).
PAYMENT_MATCH_DAYS = 5
# A position that goes to zero and comes back within this long was never
# really closed (custody and conversion legs dated a day or two apart).
TECHNICAL_GAP = timedelta(days=7)


@dataclass
class AnnouncedPayment:
    ticker: str
    kind: str  # dividend | jcp | yield | other
    record_date: date
    payment_date: date | None
    quantity: Decimal  # held at the end of the record date
    rate: Decimal  # gross, per share
    gross_brl: Decimal
    net_brl: Decimal


@dataclass
class IncomeMonth:
    month: str  # YYYY-MM, the next twelve starting with the current one
    announced_brl: Decimal  # declared and payable in this month
    projected_brl: Decimal  # last year's payments of this calendar month, rescaled


@dataclass
class AssetIncome:
    ticker: str
    asset_class: AssetClass
    market: Market
    currency: str
    quantity: Decimal
    received_12m: Decimal  # asset currency, as it landed
    projected_12m: Decimal  # asset currency
    projected_12m_brl: Decimal
    yield_on_cost_pct: Decimal | None  # projected / cost of the position
    partial_history: bool  # held for less than twelve months


@dataclass
class IncomeCalendar:
    as_of: date
    events_read_at: datetime | None  # newest read of B3; None = never read
    usd_brl_rate: Decimal | None
    announced_total_brl: Decimal
    received_12m_brl: Decimal  # at today's dollar, comparable to the projection
    projected_12m_brl: Decimal
    announced: list[AnnouncedPayment] = field(default_factory=list)
    months: list[IncomeMonth] = field(default_factory=list)
    assets: list[AssetIncome] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


@dataclass
class _Timeline:
    """One ticker's quantity through time, custody collapsed, with the
    unit it was counted in: `unit` grows with every split or bonus, so a
    quantity of the past is brought to today's shares by unit_now / unit_then
    — from the ledger alone, no price series involved."""

    position: Position
    states: list[tuple[date, Decimal, Decimal]] = field(default_factory=list)
    unit: Decimal = ONE

    @property
    def held_since(self) -> date | None:
        """Start of the current unbroken holding. Judged at the END of each
        day, and a gap of a few days does not break it: lending legs take a
        position to zero and back within a day, and the manual legs of a
        ticker conversion can leave both tickers at zero for a day. Neither
        is a new position."""
        day_end: dict[date, Decimal] = {}
        for when, held, _ in self.states:
            day_end[when] = held
        since: date | None = None
        zero_from: date | None = None
        previous = ZERO
        for when in sorted(day_end):
            held = day_end[when]
            if previous == 0 and held != 0:
                if zero_from is None or when - zero_from > TECHNICAL_GAP:
                    since = when
            elif previous != 0 and held == 0:
                zero_from = when
            previous = held
        return since if previous != 0 else None

    def at(self, day: date) -> tuple[Decimal, Decimal]:
        quantity, unit = ZERO, ONE
        for when, held, counted_in in self.states:
            if when > day:
                break
            quantity, unit = held, counted_in
        return quantity, unit


def _timelines(transactions: list[Transaction]) -> dict[str, _Timeline]:
    timelines: dict[str, _Timeline] = {}
    sink: list[str] = []
    for tx in sorted(transactions, key=_engine_order):
        timeline = timelines.get(tx.ticker)
        if timeline is None:
            timeline = _Timeline(
                Position(
                    ticker=tx.ticker,
                    asset_name=tx.asset_name,
                    asset_class=resolve_asset_class(tx.ticker, tx.asset_class),
                    market=tx.market,
                    currency=tx.currency,
                )
            )
            timelines[tx.ticker] = timeline
        position = timeline.position
        before = position.quantity
        _apply(position, tx, sink)
        if tx.operation in (Operation.split, Operation.bonus) and before > 0 and position.quantity > 0:
            timeline.unit *= position.quantity / before
        timeline.states.append((tx.date, position.quantity, timeline.unit))
    return timelines


def _cents(value: Decimal) -> Decimal:
    return value.quantize(CENTS, rounding=ROUND_HALF_UP)


def _next_months(today: date) -> list[str]:
    index = today.year * 12 + today.month - 1
    return [f"{i // 12:04d}-{i % 12 + 1:02d}" for i in range(index, index + 12)]


def build_income_calendar(db: Session) -> IncomeCalendar:
    today = today_sp()
    transactions = db.execute(select(Transaction)).scalars().all()
    timelines = _timelines(transactions)
    events = db.execute(select(DividendEvent)).scalars().all()
    read_at = db.execute(select(func.max(DividendEvent.fetched_at))).scalar()
    rate_row = db.execute(
        select(ExchangeRate.rate).where(ExchangeRate.pair == "USDBRL")
        .order_by(ExchangeRate.date.desc()).limit(1)
    ).scalar()
    warnings: list[str] = []

    def to_brl(amount: Decimal, currency: str) -> Decimal | None:
        if currency == "BRL":
            return amount
        if currency == "USD" and rate_row is not None:
            return amount * rate_row
        return None

    months = {key: [ZERO, ZERO] for key in _next_months(today)}  # announced, projected
    by_calendar_month = {key[5:]: key for key in months}

    # --- announced and not yet paid ---------------------------------------
    announced: list[AnnouncedPayment] = []
    for event in events:
        if event.payment_date is not None and event.payment_date < today:
            continue
        timeline = timelines.get(event.ticker)
        if timeline is None:
            continue
        quantity, _ = timeline.at(event.record_date)
        if quantity <= 0:
            continue
        gross = quantity * event.rate
        net = gross * (ONE - JCP_WITHHOLDING) if event.kind == "jcp" else gross
        announced.append(
            AnnouncedPayment(
                ticker=event.ticker, kind=event.kind, record_date=event.record_date,
                payment_date=event.payment_date, quantity=quantity, rate=event.rate,
                gross_brl=_cents(gross), net_brl=_cents(net),
            )
        )
        if event.payment_date is not None:
            key = f"{event.payment_date.year:04d}-{event.payment_date.month:02d}"
            if key in months:
                months[key][0] += net
    announced.sort(key=lambda a: (a.payment_date or date.max, a.ticker, a.kind))

    # --- the last twelve months, rescaled to today's position -------------
    record_dates: dict[str, list[tuple[date, date]]] = {}
    for event in events:
        if event.payment_date is not None:
            record_dates.setdefault(event.ticker, []).append(
                (event.payment_date, event.record_date)
            )

    def earned_on(tx: Transaction) -> date:
        """The record date of the announced event this payment belongs to,
        when one was paid within days of it; otherwise the payment date."""
        best: tuple[int, date] | None = None
        for paid, record in record_dates.get(tx.ticker, ()):
            distance = abs((paid - tx.date).days)
            if distance <= PAYMENT_MATCH_DAYS and (best is None or distance < best[0]):
                best = (distance, record)
        return best[1] if best else tx.date

    since = today - YEAR
    received: dict[str, Decimal] = {}
    projected: dict[str, Decimal] = {}
    unscaled: set[str] = set()
    for tx in transactions:
        if tx.operation not in INCOME_OPS or not (since < tx.date <= today):
            continue
        timeline = timelines[tx.ticker]
        quantity_now = timeline.position.quantity
        if quantity_now <= 0:
            continue  # no longer held: nothing to repeat
        amount = tx.total_value or ZERO
        received[tx.ticker] = received.get(tx.ticker, ZERO) + amount
        quantity_then, unit_then = timeline.at(earned_on(tx))
        if quantity_then <= 0:
            # Paid while the ledger shows nothing held on the record date
            # (lent out, or bought between record and payment): no ratio to
            # scale by, so it is repeated as it was.
            unscaled.add(tx.ticker)
            scaled = amount
        else:
            scaled = amount * quantity_now / (quantity_then * timeline.unit / unit_then)
        projected[tx.ticker] = projected.get(tx.ticker, ZERO) + scaled
        scaled_brl = to_brl(scaled, tx.currency)
        if scaled_brl is not None:
            months[by_calendar_month[f"{tx.date.month:02d}"]][1] += scaled_brl

    assets: list[AssetIncome] = []
    received_total = projected_total = ZERO
    for ticker, timeline in timelines.items():
        position = timeline.position
        if position.quantity <= 0 or ticker not in projected:
            continue
        projected_brl = to_brl(projected[ticker], position.currency)
        received_brl = to_brl(received[ticker], position.currency)
        if projected_brl is None or received_brl is None:
            warnings.append(f"{ticker}: sem câmbio para {position.currency}; fora dos totais em R$")
            continue
        received_total += received_brl
        projected_total += projected_brl
        assets.append(
            AssetIncome(
                ticker=ticker,
                asset_class=position.asset_class,
                market=position.market,
                currency=position.currency,
                quantity=position.quantity,
                received_12m=_cents(received[ticker]),
                projected_12m=_cents(projected[ticker]),
                projected_12m_brl=_cents(projected_brl),
                yield_on_cost_pct=(
                    (projected[ticker] / position.total_cost).quantize(RATIO, rounding=ROUND_HALF_UP)
                    if position.total_cost > 0
                    else None
                ),
                partial_history=(timeline.held_since or today) > since,
            )
        )
    assets.sort(key=lambda a: a.projected_12m_brl, reverse=True)
    if unscaled:
        warnings.append(
            "Sem quantidade na data-com para escalar (papel emprestado ou comprado entre a "
            "data-com e o pagamento); o valor recebido foi repetido como veio: "
            + ", ".join(sorted(unscaled))
        )
    if read_at is None:
        warnings.append("Proventos anunciados ainda não foram lidos da B3.")

    return IncomeCalendar(
        as_of=today,
        events_read_at=read_at,
        usd_brl_rate=rate_row,
        announced_total_brl=_cents(sum((a.net_brl for a in announced), ZERO)),
        received_12m_brl=_cents(received_total),
        projected_12m_brl=_cents(projected_total),
        announced=announced,
        months=[
            IncomeMonth(month=key, announced_brl=_cents(a), projected_brl=_cents(p))
            for key, (a, p) in months.items()
        ],
        assets=assets,
        warnings=warnings,
    )
