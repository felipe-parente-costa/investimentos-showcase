"""Planejamento: three forward-looking analyses on the five allocation
classes (the same buckets the user sets targets on, see `allocation.py`).

1. Efficient frontier (`build_frontier`): long-only Markowitz over the
   classes, plus the two portfolios that need no expected return at all —
   minimum variance and risk parity — and the current and target books
   placed on the same axes.
2. Monte Carlo projection (`build_projection`): the patrimony N years ahead
   with the monthly contribution, against the same contributions in CDI.
3. Lump sum × parcelado (`build_dca`): over every start day in history, how
   often investing a sum at once beat splitting it into monthly
   installments, with the money still waiting earning CDI.

Every series comes off the patrimony engine, the same way `risk.py` builds
them: one daily TWR series per ticker (proventos, splits and FX handled
once, in BRL), weighted into a class basket by today's market value. So a
class's history is "today's holdings, back-cast", which is what an
allocation decision about today's holdings needs.

Expected returns are the weak input of any mean-variance model, and the
book makes the point by itself: crypto compounded +24%/yr over its whole
history and -17%/yr over the last two years, the window where all five
classes coexist. Feeding raw sample means into the optimiser would chase
whichever class had the best two years. The default is the Bayes-Stein
estimator (Jorion, 1986), which pulls every class's mean toward the
minimum-variance portfolio's mean by a factor the data itself sets from
how noisy the means are relative to their spread. Measured on the real
book (770 common days) that factor is 0,87: the data cannot tell the
classes' expected returns apart, and the frontier says so instead of
inventing a winner. The raw historical means remain selectable, and the
caller may override any class's expected return with their own
assumption. Covariance, the input the data does estimate well, is always
the sample one.

Grid: the engine emits a point every calendar day, so annualisation is
365 throughout, as in `risk.py`. Statistics are floats; R$ amounts leave as
Decimal cents. Monte Carlo paths are statistical samples of a hypothetical
future, not ledger money: they are simulated in float and only the
reported percentiles are quantised.
"""

import math
import random
from dataclasses import dataclass, field
from datetime import date, timedelta
from decimal import ROUND_HALF_UP, Decimal
from typing import Iterator

from sqlalchemy import select
from sqlalchemy.orm import Session

from app.models.transaction import Transaction
from app.services.allocation import BUCKET_LABELS, BUCKETS, bucket_of, load_targets
from app.services.capm import _cdi_daily_returns
from app.services.history import compute_value_twr_and_flows, load_market_data
from app.services.risk import (
    _asset_return_series,
    _is_priced,
    _valued_positions,
    _weighted_basket,
)

ZERO = Decimal("0")
CENTS = Decimal("0.01")
CALENDAR_DAYS = 365
MONTH_DAYS = 30  # one simulated month = 30 calendar days of the engine's grid
MIN_COMMON_OBS = 120  # common days below this do not sustain a 5x5 covariance
GRID_UNITS = 40  # frontier grid step = 1/40 = 2,5 p.p.
DEFAULT_MAX_WEIGHT = 0.6
FRONTIER_POINTS = 40
DEFAULT_PATHS = 5000
MAX_PATHS = 20000
DEFAULT_SEED = 20261205
DCA_INSTALLMENTS = (3, 6, 12)
MIX_KEY = "meta"
MIX_LABEL = "Carteira na meta"


# --- linear algebra on small dense matrices (n = 5) ---------------------------


def _mean(xs: list[float]) -> float:
    return sum(xs) / len(xs)


def _covariance_matrix(rows: list[list[float]]) -> list[list[float]]:
    """Sample covariance of the columns of `rows` (T x n)."""
    n = len(rows[0])
    t = len(rows)
    means = [_mean([r[j] for r in rows]) for j in range(n)]
    cov = [[0.0] * n for _ in range(n)]
    for r in rows:
        dev = [r[j] - means[j] for j in range(n)]
        for i in range(n):
            for j in range(i, n):
                cov[i][j] += dev[i] * dev[j]
    for i in range(n):
        for j in range(i, n):
            cov[i][j] /= t - 1
            cov[j][i] = cov[i][j]
    return cov


