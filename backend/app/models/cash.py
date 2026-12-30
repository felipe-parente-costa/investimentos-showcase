from datetime import date as date_type
from datetime import datetime, timezone
from decimal import Decimal

from sqlalchemy import Boolean, Date, DateTime, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class CashBalance(Base):
    """What the XP account held on a day, in BRL: read off its statement or
    typed by the user. The latest `as_of` is the one that counts."""

    __tablename__ = "cash_balances"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    as_of: Mapped[date_type] = mapped_column(Date)
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    typed: Mapped[bool] = mapped_column(Boolean, default=False)
    created_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )


class CashEntry(Base):
    """One line of the Avenue statement, in USD. The export no longer prints
    a balance, so it is the sum of every line since the account opened."""

    __tablename__ = "cash_entries"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    date: Mapped[date_type] = mapped_column(Date)
    description: Mapped[str] = mapped_column(String(200))
    amount: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    entry_hash: Mapped[str] = mapped_column(String(64), unique=True)
