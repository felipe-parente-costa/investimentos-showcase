"""How current the ledger is, per source.

Quotes refresh on their own; transactions only move when the user uploads a
broker file. Without this, fresh prices sit on stale quantities and nothing
on screen says so (found 2026-10-18: B3 last imported 2026-08-18, Avenue
2026-06-13, Binance 2026-07-13).
"""

from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from zoneinfo import ZoneInfo

from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.enums import Source
from app.models.import_run import ImportRun
from app.models.transaction import Transaction

STALE_AFTER = timedelta(days=30)
SAO_PAULO = ZoneInfo("America/Sao_Paulo")
IMPORTED_SOURCES = (Source.cei, Source.avenue, Source.binance)
SOURCE_LABELS = {
    Source.cei: "B3",
    Source.avenue: "Avenue",
    Source.binance: "Binance",
    Source.manual: "Manual",
}


@dataclass
class SourceFreshness:
    source: Source
    label: str
    last_import_at: datetime | None
    # True when last_import_at came from max(transactions.created_at), the
    # only trace there is before a source's first recorded upload.
    last_import_inferred: bool
    covers_until: date | None
    last_transaction_date: date | None
    transactions: int
    stale: bool


@dataclass
class LedgerFreshness:
    sources: list[SourceFreshness]
    warnings: list[str]


def record_import_run(
    db: Session, source: Source, *, covers_until: date | None, imported: int, duplicates: int
) -> None:
    db.add(
        ImportRun(
            source=source, covers_until=covers_until, imported=imported, duplicates=duplicates
        )
    )
    db.commit()


def _as_utc(value: datetime) -> datetime:
    # SQLite hands timezone-aware columns back naive; they are stored UTC.
    return value if value.tzinfo else value.replace(tzinfo=timezone.utc)


def ledger_freshness(db: Session, now: datetime | None = None) -> LedgerFreshness:
    now = now or datetime.now(timezone.utc)
    tx_stats = {
        source: (count, last_date, last_created)
        for source, count, last_date, last_created in db.execute(
            select(
                Transaction.source,
                func.count(Transaction.id),
                func.max(Transaction.date),
                func.max(Transaction.created_at),
            ).group_by(Transaction.source)
        )
    }
    latest_run: dict[Source, ImportRun] = {}
    for run in db.execute(select(ImportRun).order_by(ImportRun.imported_at)).scalars():
        latest_run[run.source] = run

    sources: list[SourceFreshness] = []
    warnings: list[str] = []
    for source in (*IMPORTED_SOURCES, Source.manual):
        count, last_date, last_created = tx_stats.get(source, (0, None, None))
        run = latest_run.get(source)
        if run is not None:
            last_import, inferred = _as_utc(run.imported_at), False
        else:
            last_import = _as_utc(last_created) if last_created else None
            inferred = last_import is not None
        is_imported = source in IMPORTED_SOURCES
        stale = is_imported and count > 0 and (
            last_import is None or now - last_import > STALE_AFTER
        )
        label = SOURCE_LABELS[source]
        if stale:
            days = (now - last_import).days
            local = last_import.astimezone(SAO_PAULO)
            warnings.append(
                f"{label}: última importação há {days} dias ({local:%d/%m/%Y}). "
                "As quantidades podem estar desatualizadas — exporte e importe o extrato."
            )
        sources.append(
            SourceFreshness(
                source=source,
                label=label,
                last_import_at=last_import if is_imported else None,
                last_import_inferred=inferred if is_imported else False,
                covers_until=run.covers_until if run else None,
                last_transaction_date=last_date,
                transactions=count,
                stale=stale,
            )
        )
    return LedgerFreshness(sources=sources, warnings=warnings)