def _invert(matrix: list[list[float]]) -> list[list[float]] | None:
    """Gauss-Jordan with partial pivoting; None when singular."""
    n = len(matrix)
    a = [row[:] + [1.0 if i == j else 0.0 for j in range(n)] for i, row in enumerate(matrix)]
    for col in range(n):
        pivot = max(range(col, n), key=lambda r: abs(a[r][col]))
        if abs(a[pivot][col]) < 1e-18:
            return None
        a[col], a[pivot] = a[pivot], a[col]
        p = a[col][col]
        a[col] = [v / p for v in a[col]]
        for r in range(n):
            if r != col and a[r][col] != 0.0:
                f = a[r][col]
                a[r] = [v - f * c for v, c in zip(a[r], a[col])]
    return [row[n:] for row in a]


def _mat_vec(m: list[list[float]], v: list[float]) -> list[float]:
    return [sum(mij * vj for mij, vj in zip(row, v)) for row in m]


def _dot(a: list[float], b: list[float]) -> float:
    return sum(x * y for x, y in zip(a, b))


def _variance(w: list[float], cov: list[list[float]]) -> float:
    return _dot(w, _mat_vec(cov, w))


def _risk_contributions(w: list[float], cov: list[list[float]]) -> list[float]:
    """Euler decomposition of the variance: shares that add up to 1."""
    var = _variance(w, cov)
    if var <= 0:
        return [0.0] * len(w)
    marginal = _mat_vec(cov, w)
    return [wi * mi / var for wi, mi in zip(w, marginal)]


def _annual_return(daily_mean: float) -> float:
    return (1 + daily_mean) ** CALENDAR_DAYS - 1


def _annual_vol(daily_var: float) -> float:
    return math.sqrt(max(daily_var, 0.0) * CALENDAR_DAYS)


def _bayes_stein(
    means: list[float], cov: list[list[float]], observations: int
) -> tuple[list[float], float] | None:
    """Jorion (1986): shrink each mean toward the minimum-variance
    portfolio's mean by delta = (n+2) / ((n+2) + T d'S^-1 d), d = mu - mu0.
    Returns (shrunk means, delta); None when the covariance is singular."""
    inv = _invert(cov)
    if inv is None:
        return None
    n = len(means)
    ones = [1.0] * n
    inv_ones = _mat_vec(inv, ones)
    denom = _dot(ones, inv_ones)
    if denom <= 0:
        return None
    w_mv = [x / denom for x in inv_ones]
    mu0 = _dot(w_mv, means)
    d = [m - mu0 for m in means]
    quad = _dot(d, _mat_vec(inv, d))
    delta = (n + 2) / ((n + 2) + observations * quad)
    return [(1 - delta) * m + delta * mu0 for m in means], delta


def _simplex_grid(n: int, units: int, max_units: int) -> Iterator[tuple[int, ...]]:
    """Every way to split `units` among `n` slots, none above `max_units`."""
    if n == 1:
        if units <= max_units:
            yield (units,)
        return
    for first in range(min(units, max_units) + 1):
        for rest in _simplex_grid(n - 1, units - first, max_units):
            yield (first, *rest)


def _risk_parity(cov: list[list[float]], iterations: int = 2000) -> list[float]:
    """Equal-risk-contribution weights (long-only), by the multiplicative
    fixed point w_i <- w_i * sqrt(mean RC / RC_i), renormalised."""
    n = len(cov)
    w = [1.0 / n] * n
    for _ in range(iterations):
        rc = [wi * mi for wi, mi in zip(w, _mat_vec(cov, w))]
        target = _mean(rc)
        if any(r <= 0 for r in rc):
            break
        w = [wi * math.sqrt(target / ri) for wi, ri in zip(w, rc)]
        total = sum(w)
        w = [wi / total for wi in w]
        if max(abs(r - target) for r in rc) < 1e-14:
            break
    return w


