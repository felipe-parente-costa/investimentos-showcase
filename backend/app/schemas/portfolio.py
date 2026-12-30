from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel

from app.models.enums import AssetClass, Custody, Indexer, Market
from app.schemas.transactions import TransactionOut


class PositionOut(BaseModel):
    ticker: str
    asset_name: str | None
    asset_class: AssetClass
    market: Market
    institution: str | None = None
    custody: Custody | None = None
    # Resolved fixed-income indexer (manual override or derived); None for
    # non-fixed-income.
    indexer: Indexer | None = None
    sector: str | None = None
    country: str | None = None
    currency: str
    quantity: Decimal
    average_price: Decimal
    total_cost: Decimal
    realized_pnl: Decimal
    income: Decimal
    # priced=False means no quote source (e.g. fixed income) or fetch failed
    # with an empty cache; the position is then valued at cost.
    priced: bool
    quote_price: Decimal | None = None
    quote_currency: str | None = None
    quote_date: date | None = None
    quote_fetched_at: datetime | None = None
    quote_stale: bool = False
    market_value: Decimal | None = None
    market_value_brl: Decimal | None = None
    unrealized_pnl: Decimal | None = None
    day_change_brl: Decimal | None = None
    day_change_pct: Decimal | None = None
    # Trailing-12-month income in the position's own currency, and the
    # dividend yield it implies over the current market value (both sides in
    # the native currency, so the ratio holds in the BRL and USD views).
    # dy is None for fixed income (no DY by definition) and unpriced positions.
    income_12m: Decimal = Decimal("0")
    dy_12m_pct: Decimal | None = None
    # USD view (EUA/Cripto sections): cost basis uses each transaction's PTAX,
    # market value uses native USD quotes. Null where USD is not applicable.
    usd_average_price: Decimal | None = None
    usd_total_cost: Decimal | None = None
    usd_market_value: Decimal | None = None
    usd_unrealized_pnl: Decimal | None = None


class ListedAssetOut(BaseModel):
    """An asset the book holds or held; amounts in its own currency."""

    ticker: str
    asset_name: str | None
    asset_class: AssetClass
    market: Market
    section: str | None
    currency: str
    is_open: bool
    first_date: date
    last_held: date | None
    realized_pnl: Decimal
    income: Decimal


class HistoryPointOut(BaseModel):
    date: date
    total_brl: Decimal
    twr_index: Decimal
    contributed_brl: Decimal  # money in minus money out, accumulated


class PortfolioHistoryOut(BaseModel):
    points: list[HistoryPointOut]
    warnings: list[str]


class ReturnWindowOut(BaseModel):
    key: str  # "max" | "12m" | "month"
    start: date
    end: date
    # Fractions (0-1), like every other _pct in the schema.
    twr_pct: float
    twr_annual_pct: float | None
    irr_annual_pct: float | None
    gain_brl: Decimal
    net_contributions_brl: Decimal
    # Same flows, same dates, in CDI: the patrimony it would be now and that
    # book's TIR. None when CDI does not cover the window.
    cdi_value_brl: Decimal | None = None
    cdi_irr_annual_pct: float | None = None
    # Same flows corrected by IPCA, and the TIR above inflation. Days after
    # `ipca_month` (the last one published) repeat its rate.
    ipca_value_brl: Decimal | None = None
    ipca_irr_annual_pct: float | None = None
    real_irr_annual_pct: float | None = None
    ipca_month: date | None = None
    # Gain over the money at work (Modified Dietz), the rate that goes with
    # gain_brl; the one the month's change shows.
    dietz_pct: float | None = None


class ReturnSummaryOut(BaseModel):
    windows: list[ReturnWindowOut]


class AttributionPartsOut(BaseModel):
    """gain = price + realized + income + fx + costs + unexplained, exactly."""

    gain_brl: Decimal
    price_brl: Decimal  # what is still held, price change alone
    realized_brl: Decimal  # sales, over the value at the window's start
    income_brl: Decimal
    fx_brl: Decimal  # the dollar's move on what is priced in USD
    costs_brl: Decimal  # negative
    unexplained_brl: Decimal  # book corrections booked away from the close


class AttributionRowOut(AttributionPartsOut):
    key: str  # ticker, or br | us | crypto | rf
    label: str | None
    section: str
    is_open: bool


