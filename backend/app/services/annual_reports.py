"""One report per calendar year, computed when asked, stored nowhere.

The monthly snapshots are frozen photos of recent month ends; nobody reads
2023 month by month (the user's words). A year is read as a whole: where
the patrimony started and ended, what was put in, what it earned, how that
compares with CDI and IBOV, the income it paid, and its months side by side.

Everything comes from one pass of the patrimony engine (the same shared,
cached market data every screen uses) plus the CDI and IBOV indexes over
the same grid, so a year here always agrees with the charts and with the
current state of the book — a correction made today reaches 2023 at once,
which a stored report would not.

The first year starts the day the book does; the current one ends today.
Both are flagged as partial. TIR is the rate over the year itself (not
annualised): for a partial year an annual rate would read larger than
what the money actually earned in it.
"""

from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.enums import Operation
from app.models.transaction import Transaction
from app.services.benchmarks import benchmark_index_series
from app.services.fx import get_usd_brl
from app.services.history import compute_value_twr_and_flows, load_market_data
from app.services.irr import window_return

ZERO = Decimal("0")
CENTS = Decimal("0.01")
RATIO = Decimal("0.000001")
INCOME_OPS = (Operation.dividend, Operation.jcp, Operation.yield_)
BENCHMARKS = ("cdi", "ibov", "ipca")


@dataclass
class AnnualReport:
    year: int
    start: date
    end: date
    partial: bool  # the book's first year, or the year still running
    start_value_brl: Decimal
    end_value_brl: Decimal
    net_contributions_brl: Decimal
    gain_brl: Decimal
    income_brl: Decimal
    twr_pct: Decimal  # fraction
    irr_pct: Decimal | None  # money-weighted, over the year itself
    cdi_pct: Decimal | None
    ibov_pct: Decimal | None
    ipca_pct: Decimal | None
    real_twr_pct: Decimal | None  # the year's TWR above inflation
    months: list[Decimal | None]  # TWR of January..December; None outside the book


@dataclass
class AnnualReports:
    years: list[AnnualReport] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _ratio(value) -> Decimal | None:
    if value is None:
        return None
    return Decimal(str(value)).quantize(RATIO, rounding=ROUND_HALF_UP)


def _cents(value: Decimal) -> Decimal:
    return value.quantize(CENTS, rounding=ROUND_HALF_UP)


def _change(series: list[Decimal | None] | None, start: int, end: int) -> Decimal | None:
    if not series or series[start] in (None, ZERO) or series[end] is None:
        return None
    return series[end] / series[start] - 1


def build_annual_reports(db: Session) -> AnnualReports:
    transactions = db.execute(select(Transaction)).scalars().all()
    if not transactions:
        return AnnualReports()
    data = load_market_data(db, transactions)
    days = data.days
    totals, twr, flows = compute_value_twr_and_flows(transactions, data)
    benchmarks, warnings = benchmark_index_series(db, days, BENCHMARKS)
    warnings = list(data.warnings) + warnings
    index = {day: i for i, day in enumerate(days)}
    income = _income_by_year(db, transactions)

    def last_index_on_or_before(day: date) -> int | None:
        day = min(day, days[-1])
        while day >= days[0]:
            if day in index:
                return index[day]
            day -= timedelta(days=1)
        return None

    reports: list[AnnualReport] = []
    for year in range(days[0].year, days[-1].year + 1):
        end = last_index_on_or_before(date(year, 12, 31))
        previous_end = last_index_on_or_before(date(year - 1, 12, 31))
        start = previous_end if previous_end is not None else 0
        if end is None or end <= start and previous_end is not None:
            continue
        window = window_return(
            str(year), days[: end + 1], totals[: end + 1], twr[: end + 1], flows[: end + 1], start
        )
        held_days = (days[end] - days[start]).days
        irr = None
        if window.irr_annual_pct is not None and held_days > 0:
            irr = (1 + window.irr_annual_pct) ** (held_days / 365) - 1

        months: list[Decimal | None] = []
        for month in range(1, 13):
            month_end = last_index_on_or_before(
                date(year + (month == 12), month % 12 + 1, 1) - timedelta(days=1)
            )
            month_start = last_index_on_or_before(date(year, month, 1) - timedelta(days=1))
            if month_start is None and month_end is not None and days[0].year == year and days[0].month == month:
                month_start = 0  # the book's first month runs from its first day
            in_book = (
                month_end is not None
                and month_start is not None
                and date(year, month, 1) <= days[-1]
                and month_end > month_start
            )
            months.append(_ratio(twr[month_end] / twr[month_start] - 1) if in_book else None)

        inflation = _change(benchmarks.get("ipca"), start, end)
        reports.append(
            AnnualReport(
                year=year,
                # the first day the year covers (its base is the previous year end)
                start=date(year, 1, 1) if previous_end is not None else days[0],
                end=days[end],
                partial=previous_end is None or days[end] < date(year, 12, 31),
                start_value_brl=_cents(totals[start] if previous_end is not None else ZERO),
                end_value_brl=_cents(totals[end]),
                net_contributions_brl=_cents(window.net_contributions_brl),
                gain_brl=_cents(window.gain_brl),
                income_brl=_cents(income.get(year, ZERO)),
                twr_pct=_ratio(window.twr_pct),
                irr_pct=_ratio(irr),
                cdi_pct=_ratio(_change(benchmarks.get("cdi"), start, end)),
                ibov_pct=_ratio(_change(benchmarks.get("ibov"), start, end)),
                ipca_pct=_ratio(inflation),
                real_twr_pct=(
                    _ratio((1 + Decimal(str(window.twr_pct))) / (1 + inflation) - 1)
                    if inflation is not None
                    else None
                ),
                months=months,
            )
        )
    return AnnualReports(years=list(reversed(reports)), warnings=warnings)


def _income_by_year(db: Session, transactions: list[Transaction]) -> dict[int, Decimal]:
    """Dividends, JCP and FII income received per year, in BRL — dollar
    payments at the PTAX of their own date, as everywhere else."""
    totals: dict[int, Decimal] = {}
    rates: dict[date, Decimal | None] = {}
    for tx in transactions:
        if tx.operation not in INCOME_OPS:
            continue
        amount = tx.total_value or ZERO
        if tx.currency == "USD":
            if tx.date not in rates:
                fx = get_usd_brl(db, tx.date)
                rates[tx.date] = fx.rate if fx is not None else None
            if rates[tx.date] is None:
                continue
            amount *= rates[tx.date]
        elif tx.currency != "BRL":
            continue
        totals[tx.date.year] = totals.get(tx.date.year, ZERO) + amount
    return totals