def _cents(value: float | Decimal) -> Decimal:
    return Decimal(str(value)).quantize(CENTS, rounding=ROUND_HALF_UP)


# --- shared inputs ------------------------------------------------------------


@dataclass
class ClassInputs:
    classes: list[str]  # classes with a return series, in BUCKETS order
    returns: dict[str, dict[date, float]]  # daily, full history per class
    cdi: dict[date, float]  # daily CDI, zero on days it does not pay
    days: list[date]
    current_weights: dict[str, float]  # share of the priced value
    target_weights: dict[str, float] | None  # renormalised over `classes`
    total_value_brl: Decimal
    monthly_contribution_brl: Decimal  # net new money of the last 12 months / 12
    warnings: list[str] = field(default_factory=list)

    def common_days(self) -> list[date]:
        """Days on which every class has a return: the window a joint
        statistic (covariance, a mixed portfolio) can be measured on."""
        if not self.classes:
            return []
        shared = set(self.returns[self.classes[0]])
        for key in self.classes[1:]:
            shared &= self.returns[key].keys()
        return sorted(shared)


def load_class_inputs(db: Session) -> ClassInputs | None:
    transactions = db.execute(select(Transaction)).scalars().all()
    if not transactions:
        return None
    positions, warnings = _valued_positions(db, transactions)
    if not positions:
        return None
    data = load_market_data(db, transactions)
    warnings.extend(w for w in data.warnings if w not in warnings)
    if len(data.days) < 2:
        return None

    priced = [p for p in positions if _is_priced(p)]
    unpriced = [p for p in positions if not _is_priced(p)]
    if unpriced:
        warnings.append(
            "Renda fixa privada fica fora (marcada a custo, sem série de preço): "
            + ", ".join(sorted(p.ticker for p in unpriced))
        )
    asset_returns = _asset_return_series(transactions, data, {p.ticker for p in priced})

    values: dict[str, dict[str, float]] = {}
    for p in priced:
        bucket = bucket_of(p.market, p.asset_class)
        if bucket is None or p.ticker not in asset_returns:
            continue
        values.setdefault(bucket, {})
        values[bucket][p.ticker] = values[bucket].get(p.ticker, 0.0) + float(p.market_value_brl)

    returns: dict[str, dict[date, float]] = {}
    for bucket, weights in values.items():
        series = _weighted_basket({t: asset_returns[t] for t in weights}, weights)
        if series:
            returns[bucket] = series
    classes = [b for b in BUCKETS if b in returns]

    priced_total = sum(sum(v.values()) for b, v in values.items() if b in returns)
    current = {
        b: (sum(values[b].values()) / priced_total if priced_total > 0 else 0.0)
        for b in classes
    }

    targets, _ = load_targets(db)
    target_weights: dict[str, float] | None = None
    if targets:
        raw = {b: float(targets.get(b, ZERO)) for b in classes}
        total = sum(raw.values())
        if total > 0:
            target_weights = {b: v / total for b, v in raw.items()}
            dropped = [BUCKET_LABELS[b] for b in BUCKETS if b not in classes and targets.get(b)]
            if dropped:
                warnings.append(
                    "Meta redistribuída: sem série de retorno para " + ", ".join(dropped)
                )

    _, _, flows = compute_value_twr_and_flows(transactions, data)
    year_ago = data.days[-1] - timedelta(days=CALENDAR_DAYS)
    net_12m = sum(
        (flow for day, flow in zip(data.days, flows) if day > year_ago), ZERO
    )
    monthly = max(ZERO, net_12m / 12)

    return ClassInputs(
        classes=classes,
        returns=returns,
        cdi=_cdi_daily_returns(db, data.days),
        days=data.days,
        current_weights=current,
        target_weights=target_weights,
        total_value_brl=sum((p.market_value_brl for p in positions), ZERO),
        monthly_contribution_brl=_cents(monthly),
        warnings=warnings,
    )