class AttributionOut(BaseModel):
    period: str
    start: date
    end: date
    total: AttributionPartsOut
    sections: list[AttributionRowOut]
    assets: list[AttributionRowOut]  # largest gain first


class HealthIssueOut(BaseModel):
    key: str
    severity: str  # "warning" (act on it) | "info" (known and accepted)
    title: str
    explanation: str
    items: list[str]


class DataHealthOut(BaseModel):
    warnings: int  # items needing action
    issues: list[HealthIssueOut]


class AllocationAssetOut(BaseModel):
    ticker: str
    value_brl: Decimal
    price_brl: Decimal | None
    share_pct: Decimal | None
    target_pct: Decimal | None
    deviation_pct: Decimal | None
    contribution_brl: Decimal | None
    share_after_pct: Decimal | None


class AllocationBucketOut(BaseModel):
    key: str
    label: str
    value_brl: Decimal
    weight_pct: Decimal | None
    target_pct: Decimal | None
    deviation_pct: Decimal | None
    deviation_brl: Decimal | None
    contribution_brl: Decimal
    weight_after_pct: Decimal | None
    deviation_after_pct: Decimal | None
    has_asset_targets: bool
    assets: list[AllocationAssetOut]


class AllocationOut(BaseModel):
    """Where the portfolio stands against the user's targets, and how a
    contribution should be split to close the gap (contribution only: no
    sale is ever suggested). Every _pct is a fraction 0-1."""

    total_brl: Decimal
    contribution_brl: Decimal
    has_targets: bool
    targets_updated_at: datetime | None
    drift_pct: Decimal | None
    drift_tolerance_pct: Decimal
    buckets: list[AllocationBucketOut]
    warnings: list[str]


class AllocationAssetTargetsIn(BaseModel):
    bucket: str
    # ticker -> fraction 0-1 of the bucket; empty clears the bucket's set.
    targets: dict[str, Decimal]


class AllocationTargetsIn(BaseModel):
    # bucket -> fraction 0-1; empty clears the targets.
    targets: dict[str, Decimal]


class AnnouncedPaymentOut(BaseModel):
    ticker: str
    kind: str  # dividend | jcp | yield | other
    record_date: date
    payment_date: date | None
    quantity: Decimal
    rate: Decimal
    gross_brl: Decimal
    net_brl: Decimal


class IncomeMonthOut(BaseModel):
    month: str  # YYYY-MM
    announced_brl: Decimal
    projected_brl: Decimal


class AssetIncomeOut(BaseModel):
    ticker: str
    asset_class: AssetClass
    market: Market
    currency: str
    quantity: Decimal
    received_12m: Decimal
    projected_12m: Decimal
    projected_12m_brl: Decimal
    yield_on_cost_pct: Decimal | None
    partial_history: bool


class IncomeCalendarOut(BaseModel):
    """What is declared and still to be paid (B3) and what the next twelve
    months look like if each asset repeats its last twelve. All net of tax."""

    as_of: date
    events_read_at: datetime | None
    usd_brl_rate: Decimal | None
    announced_total_brl: Decimal
    received_12m_brl: Decimal
    projected_12m_brl: Decimal
    announced: list[AnnouncedPaymentOut]
    months: list[IncomeMonthOut]
    assets: list[AssetIncomeOut]
    warnings: list[str]


class AssetPointOut(BaseModel):
    date: date
    close: Decimal | None
    average_price: Decimal | None
    quantity: Decimal
    value_brl: Decimal
    # Base 100 at the purchase, BRL, income included; None on days not held.
    return_index: Decimal | None
    benchmark_index: Decimal | None


class AssetTradeOut(BaseModel):
    date: date
    side: str  # "buy" | "sell"
    quantity: Decimal
    price: Decimal


class AssetSplitOut(BaseModel):
    date: date
    ratio: Decimal


class AssetDetailOut(BaseModel):
    """One asset end to end. Amounts in the asset's currency unless the
    field ends in _brl; `returns` (TWR, TIR, gain) is in BRL, FX included."""

    ticker: str
    asset_name: str | None
    asset_class: AssetClass
    market: Market
    currency: str
    institution: str | None
    sector: str | None
    is_open: bool
    first_date: date
    last_held: date | None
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
    dy_12m_pct: Decimal | None
    yield_on_cost_pct: Decimal | None
    value_brl: Decimal
    weight_pct: Decimal | None
    returns: ReturnWindowOut | None
    price_adjusted_by_source: bool
    benchmark: str | None  # cdi | ibov | ifix | sp500 | btc
    points: list[AssetPointOut]
    trades: list[AssetTradeOut]
    splits: list[AssetSplitOut]
    transactions: list[TransactionOut]


