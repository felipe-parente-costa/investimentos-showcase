from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import ROUND_HALF_UP, Decimal
from typing import Callable

from fastapi import APIRouter, Depends, HTTPException, Query
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.models.enums import AssetClass, Market, Operation
from app.models.transaction import Transaction
from app.schemas.portfolio import (
    AllocationOut,
    AllocationAssetTargetsIn,
    AllocationTargetsIn,
    AttributionOut,
    AttributionPartsOut,
    AttributionRowOut,
    DataHealthOut,
    AssetDetailOut,
    CapmOut,
    CashOut,
    CapmSegmentOut,
    ContributionMonthOut,
    ContributionsOut,
    CorrelationOut,
    FixedIncomeRiskOut,
    GroupCorrelationOut,
    HistoryPointOut,
    IncomeCalendarOut,
    IndexerSliceOut,
    ListedAssetOut,
    InstitutionSliceOut,
    PerformanceOut,
    PerformancePointOut,
    PortfolioHistoryOut,
    PortfolioOut,
    PositionOut,
    ReturnPointOut,
    ReturnSeriesOut,
    ReturnSummaryOut,
    ReturnWindowOut,
    ReturnsOut,
    RiskGroupOut,
    RiskOut,
    RiskOverallOut,
    RiskPointOut,
    RiskReturnOut,
    RiskReturnPointOut,
    BenchmarkComparisonOut,
    VarHorizonOut,
    SegmentOut,
    SegmentSummaryOut,
    StressScenarioOut,
    UsdBrlMarketOut,
)
from app.services.adjustments import adjustment_ids
from app.services.allocation import (
    BUCKETS,
    Holding,
    TargetsError,
    bucket_of,
    build_allocation,
    save_asset_targets,
    save_targets,
)
from app.services.asset_detail import build_asset_detail
from app.services.backup import backup_status
from app.services.data_health import DataHealth, build_data_health, readable
from app.services.freshness import ledger_freshness
from app.services.assets import get_asset_meta
from app.services.asset_list import list_assets
from app.services.attribution import PARTS, AttributionRow, Parts, build_attribution
from app.services.benchmarks import build_performance
from app.services.cash import cash_warnings, current_cash
from app.services.capm import build_capm
from app.services.correlation import build_correlation
from app.services.fx import FxResult, get_usd_brl
from app.services.history import Granularity, build_patrimony_history, today_sp
from app.services.portfolio import Position, compute_positions
from app.services.quotes import (
    get_crypto_usd_quote,
    get_previous_close,
    get_quote,
    get_usdbrl_market_rate,
)
from app.services.usd import FxUnavailable, to_usd_transactions
from app.services.income_calendar import build_income_calendar
from app.services.indexer import resolve_indexer
from app.services.irr import build_return_summary
from app.services.returns import build_returns
from app.schemas.planning import DcaOut, FrontierOut, ProjectionOut
from app.services.planning import (
    DEFAULT_MAX_WEIGHT,
    DEFAULT_PATHS,
    build_dca,
    build_frontier,
    build_projection,
)
from app.services.risk import build_risk
from app.services.segments import SegmentRow, aggregate_segments, segment_of
from app.services.tesouro import parse_bond_ticker

router = APIRouter(prefix="/portfolio")

ZERO = Decimal("0")
CENTS = Decimal("0.01")


@router.get("/history", response_model=PortfolioHistoryOut)
def get_portfolio_history(
    granularity: Granularity = "daily", db: Session = Depends(get_db)
) -> PortfolioHistoryOut:
    result = build_patrimony_history(db, granularity)
    return PortfolioHistoryOut(
        points=[
            HistoryPointOut(
                date=p.date,
                total_brl=_cents(p.total_brl),
                twr_index=p.twr_index.quantize(Decimal("0.0001")),
                contributed_brl=_cents(p.contributed_brl),
            )
            for p in result.points
        ],
        warnings=result.warnings,
    )