# --- 1. efficient frontier ----------------------------------------------------


@dataclass
class ClassStat:
    key: str
    label: str
    historical_return_annual_pct: float
    expected_return_annual_pct: float
    volatility_annual_pct: float


@dataclass
class FrontierPortfolio:
    key: str
    label: str
    volatility_annual_pct: float
    expected_return_annual_pct: float
    sharpe: float | None
    weights: dict[str, float]
    risk_contributions: dict[str, float]


@dataclass
class FrontierPoint:
    volatility_annual_pct: float
    expected_return_annual_pct: float
    weights: dict[str, float]


@dataclass
class FrontierResult:
    method: str
    window_start: date | None = None
    window_end: date | None = None
    observations: int = 0
    shrinkage: float | None = None
    max_weight: float = DEFAULT_MAX_WEIGHT
    risk_free_annual_pct: float | None = None
    classes: list[ClassStat] = field(default_factory=list)
    correlation: list[list[float]] = field(default_factory=list)
    frontier: list[FrontierPoint] = field(default_factory=list)
    portfolios: list[FrontierPortfolio] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _portfolio(
    key: str,
    label: str,
    w: list[float],
    classes: list[str],
    mu: list[float],
    cov: list[list[float]],
    rf_daily: float | None,
) -> FrontierPortfolio:
    var = _variance(w, cov)
    ret = _dot(w, mu)
    vol = _annual_vol(var)
    sharpe = None
    if rf_daily is not None and vol > 0:
        sharpe = (_annual_return(ret) - _annual_return(rf_daily)) / vol
    rc = _risk_contributions(w, cov)
    return FrontierPortfolio(
        key=key,
        label=label,
        volatility_annual_pct=vol,
        expected_return_annual_pct=_annual_return(ret),
        sharpe=sharpe,
        weights=dict(zip(classes, w)),
        risk_contributions=dict(zip(classes, rc)),
    )


