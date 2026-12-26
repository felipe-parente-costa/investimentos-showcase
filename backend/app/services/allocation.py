"""Target allocation, and where the next contribution should go.

Five buckets, the level the user chose for targets: Brazilian stocks (and
B3 ETFs), FIIs, fixed income (Tesouro and private), the US holdings and
crypto. They partition every open position exactly once — the same split
as the Dashboard's, with B3 variable income cut in two — so their values
sum to the patrimony.

Rebalancing is by contribution only, by the user's decision: nothing is
ever suggested for sale (a sale costs tax and fees, and new money closes
the gap over time). The split of a contribution C minimises the squared
distance between where each bucket ends up and its target share of the
new total, with no bucket receiving less than zero. That is water-filling:
with gap_i = target_i x (V + C) - value_i, each bucket gets
max(0, gap_i - level), the level set so the amounts add up to C. The most
underweight bucket is filled first; when several are short, they are
brought to the same distance from their targets. Because the gaps add up
to exactly C, an overweight bucket is never given anything.

Inside a bucket the user may also set per-asset targets, each a share of
the bucket. The bucket's suggested amount is then split among its assets
by the same water-filling, on the bucket's own values; a bucket without
per-asset targets is not split further.
"""

from dataclasses import dataclass, field
from datetime import datetime, timezone
from decimal import ROUND_DOWN, ROUND_HALF_UP, Decimal

from sqlalchemy import delete, select
from sqlalchemy.orm import Session

from app.models.allocation_target import AllocationAssetTarget, AllocationTarget
from app.models.enums import AssetClass, Market

ZERO = Decimal("0")
ONE = Decimal("1")
CENTS = Decimal("0.01")
RATIO = Decimal("0.000001")
# Targets are typed as percentages with up to two decimals; their sum is
# checked against 100% with room for that rounding only.
SUM_TOLERANCE = Decimal("0.0001")
# How far the whole portfolio may sit from the targets before it asks for
# attention (the user's choice, 2026-12-25; Betterment's default is the same).
DRIFT_TOLERANCE = Decimal("0.03")

BUCKETS = ("br_stocks", "fii", "rf", "us", "crypto")
BUCKET_LABELS = {
    "br_stocks": "Ações Brasil",
    "fii": "FIIs",
    "rf": "Renda Fixa",
    "us": "EUA",
    "crypto": "Cripto",
}


class TargetsError(ValueError):
    pass


def bucket_of(market: Market, asset_class: AssetClass) -> str | None:
    if asset_class is AssetClass.fixed_income:
        return "rf"
    if market is Market.crypto:
        return "crypto"
    if market is Market.us:
        return "us"
    if market is Market.br:
        return "fii" if asset_class is AssetClass.fii else "br_stocks"
    return None


@dataclass
class Holding:
    """One asset of a bucket, custodies summed."""

    value_brl: Decimal
    quantity: Decimal


@dataclass
class AssetAllocation:
    ticker: str
    value_brl: Decimal
    price_brl: Decimal | None  # value / quantity: what one more share costs today
    share_pct: Decimal | None  # of the bucket
    target_pct: Decimal | None  # of the bucket
    deviation_pct: Decimal | None
    contribution_brl: Decimal | None  # None: the bucket has no per-asset targets
    share_after_pct: Decimal | None


@dataclass
class BucketAllocation:
    key: str
    label: str
    value_brl: Decimal
    weight_pct: Decimal | None
    target_pct: Decimal | None
    deviation_pct: Decimal | None  # weight - target (fraction; + is over)
    deviation_brl: Decimal | None  # value - target x total
    contribution_brl: Decimal  # suggested share of the contribution
    weight_after_pct: Decimal | None
    deviation_after_pct: Decimal | None
    has_asset_targets: bool = False
    assets: list[AssetAllocation] = field(default_factory=list)


@dataclass
class AllocationResult:
    total_brl: Decimal
    contribution_brl: Decimal
    has_targets: bool
    targets_updated_at: datetime | None
    # Half the sum of the absolute deviations: the share of the patrimony
    # sitting in the wrong bucket. None without targets.
    drift_pct: Decimal | None = None
    drift_tolerance_pct: Decimal = DRIFT_TOLERANCE
    buckets: list[BucketAllocation] = field(default_factory=list)
    warnings: list[str] = field(default_factory=list)