@router.get("/contributions", response_model=ContributionsOut)
def get_portfolio_contributions(
    months: int = 24, db: Session = Depends(get_db)
) -> ContributionsOut:
    """Monthly contributions (buys), sales and income, in BRL.

    USD rows (Avenue) are converted by the PTAX of each transaction's own
    date — same get_usd_brl source the USD cost basis uses — never today's
    rate. A date with no FX available excludes that row from the sum (the
    same silent fallback _income_summary applies) instead of failing the call.
    Ledger adjustments (see services/adjustments.py) are left out.
    """
    months = max(1, min(months, 120))
    today = today_sp()
    # Months counted on one axis (year * 12 + month), so the year borrows
    # exactly when the month wraps. Deriving the two separately got the year
    # wrong whenever the window started in January or ended in one: in
    # December the 24 months ran Jan 2024..Dec 2025, missing the whole
    # current year.
    transactions = db.execute(select(Transaction)).scalars().all()
    first = today.year * 12 + (today.month - 1) - (months - 1)
    # Never before the ledger begins: a long window would open with years of
    # empty months.
    begins = min((tx.date for tx in transactions), default=None)
    if begins is not None:
        first = max(first, begins.year * 12 + begins.month - 1)
    months = today.year * 12 + today.month - first
    start = date(first // 12, first % 12 + 1, 1)

    buckets: dict[str, dict[str, Decimal]] = {}
    cursor_year, cursor_month = start.year, start.month
    for _ in range(months):
        buckets[f"{cursor_year:04d}-{cursor_month:02d}"] = {
            "aportes": ZERO,
            "vendas": ZERO,
            "rendimentos": ZERO,
        }
        cursor_month += 1
        if cursor_month > 12:
            cursor_month = 1
            cursor_year += 1

    # One PTAX lookup per distinct date (the exchange_rates table is the
    # backing cache); None is memoized too so a missing date is not retried
    # per row.
    rates: dict[date, Decimal | None] = {}

    def to_brl(amount: Decimal, tx: Transaction) -> Decimal | None:
        if tx.currency == "BRL":
            return amount
        if tx.currency != "USD":
            return None  # no FX source for other currencies (matches _to_brl)
        if tx.date not in rates:
            fx = get_usd_brl(db, tx.date)
            rates[tx.date] = fx.rate if fx is not None else None
        rate = rates[tx.date]
        return amount * rate if rate is not None else None

    # Bookkeeping legs are not money put in: a loan return undone by a
    # purchase of minus the same lot, or one half of a rounding pair, made
    # the month read below zero.
    adjustments = adjustment_ids(transactions)
    for tx in transactions:
        if tx.date < start or tx.id in adjustments:
            continue
        bucket = buckets.get(f"{tx.date.year:04d}-{tx.date.month:02d}")
        if bucket is None:
            continue
        fees = tx.fees or ZERO
        if tx.operation is Operation.buy:
            value = to_brl((tx.total_value or ZERO) + fees, tx)
        elif tx.operation is Operation.sell:
            value = to_brl((tx.total_value or ZERO) - fees, tx)
        elif tx.operation in INCOME_OPS:
            value = to_brl(tx.total_value or ZERO, tx)
        else:
            continue
        if value is None:
            continue
        if tx.operation is Operation.buy:
            bucket["aportes"] += value
        elif tx.operation is Operation.sell:
            bucket["vendas"] += value
        else:
            bucket["rendimentos"] += value

    return ContributionsOut(
        months=[
            ContributionMonthOut(
                month=month,
                aportes=_cents(values["aportes"]),
                vendas=_cents(values["vendas"]),
                rendimentos=_cents(values["rendimentos"]),
            )
            for month, values in buckets.items()
        ]
    )


@router.get("/performance", response_model=PerformanceOut)
def get_portfolio_performance(
    granularity: Granularity = "daily", db: Session = Depends(get_db)
) -> PerformanceOut:
    result = build_performance(db, granularity)
    index = Decimal("0.0001")

    def fmt(value: Decimal | None) -> Decimal | None:
        return value.quantize(index) if value is not None else None

    return PerformanceOut(
        points=[
            PerformancePointOut(
                date=p.date,
                carteira=p.portfolio.quantize(index),
                cdi=fmt(p.benchmarks.get("cdi")),
                ibov=fmt(p.benchmarks.get("ibov")),
                sp500=fmt(p.benchmarks.get("sp500")),
                btc=fmt(p.benchmarks.get("btc")),
            )
            for p in result.points
        ],
        warnings=result.warnings,
    )


@router.get("/returns", response_model=ReturnsOut)
def get_portfolio_returns(
    segments: str = "total",
    benchmarks: str = "",
    period: str = "MAX",
    currency: str = "BRL",
    db: Session = Depends(get_db),
) -> ReturnsOut:
    """Cumulative return (TWR) per segment and optional benchmarks, each
    rebased to 0% at the start of the requested period. `segments` and
    `benchmarks` are comma-separated keys (total,br,us,crypto,rf and
    cdi,ibov,sp500,btc,ipca6,dolar5). `currency=USD` values the EUA/Cripto
    segments in dollars (return in the asset's native currency)."""
    seg_keys = [s for s in segments.split(",") if s.strip()]
    bm_keys = [b for b in benchmarks.split(",") if b.strip()]
    result = build_returns(db, seg_keys, bm_keys, period, currency)
    pct = Decimal("0.0001")

    return ReturnsOut(
        period=result.period,
        start=result.start,
        series=[
            ReturnSeriesOut(
                key=s.key,
                label=s.label,
                kind=s.kind,
                points=[
                    ReturnPointOut(
                        date=p.date,
                        return_pct=(
                            p.return_pct.quantize(pct)
                            if p.return_pct is not None
                            else None
                        ),
                    )
                    for p in s.points
                ],
            )
            for s in result.series
        ],
        warnings=result.warnings,
    )


@router.get("/assets", response_model=list[ListedAssetOut])
def get_portfolio_assets(db: Session = Depends(get_db)) -> list[ListedAssetOut]:
    """Every asset ever held, open first; reads the ledger only."""
    listed = []
    for asset in list_assets(db):
        out = ListedAssetOut.model_validate(asset, from_attributes=True)
        out.realized_pnl = _cents(asset.realized_pnl)
        out.income = _cents(asset.income)
        listed.append(out)
    return listed


@router.get("/asset", response_model=AssetDetailOut)
def get_portfolio_asset(ticker: str, db: Session = Depends(get_db)) -> AssetDetailOut:
    """One asset end to end: position, income, return (TWR and TIR, in BRL)
    and the daily path of price, average price and quantity. The ticker is a
    query parameter because bond names carry spaces and "+"."""
    detail = build_asset_detail(db, ticker)
    if detail is None:
        raise HTTPException(status_code=404, detail="Ativo sem lançamentos.")
    out = AssetDetailOut.model_validate(detail, from_attributes=True)
    for tx in out.transactions:
        tx.is_adjustment = tx.id in detail.adjustment_ids
    if out.returns is not None:
        out.returns.gain_brl = _cents(out.returns.gain_brl)
        out.returns.net_contributions_brl = _cents(out.returns.net_contributions_brl)
    return out


def portfolio_health(db: Session, portfolio: PortfolioOut | None = None) -> DataHealth:
    portfolio = portfolio or get_portfolio(db)
    stale = [p.ticker for p in portfolio.positions if p.priced and p.quote_stale]
    if portfolio.fx_stale:
        stale.append("Dólar (PTAX)")
    return build_data_health(
        portfolio.warnings,
        stale,
        ledger_freshness(db).warnings + cash_warnings(db),
        backup_status().warnings,
    )


@router.get("/data-health", response_model=DataHealthOut)
def get_portfolio_data_health(db: Session = Depends(get_db)) -> DataHealthOut:
    """The engine's warnings and the operational ones (backup, broker
    statements, quotes) grouped, in Portuguese, split into what needs action
    and what is known and accepted."""
    health = portfolio_health(db)
    return DataHealthOut(
        warnings=health.warnings,
        issues=[vars(issue) for issue in health.issues],
    )


@router.get("/allocation", response_model=AllocationOut)
def get_portfolio_allocation(
    contribution: Decimal = Query(Decimal("0"), ge=0),
    db: Session = Depends(get_db),
) -> AllocationOut:
    """The five allocation buckets against the user's targets and, for a
    contribution in BRL, how to split it (contribution only). Values are the
    very ones /portfolio shows, grouped."""
    portfolio = get_portfolio(db)
    values, warnings = allocation_values(portfolio)
    result = build_allocation(
        db, values, contribution, warnings, holdings=allocation_holdings(portfolio)
    )
    return AllocationOut.model_validate(result, from_attributes=True)


def allocation_holdings(portfolio: PortfolioOut) -> dict[str, dict[str, Holding]]:
    """Each bucket's assets with value and quantity, custodies summed."""
    holdings: dict[str, dict[str, Holding]] = {key: {} for key in BUCKETS}
    for position in portfolio.positions:
        key = bucket_of(position.market, position.asset_class)
        if key is None or position.market_value_brl is None:
            continue
        holding = holdings[key].setdefault(position.ticker, Holding(ZERO, ZERO))
        holding.value_brl += position.market_value_brl
        holding.quantity += position.quantity
    return holdings


def allocation_values(portfolio: PortfolioOut) -> tuple[dict[str, Decimal], list[str]]:
    """The five buckets' values in BRL, from the very positions /portfolio
    shows."""
    values = {key: ZERO for key in BUCKETS}
    warnings: list[str] = []
    for position in portfolio.positions:
        key = bucket_of(position.market, position.asset_class)
        if key is None:
            continue
        if position.market_value_brl is None:
            warnings.append(f"{position.ticker}: sem valor em R$; fora da alocação")
            continue
        values[key] += position.market_value_brl
    return values, warnings


@router.put("/allocation/targets", response_model=AllocationOut)
def put_portfolio_allocation_targets(
    payload: AllocationTargetsIn, db: Session = Depends(get_db)
) -> AllocationOut:
    """Replace the targets (fractions summing to 1; empty clears them)."""
    try:
        save_targets(db, payload.targets)
    except TargetsError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return get_portfolio_allocation(Decimal("0"), db)


@router.put("/allocation/asset-targets", response_model=AllocationOut)
def put_portfolio_allocation_asset_targets(
    payload: AllocationAssetTargetsIn, db: Session = Depends(get_db)
) -> AllocationOut:
    """Replace one bucket's per-asset targets (shares of the bucket summing
    to 1, for assets held in it; empty clears them)."""
    held = set(allocation_holdings(get_portfolio(db)).get(payload.bucket, {}))
    try:
        save_asset_targets(db, payload.bucket, payload.targets, held)
    except TargetsError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return get_portfolio_allocation(Decimal("0"), db)


@router.get("/income-calendar", response_model=IncomeCalendarOut)
def get_portfolio_income_calendar(db: Session = Depends(get_db)) -> IncomeCalendarOut:
    """Income still to be received (declared to B3, quantity on the record
    date x rate) and the next twelve months projected from the book's own
    last twelve, rescaled to today's positions. Net of tax; reads only what
    is already stored."""
    return IncomeCalendarOut.model_validate(build_income_calendar(db), from_attributes=True)


@router.get("/returns-summary", response_model=ReturnSummaryOut)
def get_portfolio_returns_summary(db: Session = Depends(get_db)) -> ReturnSummaryOut:
    """The whole portfolio's return three ways, since inception and over the
    last 12 months: money-weighted (TIR, what the money earned a year),
    time-weighted (TWR, the figure comparable to an index) and the gain in
    BRL over the net contributions.

    TIR and gain end on the patrimony /portfolio shows (live quotes), so
    they add up with the Dashboard's headline; on a day crypto moves a few
    percent the engine's last close can sit hundreds of reais away. The
    TWR ends on the last closes, like the benchmark series."""
    live_total = get_portfolio(db).total_market_value_brl
    return ReturnSummaryOut(
        windows=[
            ReturnWindowOut(
                key=w.key,
                start=w.start,
                end=w.end,
                twr_pct=w.twr_pct,
                twr_annual_pct=w.twr_annual_pct,
                irr_annual_pct=w.irr_annual_pct,
                gain_brl=_cents(w.gain_brl),
                net_contributions_brl=_cents(w.net_contributions_brl),
                cdi_value_brl=_cents(w.cdi_value_brl) if w.cdi_value_brl is not None else None,
                cdi_irr_annual_pct=w.cdi_irr_annual_pct,
                ipca_value_brl=_cents(w.ipca_value_brl) if w.ipca_value_brl is not None else None,
                ipca_irr_annual_pct=w.ipca_irr_annual_pct,
                real_irr_annual_pct=w.real_irr_annual_pct,
                ipca_month=w.ipca_month,
                dietz_pct=w.dietz_pct,
            )
            for w in build_return_summary(db, live_total)
        ]
    )


@router.get("/attribution", response_model=AttributionOut | None)
def get_portfolio_attribution(
    period: str = "1A", db: Session = Depends(get_db)
) -> AttributionOut | None:
    """The window's gain split into price, sales, income, dollar and costs,
    by asset and by portfolio. Closes on the same live patrimony as
    /returns-summary, so both show one gain."""
    live: dict[str, Decimal] = {}
    for position in get_portfolio(db).positions:
        if position.market_value_brl is not None:
            live[position.ticker] = live.get(position.ticker, ZERO) + position.market_value_brl
    result = build_attribution(db, period, live)
    if result is None:
        return None

    def cents(parts: Parts) -> dict[str, Decimal]:
        # The gain is the sum of the rounded parts, so the column adds up.
        rounded = {name: _cents(getattr(parts, name)) for name in PARTS}
        return {**rounded, "gain_brl": sum(rounded.values(), ZERO)}

    def row(entry: AttributionRow) -> AttributionRowOut:
        return AttributionRowOut(
            key=entry.key,
            label=entry.label,
            section=entry.section,
            is_open=entry.is_open,
            **cents(entry.parts),
        )

    return AttributionOut(
        period=result.period,
        start=result.start,
        end=result.end,
        total=AttributionPartsOut(**cents(result.total)),
        sections=[row(entry) for entry in result.sections],
        assets=[row(entry) for entry in result.assets],
    )


@router.get("/correlation", response_model=CorrelationOut)
def get_portfolio_correlation(
    period: str = "1A",
    segment: str | None = None,
    db: Session = Depends(get_db),
) -> CorrelationOut:
    """Correlation matrix of daily returns between the portfolio's priced
    assets, from cached closes. `segment` optionally narrows to br/us/
    crypto."""
    result = build_correlation(db, period, segment)
    return CorrelationOut(
        period=result.period,
        segment=result.segment,
        tickers=result.tickers,
        matrix=result.matrix,
        warnings=result.warnings,
    )


@router.get("/capm", response_model=CapmOut)
def get_portfolio_capm(
    period: str = "1A",
    db: Session = Depends(get_db),
) -> CapmOut:
    """CAPM metrics (beta, annualised Jensen alpha, Pearson correlation) per
    segment, against each segment's benchmark and risk-free, over a window
    (6M/1A/2A/MAX). Every coefficient carries its benchmark/risk-free/period/
    frequency labels so no figure is shown without its assumptions."""
    result = build_capm(db, period)
    return CapmOut(
        period=result.period,
        period_label=result.period_label,
        frequency=result.frequency,
        segments=[
            CapmSegmentOut(
                key=m.key,
                label=m.label,
                benchmark_label=m.benchmark_label,
                risk_free_label=m.risk_free_label,
                period=m.period,
                period_label=m.period_label,
                frequency=m.frequency,
                beta=m.beta,
                alpha_annual_pct=m.alpha_annual_pct,
                correlation=m.correlation,
                observations=m.observations,
                note=m.note,
                warnings=m.warnings,
            )
            for m in result.segments
        ],
        warnings=result.warnings,
    )


@router.get("/risk", response_model=RiskOut)
def get_portfolio_risk(
    period: str = "1A",
    group_by: str = "sector",
    db: Session = Depends(get_db),
) -> RiskOut:
    """Consolidated risk terminal: volatility/Sharpe/Sortino/drawdown/VaR/
    CVaR/beta/concentration for the whole portfolio, plus a sector or
    sub-setor breakdown (`group_by=sector|subsector`) with basket
    volatility and risk contribution, stress scenarios and a fixed-income-
    specific concentration lens. Renda fixa privada is excluded from every
    price-based figure (marked at cost, not mark-to-market)."""
    result = build_risk(db, period, group_by)
    return RiskOut(
        period=result.period,
        period_label=result.period_label,
        group_by=result.group_by,
        overall=RiskOverallOut(**vars(result.overall)),
        drawdown_series=[RiskPointOut(date=p.date, value=p.value) for p in result.drawdown_series],
        rolling_volatility_21d=[
            RiskPointOut(date=p.date, value=p.value) for p in result.rolling_volatility_21d
        ],
        rolling_volatility_63d=[
            RiskPointOut(date=p.date, value=p.value) for p in result.rolling_volatility_63d
        ],
        daily_returns=[RiskPointOut(date=p.date, value=p.value) for p in result.daily_returns],
        groups=[RiskGroupOut(**vars(g)) for g in result.groups],
        group_correlation=GroupCorrelationOut(
            labels=result.group_correlation.labels, matrix=result.group_correlation.matrix
        ),
        risk_universe_coverage_pct=result.risk_universe_coverage_pct,
        var_horizons=[VarHorizonOut(**vars(v)) for v in result.var_horizons],
        benchmark_comparison=[
            BenchmarkComparisonOut(**vars(b)) for b in result.benchmark_comparison
        ],
        risk_return=RiskReturnOut(
            risk_free_label=result.risk_return.risk_free_label,
            risk_free_annual_pct=result.risk_return.risk_free_annual_pct,
            assets=[RiskReturnPointOut(**vars(p)) for p in result.risk_return.assets],
            groups=[RiskReturnPointOut(**vars(p)) for p in result.risk_return.groups],
            segments=[RiskReturnPointOut(**vars(p)) for p in result.risk_return.segments],
            portfolio=(
                RiskReturnPointOut(**vars(result.risk_return.portfolio))
                if result.risk_return.portfolio is not None
                else None
            ),
            benchmarks=[RiskReturnPointOut(**vars(p)) for p in result.risk_return.benchmarks],
        ),
        stress_scenarios=[StressScenarioOut(**vars(s)) for s in result.stress_scenarios],
        fixed_income=(
            FixedIncomeRiskOut(
                total_brl=result.fixed_income.total_brl,
                by_indexer=[IndexerSliceOut(**vars(s)) for s in result.fixed_income.by_indexer],
                by_institution=[
                    InstitutionSliceOut(**vars(s)) for s in result.fixed_income.by_institution
                ],
                hhi_institution=result.fixed_income.hhi_institution,
            )
            if result.fixed_income is not None
            else None
        ),
        warnings=[readable(warning) for warning in result.warnings],
    )


@router.get("/frontier", response_model=FrontierOut)
def get_portfolio_frontier(
    method: str = "shrunk",
    max_weight: float = Query(DEFAULT_MAX_WEIGHT, ge=0.2, le=1.0),
    er_br_stocks: float | None = None,
    er_fii: float | None = None,
    er_rf: float | None = None,
    er_us: float | None = None,
    er_crypto: float | None = None,
    db: Session = Depends(get_db),
) -> FrontierOut:
    """Long-only efficient frontier over the five allocation classes, with
    minimum variance, risk parity, maximum Sharpe (vs CDI) and the current
    and target books. `method=shrunk` (default) uses Bayes-Stein expected
    returns, `historical` the raw sample means; `er_<class>` overrides a
    class's expected annual return (fraction) with the caller's own."""
    overrides = {
        key: value
        for key, value in (
            ("br_stocks", er_br_stocks),
            ("fii", er_fii),
            ("rf", er_rf),
            ("us", er_us),
            ("crypto", er_crypto),
        )
        if value is not None
    }
    return FrontierOut.model_validate(build_frontier(db, method, max_weight, overrides))


@router.get("/projection", response_model=ProjectionOut)
def get_portfolio_projection(
    years: int = Query(10, ge=1, le=40),
    monthly: Decimal | None = Query(None, ge=0),
    allocation: str = "target",
    expected_return: float | None = Query(None, gt=-0.5, lt=1.0),
    cdi_annual: float | None = Query(None, ge=0, lt=1.0),
    paths: int = Query(DEFAULT_PATHS, ge=100, le=20000),
    db: Session = Depends(get_db),
) -> ProjectionOut:
    """Monte Carlo of the patrimony `years` ahead with a monthly
    contribution (default: the last 12 months' net new money / 12), against
    the same contributions in CDI (default: the trailing 12-month CDI).
    Months are drawn from the allocation's own history, recentred on the
    expected return (default: Bayes-Stein, as in /frontier). Seeded, so the
    same inputs give the same answer."""
    return ProjectionOut.model_validate(
        build_projection(db, years, monthly, allocation, expected_return, cdi_annual, paths)
    )


@router.get("/dca", response_model=DcaOut)
def get_portfolio_dca(
    installments: str = "3,6,12", db: Session = Depends(get_db)
) -> DcaOut:
    """Lump sum x parcelado over every start day in each class's history
    (and the target mix), the waiting cash earning CDI. `installments` is a
    comma-separated list of monthly installment counts (2-24)."""
    counts = sorted(
        {int(n) for n in installments.split(",") if n.strip().isdigit() and 2 <= int(n) <= 24}
    )
    if not counts:
        raise HTTPException(status_code=422, detail="installments: informe de 2 a 24 parcelas")
    return DcaOut.model_validate(build_dca(db, tuple(counts)))


@router.get("", response_model=PortfolioOut)
def get_portfolio(db: Session = Depends(get_db)) -> PortfolioOut:
    transactions = db.execute(select(Transaction)).scalars().all()
    computed = compute_positions(transactions)
    warnings = list(computed.warnings)
    open_positions = sorted(
        (p for p in computed.positions.values() if p.is_open),
        key=lambda p: (p.ticker, p.custody.value if p.custody else ""),
    )

    # FX is fetched lazily, at most once per request, only if some value
    # needs conversion to BRL.
    fx: FxResult | None = None
    fx_attempted = False

    def usd_rate() -> FxResult | None:
        nonlocal fx, fx_attempted
        if not fx_attempted:
            fx_attempted = True
            fx = get_usd_brl(db, datetime.now(timezone.utc).date())
        return fx

    income = _income_summary(db, transactions)

    positions_out: list[PositionOut] = []
    total = ZERO
    total_day_change = ZERO
    any_day_change = False
    segment_totals: dict[Market, Decimal] = {}
    segment_counts: dict[Market, int] = {}
    segment_rows: list[SegmentRow] = []
    for position in open_positions:
        out = _build_position(
            db, position, usd_rate, warnings, income.last_12m_by_ticker
        )
        positions_out.append(out)
        segment_counts[out.market] = segment_counts.get(out.market, 0) + 1
        if out.market_value_brl is not None:
            total += out.market_value_brl
            segment_totals[out.market] = (
                segment_totals.get(out.market, ZERO) + out.market_value_brl
            )
        if out.day_change_brl is not None:
            total_day_change += out.day_change_brl
            any_day_change = True
        key = segment_of(out.market, out.asset_class)
        if key is not None:
            # FX already attempted for the market value above; convert cost
            # without re-warning (a throwaway sink).
            cost_brl = _to_brl(out.total_cost, out.currency, usd_rate, [], out.ticker)
            segment_rows.append(SegmentRow(key, out.market_value_brl, cost_brl))

    previous_total = total - total_day_change
    day_change_pct = (
        total_day_change / previous_total
        if any_day_change and previous_total > 0
        else None
    )

    usd_segment_totals = _apply_usd_view(db, transactions, positions_out, warnings)

    cash = current_cash(db)
    cash_brl = cash.brl or ZERO
    if cash.usd:
        cash_brl += _to_brl(cash.usd, "USD", usd_rate, warnings, "Caixa em dólar") or ZERO

    return PortfolioOut(
        total_market_value_brl=_cents(total),
        net_worth_brl=_cents(total + cash_brl),
        cash=CashOut(
            brl=_cents(cash.brl) if cash.brl is not None else None,
            brl_as_of=cash.brl_as_of,
            usd=_cents(cash.usd) if cash.usd is not None else None,
            usd_as_of=cash.usd_as_of,
        ),
        day_change_brl=_cents(total_day_change) if any_day_change else None,
        day_change_pct=(
            day_change_pct.quantize(Decimal("0.000001"))
            if day_change_pct is not None
            else None
        ),
        income_ytd_brl=_cents(income.ytd_brl),
        income_12m_brl=_cents(income.last_12m_brl),
        dy_12m_pct=(
            (income.last_12m_brl / total).quantize(Decimal("0.000001"))
            if total > 0
            else None
        ),
        segments=[
            SegmentOut(
                market=market,
                total_brl=_cents(segment_totals.get(market, ZERO)),
                position_count=count,
            )
            for market, count in sorted(
                segment_counts.items(), key=lambda kv: kv[0].value
            )
        ],
        segment_summaries=[
            _segment_summary_out(summary, usd_segment_totals)
            for summary in aggregate_segments(segment_rows)
        ],
        usd_brl_rate=fx.rate if fx else None,
        usd_brl_date=fx.rate_date if fx else None,
        fx_stale=fx.stale if fx else False,
        positions=positions_out,
        warnings=warnings,
    )


@router.get("/usdbrl-market", response_model=UsdBrlMarketOut)
def get_usdbrl_market(db: Session = Depends(get_db)) -> UsdBrlMarketOut:
    """Commercial (delayed) USD/BRL market quote for the EUA page header.

    This is the market dollar, not the PTAX used in the portfolio cost basis.
    On a fetch failure the last cached value is returned with stale=True, or an
    empty payload if nothing was ever cached."""
    result = get_usdbrl_market_rate(db)
    if result is None:
        return UsdBrlMarketOut(stale=True)
    return UsdBrlMarketOut(
        rate=result.price,
        quote_date=result.quote_date,
        fetched_at=result.fetched_at,
        source=result.source,
        stale=result.stale,
    )


def _apply_usd_view(
    db: Session,
    transactions: list[Transaction],
    positions_out: list[PositionOut],
    warnings: list[str],
) -> dict[str, dict[str, Decimal]]:
    """Fill the USD fields of the EUA/Cripto positions and return per-segment
    USD totals (market value + cost) for the section summaries.

    EUA is USD-native (the existing fields are already USD). Cripto cost is
    recomputed in USD via each transaction's PTAX; its market value uses the
    Binance USDT quote.
    """
    totals: dict[str, dict[str, Decimal]] = {}

    def acc(seg: str, mv: Decimal | None, cost: Decimal) -> None:
        bucket = totals.setdefault(seg, {"mv": ZERO, "cost": ZERO, "priced": ZERO})
        bucket["cost"] += cost
        if mv is not None:
            bucket["mv"] += mv
            bucket["priced"] += 1

    # Crypto USD cost basis: reprice every crypto buy/sell by its date's PTAX.
    usd_positions: dict[tuple, Position] = {}
    try:
        usd_positions = compute_positions(
            to_usd_transactions(db, transactions)
        ).positions
    except FxUnavailable as exc:
        warnings.append(f"Seção em USD indisponível: {exc}")
        return totals

    for out in positions_out:
        if out.market is Market.us:
            out.usd_average_price = out.average_price
            out.usd_total_cost = out.total_cost
            out.usd_market_value = out.market_value
            out.usd_unrealized_pnl = out.unrealized_pnl
            acc("us", out.market_value, out.total_cost)
        elif out.market is Market.crypto:
            upos = usd_positions.get((out.ticker, out.custody))
            quote = get_crypto_usd_quote(db, out.ticker, live=False)
            if upos is not None:
                out.usd_average_price = upos.average_price
                out.usd_total_cost = upos.total_cost
                if quote is not None:
                    out.usd_market_value = (out.quantity * quote.price).quantize(CENTS)
                    out.usd_unrealized_pnl = (
                        out.usd_market_value - upos.total_cost
                    ).quantize(CENTS)
                acc("crypto", out.usd_market_value, upos.total_cost)
    return totals


def _segment_summary_out(summary, usd_totals: dict[str, dict[str, Decimal]]):
    base = vars(summary)
    bucket = usd_totals.get(summary.key)
    if bucket is None:
        return SegmentSummaryOut(**base)
    mv, cost = bucket["mv"], bucket["cost"]
    pnl = mv - cost
    pct = (pnl / cost) if cost > 0 else None
    return SegmentSummaryOut(
        **base,
        display_currency="USD",
        usd_total=mv.quantize(CENTS),
        usd_cost=cost.quantize(CENTS),
        usd_unrealized_pnl=pnl.quantize(CENTS),
        usd_pnl_pct=pct.quantize(Decimal("0.000001")) if pct is not None else None,
    )


def _build_position(
    db: Session,
    position: Position,
    usd_rate: Callable[[], FxResult | None],
    warnings: list[str],
    income_12m_by_ticker: dict[tuple[str, str], Decimal],
) -> PositionOut:
    meta = get_asset_meta(db, position.ticker, position.market, position.asset_class)
    income_12m = income_12m_by_ticker.get(
        (position.ticker, position.currency), ZERO
    )
    indexer = (
        resolve_indexer(position.ticker, position.asset_name, position.indexer)
        if position.asset_class is AssetClass.fixed_income
        else None
    )
    base = dict(
        ticker=position.ticker,
        asset_name=position.asset_name,
        asset_class=position.asset_class,
        market=position.market,
        institution=position.institution,
        custody=position.custody,
        indexer=indexer,
        sector=meta.sector,
        country=meta.country,
        currency=position.currency,
        quantity=position.quantity,
        average_price=position.average_price,
        total_cost=position.total_cost,
        realized_pnl=position.realized_pnl,
        income=position.income,
        income_12m=income_12m,
    )

    quote = get_quote(
        db, position.ticker, position.market, position.asset_class, live=False
    )
    if quote is None:
        if position.asset_class is not AssetClass.fixed_income:
            warnings.append(
                f"{position.ticker}: sem cotação em nenhuma fonte; valorado a custo"
            )
        elif parse_bond_ticker(position.ticker) is not None:
            # A Tesouro Direto bond we could not price (source down or no
            # match); private fixed income is expected to stay at cost.
            warnings.append(
                f"{position.ticker}: título do Tesouro sem preço na fonte; "
                "valorado a custo"
            )
        market_value_brl = _to_brl(
            position.total_cost, position.currency, usd_rate, warnings, position.ticker
        )
        return PositionOut(
            **base,
            priced=False,
            market_value_brl=_cents(market_value_brl),
        )

    market_value = position.quantity * quote.price
    market_value_brl = _to_brl(
        market_value, quote.currency, usd_rate, warnings, position.ticker
    )
    # Unrealized P&L only makes sense when quote and cost share a currency
    # (e.g. crypto bought with USDT is quoted in BRL by Binance).
    unrealized = (
        market_value - position.total_cost
        if quote.currency == position.currency
        else None
    )
    # DY = trailing-12m income over current market value, both in the
    # position's native currency (the ratio is currency-free, so it holds in
    # the BRL and USD views alike). Fixed income has no DY by definition;
    # a quote in another currency would mix numerator and denominator.
    dy_12m_pct = (
        (income_12m / market_value).quantize(Decimal("0.000001"))
        if position.asset_class is not AssetClass.fixed_income
        and quote.currency == position.currency
        and market_value > 0
        else None
    )

    day_change_brl: Decimal | None = None
    day_change_pct: Decimal | None = None
    previous_close = get_previous_close(db, position.ticker, quote.quote_date)
    if previous_close is not None and previous_close > 0:
        change = position.quantity * (quote.price - previous_close)
        day_change_brl = _to_brl(
            change, quote.currency, usd_rate, warnings, position.ticker
        )
        day_change_pct = (quote.price - previous_close) / previous_close

    return PositionOut(
        **base,
        priced=True,
        quote_price=quote.price,
        quote_currency=quote.currency,
        quote_date=quote.quote_date,
        quote_fetched_at=quote.fetched_at,
        quote_stale=quote.stale,
        market_value=_cents(market_value),
        market_value_brl=_cents(market_value_brl),
        unrealized_pnl=_cents(unrealized),
        dy_12m_pct=dy_12m_pct,
        day_change_brl=_cents(day_change_brl),
        day_change_pct=(
            day_change_pct.quantize(Decimal("0.000001"))
            if day_change_pct is not None
            else None
        ),
    )


INCOME_OPS = (Operation.dividend, Operation.jcp, Operation.yield_)


@dataclass
class IncomeSummary:
    ytd_brl: Decimal
    last_12m_brl: Decimal
    # Trailing-12m income per (ticker, currency), in the payment's own
    # currency — the per-position DY numerator (no FX involved).
    last_12m_by_ticker: dict[tuple[str, str], Decimal]


def _income_summary(db: Session, transactions: list[Transaction]) -> IncomeSummary:
    """Income received YTD and in the trailing 12 months, in one pass.

    BRL totals: USD income (Avenue) converts at the PTAX of each payment's
    own date — the same get_usd_brl source and per-date convention the
    contributions endpoint uses — never today's rate. One lookup per
    distinct date (memoized, None included); a date with no FX available
    silently excludes that payment from the BRL sums, matching
    contributions. The per-ticker map is kept in the payment's currency,
    so it never loses rows to missing FX.
    """
    # Not the UTC date: on 31 December after 21:00 it is already next year
    # and the year's income would read zero.
    today = today_sp()
    year_start = date(today.year, 1, 1)
    twelve_months_ago = today - timedelta(days=365)
    cutoff = min(year_start, twelve_months_ago)
    rates: dict[date, Decimal | None] = {}
    ytd = ZERO
    last_12m = ZERO
    by_ticker: dict[tuple[str, str], Decimal] = {}
    for tx in transactions:
        if tx.operation not in INCOME_OPS or tx.date < cutoff:
            continue
        amount = tx.total_value or ZERO
        in_12m = tx.date >= twelve_months_ago
        if in_12m:
            key = (tx.ticker, tx.currency)
            by_ticker[key] = by_ticker.get(key, ZERO) + amount
        if tx.currency == "BRL":
            brl = amount
        elif tx.currency == "USD":
            if tx.date not in rates:
                fx = get_usd_brl(db, tx.date)
                rates[tx.date] = fx.rate if fx is not None else None
            rate = rates[tx.date]
            brl = amount * rate if rate is not None else None
        else:
            brl = None
        if brl is None:
            continue
        if tx.date >= year_start:
            ytd += brl
        if in_12m:
            last_12m += brl
    return IncomeSummary(ytd, last_12m, by_ticker)


def _to_brl(
    amount: Decimal,
    currency: str,
    usd_rate: Callable[[], FxResult | None],
    warnings: list[str],
    ticker: str,
) -> Decimal | None:
    if currency == "BRL":
        return amount
    if currency == "USD":
        fx = usd_rate()
        if fx is not None:
            return amount * fx.rate
        warnings.append(
            f"{ticker}: sem câmbio USD/BRL; fora do total em R$"
        )
        return None
    warnings.append(f"{ticker}: sem fonte de câmbio para {currency}; fora do total em R$")
    return None


def _cents(value: Decimal | None) -> Decimal | None:
    if value is None:
        return None
    return value.quantize(CENTS, rounding=ROUND_HALF_UP)