class ContributionMonthOut(BaseModel):
    month: str  # YYYY-MM
    aportes: Decimal
    vendas: Decimal
    rendimentos: Decimal


class ContributionsOut(BaseModel):
    months: list[ContributionMonthOut]


class PerformancePointOut(BaseModel):
    date: date
    carteira: Decimal
    cdi: Decimal | None = None
    ibov: Decimal | None = None
    sp500: Decimal | None = None
    btc: Decimal | None = None


class PerformanceOut(BaseModel):
    points: list[PerformancePointOut]
    warnings: list[str]


class ReturnPointOut(BaseModel):
    date: date
    return_pct: Decimal | None


class ReturnSeriesOut(BaseModel):
    key: str
    label: str
    kind: str  # "segment" | "benchmark"
    points: list[ReturnPointOut]


class ReturnsOut(BaseModel):
    period: str
    start: date | None
    series: list[ReturnSeriesOut]
    warnings: list[str]


class CorrelationOut(BaseModel):
    period: str
    segment: str | None
    tickers: list[str]
    matrix: list[list[float | None]]
    warnings: list[str]


class CapmSegmentOut(BaseModel):
    key: str
    label: str
    benchmark_label: str
    risk_free_label: str
    period: str
    period_label: str
    frequency: str
    beta: float | None = None
    alpha_annual_pct: float | None = None
    correlation: float | None = None
    observations: int
    note: str | None = None
    warnings: list[str]


class CapmOut(BaseModel):
    period: str
    period_label: str
    frequency: str
    segments: list[CapmSegmentOut]
    warnings: list[str]


class SegmentOut(BaseModel):
    market: Market
    total_brl: Decimal
    position_count: int


class RiskOverallOut(BaseModel):
    volatility_annual_pct: float | None = None
    trading_observations: int = 0
    sharpe: float | None = None
    sortino: float | None = None
    max_drawdown_pct: float | None = None
    max_drawdown_date: date | None = None
    max_drawdown_duration_days: int | None = None
    current_drawdown_pct: float | None = None
    current_drawdown_days: int | None = None
    var_hist_95_pct: float | None = None
    var_hist_95_brl: Decimal | None = None
    var_hist_99_pct: float | None = None
    var_hist_99_brl: Decimal | None = None
    var_parametric_95_pct: float | None = None
    cvar_hist_95_pct: float | None = None
    cvar_hist_95_brl: Decimal | None = None
    skewness: float | None = None
    kurtosis_excess: float | None = None
    beta_ibov: float | None = None
    beta_sp500: float | None = None
    tracking_error_cdi_pct: float | None = None
    observations: int
    hhi_position: float | None = None
    effective_positions: float | None = None
    top5_concentration_pct: float | None = None
    hhi_institution: float | None = None
    hhi_segment: float | None = None
    diversification_ratio: float | None = None
    usd_direct_exposure_pct: float | None = None
    total_value_brl: Decimal | None = None


class RiskPointOut(BaseModel):
    date: date
    value: float


class RiskGroupOut(BaseModel):
    key: str
    label: str
    weight_pct: float
    market_value_brl: Decimal
    position_count: int
    priced_position_count: int
    volatility_annual_pct: float | None = None
    risk_contribution_pct: float | None = None
    avg_intra_correlation: float | None = None


class GroupCorrelationOut(BaseModel):
    labels: list[str]
    matrix: list[list[float | None]]


class StressScenarioOut(BaseModel):
    key: str
    label: str
    shock_pct: float
    exposure_brl: Decimal
    beta: float
    beta_note: str | None = None
    impact_brl: Decimal | None = None
    impact_pct: float | None = None


class IndexerSliceOut(BaseModel):
    key: str
    label: str
    value_brl: Decimal
    weight_pct: float


class InstitutionSliceOut(BaseModel):
    label: str
    value_brl: Decimal
    weight_pct: float


class FixedIncomeRiskOut(BaseModel):
    total_brl: Decimal
    by_indexer: list[IndexerSliceOut]
    by_institution: list[InstitutionSliceOut]
    hhi_institution: float | None = None


