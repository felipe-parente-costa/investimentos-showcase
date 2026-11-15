from datetime import date as date_type
from datetime import datetime
from decimal import Decimal

from sqlalchemy import Date, DateTime, Index, Numeric, String
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base


class DividendEvent(Base):
    """A cash distribution as the issuer announced it to B3: so much per
    share, to whoever holds on the record date, paid on the payment date.

    The ledger only learns of income when it lands; this is what has been
    declared, including what is still to be paid. One row per (ticker,
    label, record date, rate, payment date) — installments of one dividend
    differ only in the last; the reader mirrors B3's list (a payment date
    set later updates its row, an event B3 withdrew is removed). `rate` is
    gross: JCP is taxed at source, which the reader applies, not the row.
    """

    __tablename__ = "dividend_events"
    __table_args__ = (
        Index("ix_dividend_events_ticker_record", "ticker", "record_date"),
    )

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    ticker: Mapped[str] = mapped_column(String(40), index=True)
    isin: Mapped[str] = mapped_column(String(12))
    # dividend | jcp | yield | other — the ledger's own vocabulary.
    kind: Mapped[str] = mapped_column(String(10))
    # The label as B3 writes it (DIVIDENDO, JRS CAP PROPRIO, RENDIMENTO, ...).
    label: Mapped[str] = mapped_column(String(40))
    rate: Mapped[Decimal] = mapped_column(Numeric(24, 10))
    approved_on: Mapped[date_type | None] = mapped_column(Date, nullable=True)
    # Last day holding gives the right to it ("data-com").
    record_date: Mapped[date_type] = mapped_column(Date)
    payment_date: Mapped[date_type | None] = mapped_column(Date, nullable=True)
    related_to: Mapped[str | None] = mapped_column(String(60), nullable=True)
    source: Mapped[str] = mapped_column(String(20), default="b3")
    fetched_at: Mapped[datetime] = mapped_column(DateTime(timezone=True))
