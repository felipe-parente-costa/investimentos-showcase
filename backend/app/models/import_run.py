from datetime import date as date_type
from datetime import datetime, timezone

from sqlalchemy import Date, DateTime, Enum, Integer
from sqlalchemy.orm import Mapped, mapped_column

from app.models.base import Base
from app.models.enums import Source


class ImportRun(Base):
    """One upload of a broker file — the ledger's freshness record.

    `transactions.created_at` only moves when a NEW row lands, so a reimport
    that is all duplicates (a quiet month on Binance) left no trace and a
    "last import" read from it would stay stale forever. Every upload writes
    a row here, whatever it inserted. `covers_until` is the latest date the
    file itself contains: how far the source has been looked at, which is not
    the same as the last transaction it produced.
    """

    __tablename__ = "import_runs"

    id: Mapped[int] = mapped_column(primary_key=True, autoincrement=True)
    source: Mapped[Source] = mapped_column(Enum(Source, native_enum=False, length=20), index=True)
    imported_at: Mapped[datetime] = mapped_column(
        DateTime(timezone=True), default=lambda: datetime.now(timezone.utc)
    )
    covers_until: Mapped[date_type | None] = mapped_column(Date, nullable=True)
    imported: Mapped[int] = mapped_column(Integer)
    duplicates: Mapped[int] = mapped_column(Integer)