def split_contribution(
    values: dict[str, Decimal], targets: dict[str, Decimal], contribution: Decimal
) -> dict[str, Decimal]:
    """Water-filling split of `contribution` (see the module docstring),
    in cents, adding up to it exactly. `targets` must sum to 1; a bucket
    missing from it has a target of zero."""
    keys = list(values)
    if contribution <= 0:
        return {key: ZERO for key in keys}
    new_total = sum(values.values(), ZERO) + contribution
    gaps = {key: targets.get(key, ZERO) * new_total - values[key] for key in keys}

    ordered = sorted(keys, key=lambda key: gaps[key], reverse=True)
    level = ZERO
    running = ZERO
    for count, key in enumerate(ordered, start=1):
        running += gaps[key]
        candidate = (running - contribution) / count
        following = gaps[ordered[count]] if count < len(ordered) else None
        if following is None or candidate >= following:
            level = candidate
            break
    raw = {key: max(ZERO, gaps[key] - level) for key in keys}

    amounts = {key: raw[key].quantize(CENTS, rounding=ROUND_DOWN) for key in keys}
    residue = contribution.quantize(CENTS) - sum(amounts.values(), ZERO)
    # Hand the cents lost to rounding to the buckets that lost the most.
    for key in sorted(keys, key=lambda key: raw[key] - amounts[key], reverse=True):
        if residue <= 0:
            break
        if raw[key] > 0:
            amounts[key] += CENTS
            residue -= CENTS
    return amounts


def load_targets(db: Session) -> tuple[dict[str, Decimal], datetime | None]:
    rows = db.execute(select(AllocationTarget)).scalars().all()
    updated = max((row.updated_at for row in rows), default=None)
    return {row.bucket: row.target_pct for row in rows}, updated


def save_targets(db: Session, targets: dict[str, Decimal]) -> None:
    """Replace the whole set. Empty clears the targets; otherwise every key
    must be a bucket, every share within 0..1, and the shares must sum to 1."""
    if targets:
        unknown = sorted(set(targets) - set(BUCKETS))
        if unknown:
            raise TargetsError(f"segmento desconhecido: {', '.join(unknown)}")
        if any(share < 0 or share > ONE for share in targets.values()):
            raise TargetsError("cada meta precisa estar entre 0% e 100%")
        total = sum(targets.values(), ZERO)
        if abs(total - ONE) > SUM_TOLERANCE:
            raise TargetsError(
                f"as metas somam {(total * 100).quantize(CENTS)}%, precisam somar 100%"
            )
    now = datetime.now(timezone.utc)
    db.execute(delete(AllocationTarget))
    for key, share in targets.items():
        db.add(AllocationTarget(bucket=key, target_pct=share, updated_at=now))
    db.commit()


def load_asset_targets(db: Session) -> dict[str, dict[str, Decimal]]:
    targets: dict[str, dict[str, Decimal]] = {}
    for row in db.execute(select(AllocationAssetTarget)).scalars():
        targets.setdefault(row.bucket, {})[row.ticker] = row.target_pct
    return targets


def save_asset_targets(
    db: Session, bucket: str, targets: dict[str, Decimal], held: set[str]
) -> None:
    """Replace one bucket's per-asset set. Empty clears it; otherwise every
    ticker must be held in the bucket, every share within 0..1, and the
    shares must sum to 1."""
    if bucket not in BUCKETS:
        raise TargetsError(f"segmento desconhecido: {bucket}")
    if targets:
        foreign = sorted(set(targets) - held)
        if foreign:
            raise TargetsError(
                f"fora de {BUCKET_LABELS[bucket]} na carteira: {', '.join(foreign)}"
            )
        if any(share < 0 or share > ONE for share in targets.values()):
            raise TargetsError("cada meta precisa estar entre 0% e 100%")
        total = sum(targets.values(), ZERO)
        if abs(total - ONE) > SUM_TOLERANCE:
            raise TargetsError(
                f"as metas de {BUCKET_LABELS[bucket]} somam {(total * 100).quantize(CENTS)}%, "
                "precisam somar 100%"
            )
    now = datetime.now(timezone.utc)
    db.execute(delete(AllocationAssetTarget).where(AllocationAssetTarget.bucket == bucket))
    for ticker, share in targets.items():
        db.add(AllocationAssetTarget(bucket=bucket, ticker=ticker, target_pct=share, updated_at=now))
    db.commit()


