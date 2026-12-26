"""Response models for the planning analyses (see app/services/planning.py).
Every `_pct` field is a fraction (0-1), like the rest of the API."""

from datetime import date
from decimal import Decimal

from pydantic import BaseModel, ConfigDict


class _FromService(BaseModel):
    model_config = ConfigDict(from_attributes=True)


class ClassStatOut(_FromService):
    key: str
    label: str
    historical_return_annual_pct: float
    expected_return_annual_pct: float
    volatility_annual_pct: float


class FrontierPortfolioOut(_FromService):
    key: str
    label: str
    volatility_annual_pct: float
    expected_return_annual_pct: float
    sharpe: float | None = None
    weights: dict[str, float]
    risk_contributions: dict[str, float]


class FrontierPointOut(_FromService):
    volatility_annual_pct: float
    expected_return_annual_pct: float
    weights: dict[str, float]


class FrontierOut(_FromService):
    method: str
    window_start: date | None = None
    window_end: date | None = None
    observations: int
    # Bayes-Stein intensity: 0 keeps each class's own mean, 1 gives every
    # class the minimum-variance portfolio's mean. None for "historical".
    shrinkage: float | None = None
    max_weight: float
    risk_free_annual_pct: float | None = None
    classes: list[ClassStatOut]
    correlation: list[list[float]]
    frontier: list[FrontierPointOut]
    portfolios: list[FrontierPortfolioOut]
    warnings: list[str]


class ProjectionYearOut(_FromService):
    year: int
    contributed_brl: Decimal
    p10_brl: Decimal
    p25_brl: Decimal
    p50_brl: Decimal
    p75_brl: Decimal
    p90_brl: Decimal
    cdi_brl: Decimal


class ProjectionOut(_FromService):
    allocation: str
    years: int
    paths: int
    initial_brl: Decimal
    monthly_contribution_brl: Decimal
    expected_return_annual_pct: float | None = None
    volatility_annual_pct: float | None = None
    cdi_annual_pct: float | None = None
    weights: dict[str, float]
    sample_start: date | None = None
    sample_end: date | None = None
    sample_months: int
    prob_above_cdi: float | None = None
    prob_below_contributed: float | None = None
    yearly: list[ProjectionYearOut]
    warnings: list[str]


class DcaRowOut(_FromService):
    key: str
    label: str
    installments: int
    windows: int
    # Share of start days on which investing everything at once ended
    # ahead; advantages are lump-sum value / parcelado value - 1.
    lump_sum_win_share: float
    mean_advantage_pct: float
    median_advantage_pct: float
    p10_advantage_pct: float
    p90_advantage_pct: float
    first_start: date
    last_start: date


class DcaOut(_FromService):
    month_days: int
    rows: list[DcaRowOut]
    warnings: list[str]