def frontier_from_series(
    classes: list[str],
    rows: list[list[float]],
    cdi_daily: list[float] | None,
    current: dict[str, float] | None,
    target: dict[str, float] | None,
    method: str = "shrunk",
    max_weight: float = DEFAULT_MAX_WEIGHT,
    overrides: dict[str, float] | None = None,
) -> FrontierResult:
    """The math, separated from the database so it can be tested on a
    known covariance. `rows` are daily returns, one column per class."""
    result = FrontierResult(method=method, max_weight=max_weight, observations=len(rows))
    n = len(classes)
    cov = _covariance_matrix(rows)
    hist = [_mean([r[j] for r in rows]) for j in range(n)]
    mu = list(hist)
    if method == "shrunk":
        shrunk = _bayes_stein(hist, cov, len(rows))
        if shrunk is None:
            result.warnings.append("Covariância singular; usando médias históricas.")
            result.method = "historical"
        else:
            mu, result.shrinkage = shrunk
    for key, annual in (overrides or {}).items():
        if key in classes:
            mu[classes.index(key)] = (1 + annual) ** (1 / CALENDAR_DAYS) - 1
    rf_daily = _mean(cdi_daily) if cdi_daily else None
    if rf_daily is not None:
        result.risk_free_annual_pct = _annual_return(rf_daily)

    result.classes = [
        ClassStat(
            key=k,
            label=BUCKET_LABELS[k],
            historical_return_annual_pct=_annual_return(hist[j]),
            expected_return_annual_pct=_annual_return(mu[j]),
            volatility_annual_pct=_annual_vol(cov[j][j]),
        )
        for j, k in enumerate(classes)
    ]
    sd = [math.sqrt(cov[i][i]) for i in range(n)]
    result.correlation = [
        [cov[i][j] / (sd[i] * sd[j]) if sd[i] > 0 and sd[j] > 0 else 0.0 for j in range(n)]
        for i in range(n)
    ]

    # Exhaustive long-only grid: with five classes at 2,5 p.p. it is ~10^5
    # portfolios, so the optimum is found exactly on the grid, constraints
    # included, with no solver and no local minimum.
    max_units = max(1, min(GRID_UNITS, math.floor(max_weight * GRID_UNITS + 1e-9)))
    if max_units * n < GRID_UNITS:
        max_units = math.ceil(GRID_UNITS / n)
        result.warnings.append("Limite por classe baixo demais; elevado ao mínimo viável.")
    best_mv: tuple[float, list[float]] | None = None
    best_sharpe: tuple[float, list[float]] | None = None
    cloud: list[tuple[float, float, list[float]]] = []
    for units in _simplex_grid(n, GRID_UNITS, max_units):
        w = [u / GRID_UNITS for u in units]
        var = _variance(w, cov)
        ret = _dot(w, mu)
        cloud.append((var, ret, w))
        if best_mv is None or var < best_mv[0]:
            best_mv = (var, w)
        if rf_daily is not None and var > 0:
            s = (ret - rf_daily) / math.sqrt(var)
            if best_sharpe is None or s > best_sharpe[0]:
                best_sharpe = (s, w)
    assert best_mv is not None

    # Upper envelope over the efficient stretch only: from the minimum-
    # variance portfolio to the highest-return one (lowest volatility among
    # ties). Binning the whole cloud instead spends most bins on the
    # inefficient high-volatility corner and leaves the frontier a few
    # points long. In each volatility bin, the best return; kept only while
    # it improves, so the curve is monotone by construction.
    mv_var, mv_w = best_mv
    top_var, top_ret, _ = max(cloud, key=lambda c: (c[1], -c[0]))
    lo, hi = _annual_vol(mv_var), _annual_vol(top_var)
    width = (hi - lo) / FRONTIER_POINTS if hi > lo else 1.0
    bins: dict[int, tuple[float, float, list[float]]] = {}
    for var, ret, w in cloud:
        vol = _annual_vol(var)
        if vol < lo or vol > hi + 1e-12:
            continue
        b = min(FRONTIER_POINTS, int((vol - lo) / width))
        if b not in bins or ret > bins[b][1]:
            bins[b] = (vol, ret, w)
    bins[-1] = (lo, _dot(mv_w, mu), mv_w)
    last = -math.inf
    for b in sorted(bins):
        vol, ret, w = bins[b]
        if ret > last:
            result.frontier.append(
                FrontierPoint(vol, _annual_return(ret), dict(zip(classes, w)))
            )
            last = ret

    result.portfolios.append(
        _portfolio("min_variance", "Mínima variância", mv_w, classes, mu, cov, rf_daily)
    )
    if best_sharpe is not None and best_sharpe[0] > 0:
        result.portfolios.append(
            _portfolio("max_sharpe", "Máximo Sharpe", best_sharpe[1], classes, mu, cov, rf_daily)
        )
    elif rf_daily is not None:
        result.warnings.append(
            "Nenhuma combinação supera o CDI com estas premissas de retorno; "
            "não há carteira de máximo Sharpe."
        )
    result.portfolios.append(
        _portfolio("risk_parity", "Paridade de risco", _risk_parity(cov), classes, mu, cov, rf_daily)
    )
    for key, label, weights in (("current", "Atual", current), ("target", "Meta", target)):
        if weights:
            w = [weights.get(k, 0.0) for k in classes]
            total = sum(w)
            if total > 0:
                result.portfolios.append(
                    _portfolio(key, label, [x / total for x in w], classes, mu, cov, rf_daily)
                )
    return result