class VarHorizonOut(BaseModel):
    days: int
    label: str
    var_hist_95_pct: float | None = None
    var_hist_95_brl: Decimal | None = None
    var_hist_99_pct: float | None = None
    var_hist_99_brl: Decimal | None = None
    cvar_hist_95_pct: float | None = None
    cvar_hist_95_brl: Decimal | None = None


class BenchmarkComparisonOut(BaseModel):
    key: str
    label: str
    months: int
    up_months: int
    down_months: int
    upside_capture: float | None = None
    downside_capture: float | None = None
    batting_average: float | None = None
    active_return_annual_pct: float | None = None
    tracking_error_annual_pct: float | None = None
    information_ratio: float | None = None


class RiskReturnPointOut(BaseModel):
    key: str
    label: str
    kind: str
    volatility_annual_pct: float
    return_annual_pct: float
    sharpe: float | None = None
    return_period_pct: float | None = None
    weight_pct: float | None = None
    market_value_brl: Decimal | None = None
    segment: str | None = None
    asset_class: str | None = None
    sector: str | None = None
    subsector: str | None = None
    observations: int = 0
    first_date: date | None = None
    partial_window: bool = False


class RiskReturnOut(BaseModel):
    risk_free_label: str
    risk_free_annual_pct: float | None = None
    assets: list[RiskReturnPointOut]
    groups: list[RiskReturnPointOut]
    segments: list[RiskReturnPointOut]
    portfolio: RiskReturnPointOut | None = None
    benchmarks: list[RiskReturnPointOut]


class RiskOut(BaseModel):
    period: str
    period_label: str
    group_by: str
    overall: RiskOverallOut
    drawdown_series: list[RiskPointOut]
    rolling_volatility_21d: list[RiskPointOut]
    rolling_volatility_63d: list[RiskPointOut]
    daily_returns: list[RiskPointOut]
    groups: list[RiskGroupOut]
    group_correlation: GroupCorrelationOut
    risk_universe_coverage_pct: float | None = None
    var_horizons: list[VarHorizonOut]
    benchmark_comparison: list[BenchmarkComparisonOut]
    risk_return: RiskReturnOut
    stress_scenarios: list[StressScenarioOut]
    fixed_income: FixedIncomeRiskOut | None = None
    warnings: list[str]


class SegmentSummaryOut(BaseModel):
    key: str
    label: str
    total_brl: Decimal
    cost_brl: Decimal
    unrealized_pnl_brl: Decimal
    pnl_pct: Decimal | None = None
    weight_pct: Decimal | None = None
    position_count: int
    # Display currency for this section: BRL for br/rf/total, USD for us/crypto.
    display_currency: str = "BRL"
    # USD totals for the EUA/Cripto sections (None for BRL sections).
    usd_total: Decimal | None = None
    usd_cost: Decimal | None = None
    usd_unrealized_pnl: Decimal | None = None
    usd_pnl_pct: Decimal | None = None


class UsdBrlMarketOut(BaseModel):
    # Commercial market USD/BRL (delayed, display-only) — not the cost PTAX.
    rate: Decimal | None = None
    quote_date: date | None = None
    fetched_at: datetime | None = None
    source: str | None = None
    stale: bool = False


class CashOut(BaseModel):
    """Money in the brokers' accounts; None where no balance is known."""

    brl: Decimal | None = None
    brl_as_of: date | None = None
    usd: Decimal | None = None
    usd_as_of: date | None = None


class PortfolioOut(BaseModel):
    # What is invested: the base of every return, weight and target.
    total_market_value_brl: Decimal
    # Invested plus cash: the patrimony the overview shows.
    net_worth_brl: Decimal
    cash: CashOut
    day_change_brl: Decimal | None = None
    day_change_pct: Decimal | None = None
    income_ytd_brl: Decimal = Decimal("0")
    # Trailing-12-month income in BRL and the portfolio-level dividend yield
    # (income_12m_brl / total market value); None when the total is zero.
    income_12m_brl: Decimal = Decimal("0")
    dy_12m_pct: Decimal | None = None
    segments: list[SegmentOut] = []
    segment_summaries: list[SegmentSummaryOut] = []
    usd_brl_rate: Decimal | None = None
    usd_brl_date: date | None = None
    fx_stale: bool = False
    positions: list[PositionOut]
    warnings: list[str]
