from datetime import datetime
from decimal import Decimal

from sqlalchemy import DateTime, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class AllocationTarget(Base):
    """The share of the portfolio the user wants in one allocation bucket
    (services/allocation.py). A fraction 0-1, like every other _pct; the
    stored set always sums to 1, and an empty table means no targets."""

    __tablename__ = "allocation_targets"

    bucket: Mapped[str] = mapped_column(String(20), primary_key=True)
    target_pct: Mapped[Decimal] = mapped_column(Numeric(12, 8))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AllocationAssetTarget(Base):
    """Within one bucket, the share of the bucket the user wants in one
    asset (a fraction 0-1). A bucket's set sums to 1; a bucket with no rows
    has no per-asset targets and its contribution is not split further."""

    __tablename__ = "allocation_asset_targets"

    bucket: Mapped[str] = mapped_column(String(20), primary_key=True)
    ticker: Mapped[str] = mapped_column(String(40), primary_key=True)
    target_pct: Mapped[Decimal] = mapped_column(Numeric(12, 8))
    updated_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