def build_frontier(
    db: Session,
    method: str = "shrunk",
    max_weight: float = DEFAULT_MAX_WEIGHT,
    overrides: dict[str, float] | None = None,
) -> FrontierResult:
    method = method if method in ("shrunk", "historical") else "shrunk"
    max_weight = min(1.0, max(0.2, max_weight))
    inputs = load_class_inputs(db)
    if inputs is None or len(inputs.classes) < 2:
        result = FrontierResult(method=method, max_weight=max_weight)
        result.warnings.append("São necessárias ao menos duas classes com histórico.")
        return result
    days = inputs.common_days()
    if len(days) < MIN_COMMON_OBS:
        result = FrontierResult(method=method, max_weight=max_weight, observations=len(days))
        result.warnings.append(
            f"Só {len(days)} dias com todas as classes; mínimo {MIN_COMMON_OBS}."
        )
        return result
    rows = [[inputs.returns[k][d] for k in inputs.classes] for d in days]
    result = frontier_from_series(
        inputs.classes,
        rows,
        [inputs.cdi.get(d, 0.0) for d in days],
        inputs.current_weights,
        inputs.target_weights,
        method,
        max_weight,
        overrides,
    )
    result.window_start, result.window_end = days[0], days[-1]
    result.warnings = inputs.warnings + result.warnings
    return result


# --- 2. Monte Carlo projection ------------------------------------------------


@dataclass
class ProjectionYear:
    year: int
    contributed_brl: Decimal
    p10_brl: Decimal
    p25_brl: Decimal
    p50_brl: Decimal
    p75_brl: Decimal
    p90_brl: Decimal
    cdi_brl: Decimal


@dataclass
class ProjectionResult:
    allocation: str
    years: int = 0
    paths: int = 0
    initial_brl: Decimal = ZERO
    monthly_contribution_brl: Decimal = ZERO
    expected_return_annual_pct: float | None = None
    volatility_annual_pct: float | None = None
    cdi_annual_pct: float | None = None
    weights: dict[str, float] = field(default_factory=dict)
    sample_start: date | None = None
    sample_end: date | None = None
    sample_months: int = 0
    prob_above_cdi: float | None = None
    prob_below_contributed: float | None = None
    yearly: list[ProjectionYear] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def _monthly_pool(daily: list[float]) -> list[float]:
    """Every overlapping 30-day compounded return of a daily series: the
    empirical distribution of one month, fat tails and skew included."""
    if len(daily) < MONTH_DAYS:
        return []
    out = []
    growth = [1.0]
    for r in daily:
        growth.append(growth[-1] * (1 + r))
    for i in range(len(daily) - MONTH_DAYS + 1):
        out.append(growth[i + MONTH_DAYS] / growth[i] - 1)
    return out


def _percentile(sorted_xs: list[float], q: float) -> float:
    if not sorted_xs:
        return 0.0
    pos = q * (len(sorted_xs) - 1)
    lo = math.floor(pos)
    hi = min(lo + 1, len(sorted_xs) - 1)
    return sorted_xs[lo] + (sorted_xs[hi] - sorted_xs[lo]) * (pos - lo)


