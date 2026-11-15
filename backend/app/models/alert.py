from datetime import datetime
from decimal import Decimal

from sqlalchemy import Boolean, DateTime, Integer, Numeric, String, Text
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class AlertRule(Base):
    """A condition the user asked to be told about.

    kind="price": `ticker` crossing `threshold` in `direction` ("above" or
    "below"), in the asset's own currency. kind="allocation": any bucket
    more than `threshold` percentage points away from its target (one rule
    at most). Dividends and operational problems need no rule.
    """

    __tablename__ = "alert_rules"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    kind: Mapped[str] = mapped_column(String(20))
    ticker: Mapped[str | None] = mapped_column(String(40), nullable=True)
    direction: Mapped[str | None] = mapped_column(String(10), nullable=True)
    threshold: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))


class AlertCondition(Base):
    """The last known state of one watched condition, keyed by what it is
    about ("price:3", "allocation:fii:under", "op:ledger:binance"). An alert
    fires on the way in — when a condition becomes true, after holding for
    its kind's minimum duration — never again while it stays true. A fired
    condition that clears is kept for a while (`cleared_at`) so one that
    flickers around its threshold is not told again on every crossing; the
    row goes once it has stayed clear long enough, and the next time fires
    again."""

    __tablename__ = "alert_conditions"

    key: Mapped[str] = mapped_column(String(120), primary_key=True)
    since: Mapped[datetime] = mapped_column(DateTime(timezone=True))
    fired: Mapped[bool] = mapped_column(Boolean, default=False)
    cleared_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)


class Alert(Base):
    """One thing the user was told, shown as a pop-up until seen."""

    __tablename__ = "alerts"

    id: Mapped[int] = mapped_column(Integer, primary_key=True, autoincrement=True)
    key: Mapped[str] = mapped_column(String(120), index=True)
    kind: Mapped[str] = mapped_column(String(20))  # price | allocation | dividend | operational
    severity: Mapped[str] = mapped_column(String(10))  # info | warning
    title: Mapped[str] = mapped_column(String(200))
    message: Mapped[str] = mapped_column(Text)
    link: Mapped[str | None] = mapped_column(String(200), nullable=True)  # a screen hash, e.g. #/ativo/RADL3
    created_at: Mapped[datetime] = mapped_column(DateTime(timezone=True), index=True)
    seen_at: Mapped[datetime | None] = mapped_column(DateTime(timezone=True), nullable=True)
