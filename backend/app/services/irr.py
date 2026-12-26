"""Money-weighted return (TIR/XIRR) next to the TWR.

The two answer different questions. TWR chains daily returns and ignores
how much money was exposed each day: right for comparing with an index,
which makes no contributions. The money-weighted rate is the single annual
rate that takes every contribution, on its own date, to today's value: what
the money actually earned. They part ways when the book's size changes a
lot along the way — in a real book the two have differed by several
points a year since inception, because the book stood well below water when
it was a fraction of its present size and the TWR gives those days the
weight of today's.

Flows are the patrimony engine's own (compute_value_twr_and_flows), so
both rates describe the same book. Rates are floats (a root found by
bisection, not money); amounts stay Decimal.
"""

from dataclasses import dataclass
from datetime import date, timedelta
from decimal import Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.transaction import Transaction
from app.services.benchmarks import benchmark_index_series, ipca_rates
from app.services.history import compute_value_twr_and_flows, load_market_data

ZERO = Decimal("0")
HUNDRED = Decimal("100")  # base of the benchmark indexes
YEAR_DAYS = 365
# Search bracket for the annual rate: -99% to +1000% a year.
RATE_LOW = -0.99
RATE_HIGH = 10.0


@dataclass
class ReturnWindow:
    key: str  # "max" | "12m" | "month"
    start: date
    end: date
    twr_pct: float  # cumulative, fraction
    twr_annual_pct: float | None  # None under a year: annualising noise
    irr_annual_pct: float | None  # None when the flows have no root
    gain_brl: Decimal  # value now - value at start - net contributions
    net_contributions_brl: Decimal
    # The same contributions and withdrawals, on the same dates, put in CDI
    # instead: what the patrimony would be now, and that book's TIR. The
    # fair yardstick for the TIR — CDI's own accumulated rate is a TWR.
    cdi_value_brl: Decimal | None = None
    cdi_irr_annual_pct: float | None = None
    # The same flows corrected by inflation: what the money would need to be
    # worth to have kept its purchasing power, that book's TIR, and the TIR
    # above it. `ipca_month` is the last month IBGE published; the days after
    # it repeat that month's rate.
    ipca_value_brl: Decimal | None = None
    ipca_irr_annual_pct: float | None = None
    real_irr_annual_pct: float | None = None
    ipca_month: date | None = None
    # Modified Dietz: the gain over the money at work, each flow weighted by
    # the share of the window it was invested. The standard rate for a
    # period with contributions in the middle (a month), and the one that
    # agrees with gain_brl.
    dietz_pct: float | None = None


def xirr(flows: list[tuple[date, float]]) -> float | None:
    """Annual rate that zeroes the present value of dated flows (investor's
    view: money in is negative, money out and the final value positive).
    None when there is no sign change in the bracket — a book with no
    contribution, or flows no single rate can explain."""
    if len(flows) < 2:
        return None
    origin = flows[0][0]

    def present_value(rate: float) -> float:
        return sum(
            amount / (1 + rate) ** ((day - origin).days / YEAR_DAYS)
            for day, amount in flows
        )

    low, high = RATE_LOW, RATE_HIGH
    value_low, value_high = present_value(low), present_value(high)
    if value_low == 0:
        return low
    if value_low * value_high > 0:
        return None
    for _ in range(100):
        mid = (low + high) / 2
        value_mid = present_value(mid)
        if value_low * value_mid <= 0:
            high = mid
        else:
            low, value_low = mid, value_mid
    return (low + high) / 2


def window_return(
    key: str,
    days: list[date],
    totals: list[Decimal],
    twr: list[Decimal],
    flows: list[Decimal],
    start_index: int,
    final_value: Decimal | None = None,
    cdi: list[Decimal | None] | None = None,
    ipca: list[Decimal | None] | None = None,
    ipca_month: date | None = None,
) -> ReturnWindow:
    """Returns from `start_index` to the last day. The value held at the
    start counts as the first contribution; on day zero of the book there
    is none, and that day's own flows open the series.

    `final_value` replaces the engine's last-day value in the TIR and the
    gain: the patrimony at live quotes, so "gain" is exactly what the
    Dashboard's headline shows minus the net contributions. The TWR stays
    close to close, like the benchmarks it is compared with."""
    end_value = totals[-1] if final_value is None else final_value
    start_value = totals[start_index] if start_index > 0 else ZERO
    first_flow = start_index + 1 if start_index > 0 else 0
    net = sum(flows[first_flow:], ZERO)
    invested = _invested(days, totals, flows, start_index)
    dated = sorted(
        invested + [(days[-1], float(end_value))], key=lambda flow: flow[0]
    )

    base = twr[start_index] if start_index > 0 else Decimal("100")
    twr_pct = float(twr[-1] / base) - 1 if base > 0 else 0.0
    years = (days[-1] - days[start_index]).days / YEAR_DAYS
    twr_annual = (1 + twr_pct) ** (1 / years) - 1 if years >= 1 and twr_pct > -1 else None

    def in_index(
        index: list[Decimal | None] | None,
    ) -> tuple[Decimal | None, float | None]:
        value = _in_index(totals, flows, start_index, index) if index is not None else None
        if value is None:
            return None, None
        return value, xirr(
            sorted(invested + [(days[-1], float(value))], key=lambda flow: flow[0])
        )

    cdi_value, cdi_irr = in_index(cdi)
    ipca_value, ipca_irr = in_index(ipca)
    irr = xirr(dated)
    gain = end_value - start_value - net
    return ReturnWindow(
        key=key,
        start=days[start_index],
        end=days[-1],
        twr_pct=twr_pct,
        twr_annual_pct=twr_annual,
        irr_annual_pct=irr,
        gain_brl=gain,
        net_contributions_brl=net,
        dietz_pct=_dietz(days, flows, start_index, start_value, gain),
        cdi_value_brl=cdi_value,
        cdi_irr_annual_pct=cdi_irr,
        ipca_value_brl=ipca_value,
        ipca_irr_annual_pct=ipca_irr,
        real_irr_annual_pct=(
            (1 + irr) / (1 + ipca_irr) - 1
            if irr is not None and ipca_irr is not None
            else None
        ),
        ipca_month=ipca_month if ipca_value is not None else None,
    )