def _assets(
    holdings: dict[str, Holding],
    targets: dict[str, Decimal] | None,
    amount: Decimal,
) -> list[AssetAllocation]:
    """A bucket's assets, and the bucket's `amount` split among them when
    it has per-asset targets. Targets on assets no longer held are dropped
    and the rest rescaled to 1, so the bucket's amount is still placed."""
    total = sum((h.value_brl for h in holdings.values()), ZERO)
    live = {t: s for t, s in (targets or {}).items() if t in holdings}
    scale = sum(live.values(), ZERO)
    if scale > 0:
        live = {t: s / scale for t, s in live.items()}
    split = (
        split_contribution({t: h.value_brl for t, h in holdings.items()}, live, amount)
        if live
        else None
    )
    after_total = total + (amount if split else ZERO)
    rows: list[AssetAllocation] = []
    for ticker in sorted(holdings, key=lambda t: holdings[t].value_brl, reverse=True):
        holding = holdings[ticker]
        share = holding.value_brl / total if total > 0 else None
        target = live.get(ticker, ZERO) if live else None
        added = split[ticker] if split else None
        after = (
            (holding.value_brl + (added or ZERO)) / after_total if split and after_total > 0 else None
        )
        rows.append(
            AssetAllocation(
                ticker=ticker,
                value_brl=holding.value_brl.quantize(CENTS, rounding=ROUND_HALF_UP),
                price_brl=(
                    (holding.value_brl / holding.quantity).quantize(CENTS, rounding=ROUND_HALF_UP)
                    if holding.quantity > 0
                    else None
                ),
                share_pct=_ratio(share),
                target_pct=_ratio(target),
                deviation_pct=_ratio(share - target) if share is not None and target is not None else None,
                contribution_brl=added,
                share_after_pct=_ratio(after),
            )
        )
    return rows


def build_allocation(
    db: Session,
    values: dict[str, Decimal],
    contribution: Decimal = ZERO,
    warnings: list[str] | None = None,
    holdings: dict[str, dict[str, Holding]] | None = None,
) -> AllocationResult:
    """`values` are the buckets' market values in BRL, every bucket present
    (zero when nothing is held); `holdings` their assets, when the split
    inside each bucket is wanted."""
    targets, updated = load_targets(db)
    asset_targets = load_asset_targets(db) if holdings is not None else {}
    total = sum(values.values(), ZERO)
    contribution = max(contribution, ZERO).quantize(CENTS, rounding=ROUND_HALF_UP)
    amounts = (
        split_contribution(values, targets, contribution)
        if targets
        else {key: ZERO for key in values}
    )
    new_total = total + contribution
    buckets: list[BucketAllocation] = []
    for key in BUCKETS:
        value = values.get(key, ZERO)
        target = targets.get(key, ZERO) if targets else None
        weight = value / total if total > 0 else None
        after = (value + amounts[key]) / new_total if new_total > 0 else None
        buckets.append(
            BucketAllocation(
                key=key,
                label=BUCKET_LABELS[key],
                value_brl=value.quantize(CENTS, rounding=ROUND_HALF_UP),
                weight_pct=_ratio(weight),
                target_pct=_ratio(target),
                deviation_pct=_ratio(weight - target) if weight is not None and target is not None else None,
                deviation_brl=(
                    (value - target * total).quantize(CENTS, rounding=ROUND_HALF_UP)
                    if target is not None
                    else None
                ),
                contribution_brl=amounts[key],
                weight_after_pct=_ratio(after),
                deviation_after_pct=(
                    _ratio(after - target) if after is not None and target is not None else None
                ),
                has_asset_targets=bool(asset_targets.get(key)),
                assets=(
                    _assets(holdings.get(key, {}), asset_targets.get(key), amounts[key])
                    if holdings is not None
                    else []
                ),
            )
        )
    deviations = [b.deviation_pct for b in buckets if b.deviation_pct is not None]
    return AllocationResult(
        total_brl=total.quantize(CENTS, rounding=ROUND_HALF_UP),
        contribution_brl=contribution,
        has_targets=bool(targets),
        targets_updated_at=updated,
        drift_pct=_ratio(sum(map(abs, deviations), ZERO) / 2) if deviations else None,
        buckets=buckets,
        warnings=list(warnings or []),
    )


def _ratio(value: Decimal | None) -> Decimal | None:
    return value.quantize(RATIO, rounding=ROUND_HALF_UP) if value is not None else None