def simulate(
    pool: list[float],
    expected_annual: float,
    initial: float,
    monthly: float,
    years: int,
    paths: int,
    cdi_annual: float,
    seed: int = DEFAULT_SEED,
) -> tuple[list[list[float]], list[float], list[float]]:
    """Recentred bootstrap. Each simulated month draws one historical
    30-day return, rescaled so the pool's mean equals the assumed one:
    the shape is the book's own, the drift is the assumption. Returns
    (year-end values per year across paths, contributed per year, CDI
    path per year). The contribution lands at each month's end."""
    month_mean = (1 + expected_annual) ** (1 / 12) - 1
    pool_mean = _mean(pool)
    scaled = [(1 + r) * (1 + month_mean) / (1 + pool_mean) - 1 for r in pool]
    cdi_month = (1 + cdi_annual) ** (1 / 12) - 1
    rng = random.Random(seed)
    by_year: list[list[float]] = [[] for _ in range(years)]
    for _ in range(paths):
        value = initial
        for month in range(1, years * 12 + 1):
            value = value * (1 + scaled[rng.randrange(len(scaled))]) + monthly
            if month % 12 == 0:
                by_year[month // 12 - 1].append(value)
    contributed, cdi_path = [], []
    cdi_value = initial
    for month in range(1, years * 12 + 1):
        cdi_value = cdi_value * (1 + cdi_month) + monthly
        if month % 12 == 0:
            contributed.append(initial + monthly * month)
            cdi_path.append(cdi_value)
    return by_year, contributed, cdi_path


def build_projection(
    db: Session,
    years: int = 10,
    monthly: Decimal | None = None,
    allocation: str = "target",
    expected_return: float | None = None,
    cdi_annual: float | None = None,
    paths: int = DEFAULT_PATHS,
    seed: int = DEFAULT_SEED,
) -> ProjectionResult:
    years = min(40, max(1, years))
    paths = min(MAX_PATHS, max(100, paths))
    allocation = allocation if allocation in ("target", "current") else "target"
    result = ProjectionResult(allocation=allocation, years=years, paths=paths)
    inputs = load_class_inputs(db)
    if inputs is None or not inputs.classes:
        result.warnings.append("Sem histórico suficiente para projetar.")
        return result
    result.warnings.extend(inputs.warnings)
    weights = inputs.target_weights if allocation == "target" else inputs.current_weights
    if weights is None:
        result.warnings.append("Sem metas de alocação gravadas; usando a alocação atual.")
        result.allocation = "current"
        weights = inputs.current_weights
    result.weights = weights

    days = inputs.common_days()
    if len(days) < MIN_COMMON_OBS:
        result.warnings.append(f"Só {len(days)} dias com todas as classes; mínimo {MIN_COMMON_OBS}.")
        return result
    mixed = [sum(weights[k] * inputs.returns[k][d] for k in inputs.classes) for d in days]
    pool = _monthly_pool(mixed)
    result.sample_start, result.sample_end = days[0], days[-1]
    result.sample_months = len(days) // MONTH_DAYS

    if expected_return is None:
        # Same Bayes-Stein means the frontier uses, so the projection and
        # the frontier tell one story about the same allocation.
        rows = [[inputs.returns[k][d] for k in inputs.classes] for d in days]
        means = [_mean([r[j] for r in rows]) for j in range(len(inputs.classes))]
        shrunk = _bayes_stein(means, _covariance_matrix(rows), len(rows))
        mu = shrunk[0] if shrunk is not None else means
        expected_return = _annual_return(
            sum(weights[k] * m for k, m in zip(inputs.classes, mu))
        )
    if cdi_annual is None:
        last_year = [d for d in inputs.days if d > inputs.days[-1] - timedelta(days=CALENDAR_DAYS)]
        cdi_annual = math.prod(1 + inputs.cdi.get(d, 0.0) for d in last_year) - 1
    monthly_brl = inputs.monthly_contribution_brl if monthly is None else max(ZERO, monthly)

    result.expected_return_annual_pct = expected_return
    result.cdi_annual_pct = cdi_annual
    result.initial_brl = _cents(inputs.total_value_brl)
    result.monthly_contribution_brl = _cents(monthly_brl)
    month_mean = _mean(pool)
    month_var = _mean([(r - month_mean) ** 2 for r in pool])
    result.volatility_annual_pct = math.sqrt(month_var * 12)

    by_year, contributed, cdi_path = simulate(
        pool, expected_return, float(inputs.total_value_brl), float(monthly_brl),
        years, paths, cdi_annual, seed,
    )
    for y, values in enumerate(by_year):
        s = sorted(values)
        result.yearly.append(
            ProjectionYear(
                year=y + 1,
                contributed_brl=_cents(contributed[y]),
                p10_brl=_cents(_percentile(s, 0.10)),
                p25_brl=_cents(_percentile(s, 0.25)),
                p50_brl=_cents(_percentile(s, 0.50)),
                p75_brl=_cents(_percentile(s, 0.75)),
                p90_brl=_cents(_percentile(s, 0.90)),
                cdi_brl=_cents(cdi_path[y]),
            )
        )
    final = by_year[-1]
    result.prob_above_cdi = sum(v > cdi_path[-1] for v in final) / len(final)
    result.prob_below_contributed = sum(v < contributed[-1] for v in final) / len(final)
    return result


# --- 3. lump sum x parcelado ---------------------------------------------------


@dataclass
class DcaRow:
    key: str
    label: str
    installments: int
    windows: int
    lump_sum_win_share: float
    mean_advantage_pct: float
    median_advantage_pct: float
    p10_advantage_pct: float
    p90_advantage_pct: float
    first_start: date
    last_start: date


@dataclass
class DcaResult:
    month_days: int = MONTH_DAYS
    rows: list[DcaRow] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def lump_sum_advantages(
    returns: dict[date, float], cdi: dict[date, float], installments: int
) -> list[tuple[date, float]]:
    """For every start day with full coverage: lump sum value over DCA value
    minus one, both measured on the day the last installment goes in
    (from then on both hold the same thing, so the ratio is final). The
    DCA's waiting cash earns CDI. Amount-free: the ratio does not depend
    on the sum invested."""
    dates = sorted(returns)
    if not dates:
        return []
    asset: dict[date, float] = {}
    level = 1.0
    asset[dates[0] - timedelta(days=1)] = level
    for d in dates:
        level *= 1 + returns[d]
        asset[d] = level
    first = min(asset)
    cash: dict[date, float] = {}
    level = 1.0
    d = first
    end = max(asset)
    while d <= end:
        if d != first:
            level *= 1 + cdi.get(d, 0.0)
        cash[d] = level
        d += timedelta(days=1)

    span = (installments - 1) * MONTH_DAYS
    out = []
    for start in sorted(asset):
        finish = start + timedelta(days=span)
        if finish > end:
            break
        steps = [start + timedelta(days=k * MONTH_DAYS) for k in range(installments)]
        if any(s not in asset for s in steps):
            continue
        lump = asset[finish] / asset[start]
        dca = sum((cash[s] / cash[start]) * (asset[finish] / asset[s]) for s in steps) / installments
        out.append((start, lump / dca - 1))
    return out


def build_dca(db: Session, installments: tuple[int, ...] = DCA_INSTALLMENTS) -> DcaResult:
    result = DcaResult()
    inputs = load_class_inputs(db)
    if inputs is None or not inputs.classes:
        result.warnings.append("Sem histórico suficiente.")
        return result
    result.warnings.extend(inputs.warnings)
    subjects: list[tuple[str, str, dict[date, float]]] = [
        (k, BUCKET_LABELS[k], inputs.returns[k]) for k in inputs.classes
    ]
    if inputs.target_weights:
        days = inputs.common_days()
        w = inputs.target_weights
        subjects.append(
            (MIX_KEY, MIX_LABEL, {d: sum(w[k] * inputs.returns[k][d] for k in inputs.classes) for d in days})
        )
    for key, label, series in subjects:
        for n in installments:
            adv = lump_sum_advantages(series, inputs.cdi, n)
            if len(adv) < MIN_COMMON_OBS:
                continue
            values = sorted(a for _, a in adv)
            result.rows.append(
                DcaRow(
                    key=key,
                    label=label,
                    installments=n,
                    windows=len(values),
                    lump_sum_win_share=sum(v > 0 for v in values) / len(values),
                    mean_advantage_pct=_mean(values),
                    median_advantage_pct=_percentile(values, 0.5),
                    p10_advantage_pct=_percentile(values, 0.10),
                    p90_advantage_pct=_percentile(values, 0.90),
                    first_start=adv[0][0],
                    last_start=adv[-1][0],
                )
            )
    return result