def _dietz(
    days: list[date],
    flows: list[Decimal],
    start_index: int,
    start_value: Decimal,
    gain: Decimal,
) -> float | None:
    """Gain over the average capital at work. The window opens at the end of
    the base day (or the start of the book's first day) and closes at the
    end of the last; a flow weighs the share of it the money was invested —
    a contribution from the start of its day, a withdrawal until the end of
    its day, the timing the TWR uses."""
    if start_index > 0:
        opens, first_flow = days[start_index] + timedelta(days=1), start_index + 1
    else:
        opens, first_flow = days[0], 0
    length = Decimal((days[-1] - opens).days + 1)
    if length <= 0:
        return None
    capital = start_value
    for i in range(first_flow, len(days)):
        if not flows[i]:
            continue
        held = (days[-1] - days[i]).days + (1 if flows[i] > 0 else 0)
        capital += flows[i] * Decimal(held) / length
    if capital <= 0:
        return None
    return float(gain / capital)


def _invested(
    days: list[date], totals: list[Decimal], flows: list[Decimal], start_index: int
) -> list[tuple[date, float]]:
    """The window's dated flows from the investor's side (money in negative):
    the value held at the start as the opening contribution, then each day's
    net flow."""
    start_value = totals[start_index] if start_index > 0 else ZERO
    first_flow = start_index + 1 if start_index > 0 else 0
    dated: list[tuple[date, float]] = []
    if start_value:
        dated.append((days[start_index], -float(start_value)))
    dated += [(days[i], -float(flows[i])) for i in range(first_flow, len(days)) if flows[i]]
    return dated


def _in_index(
    totals: list[Decimal],
    flows: list[Decimal],
    start_index: int,
    index: list[Decimal | None],
) -> Decimal | None:
    """What the window's money would be worth today had every flow followed
    `index` (CDI, IPCA) from its own date. Same timing as the TWR: a contribution earns its
    own day (index of the day before), a withdrawal leaves at the end of it
    (index of that day); the opening value is held from the end of the
    start day. None when the index does not cover the window."""
    last = index[-1]
    if last is None:
        return None
    value = ZERO
    if start_index > 0:
        base = index[start_index]
        if base is None:
            return None
        value += totals[start_index] * last / base
    for i in range(start_index + 1 if start_index > 0 else 0, len(flows)):
        if not flows[i]:
            continue
        base = index[i - 1] if flows[i] > 0 else index[i]
        if i == 0 and flows[i] > 0:
            base = HUNDRED  # before the first day the index stands at its base
        if base is None:
            return None
        value += flows[i] * last / base
    return value


def build_return_summary(
    db: Session, final_value: Decimal | None = None
) -> list[ReturnWindow]:
    transactions = db.execute(select(Transaction)).scalars().all()
    if not transactions:
        return []
    data = load_market_data(db, transactions)
    totals, twr, flows = compute_value_twr_and_flows(transactions, data)
    indexes = benchmark_index_series(db, data.days, ("cdi", "ipca"))[0]
    published = ipca_rates(db, data.days[0], data.days[-1])

    def window(key: str, start_index: int) -> ReturnWindow:
        return window_return(
            key, data.days, totals, twr, flows, start_index, final_value,
            indexes.get("cdi"), indexes.get("ipca"), max(published, default=None),
        )

    windows = [window("max", 0)]
    # The month so far, from the previous month's last day (the whole book
    # when it started this month).
    month_base = data.days[-1].replace(day=1) - timedelta(days=1)
    windows.append(
        window("month", data.days.index(month_base) if month_base >= data.days[0] else 0)
    )
    year_ago = data.days[-1] - timedelta(days=YEAR_DAYS)
    if year_ago > data.days[0]:
        windows.append(window("12m", data.days.index(year_ago)))
    return windows
