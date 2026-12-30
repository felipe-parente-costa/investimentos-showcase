from datetime import date, datetime
from decimal import Decimal

from pydantic import BaseModel, Field


class SkippedRowOut(BaseModel):
    row: int
    movement_type: str
    reason: str


class ImportWarningOut(BaseModel):
    row: int
    ticker: str
    date: date
    quantity: Decimal
    message: str


class CashIn(BaseModel):
    amount: Decimal = Field(ge=0, max_digits=14, decimal_places=2)


class CashBalanceOut(BaseModel):
    currency: str
    amount: Decimal
    as_of: date


class ImportResultOut(BaseModel):
    imported: int
    duplicates: int
    skipped: list[SkippedRowOut]
    warnings: list[ImportWarningOut] = []
    # Lending-events import only: reference rows added to lending_events vs
    # already known (timeline-extension idempotency). None for other sources.
    events_added: int | None = None
    events_known: int | None = None
    # True when nothing was written: the upload ran the real import path
    # and everything it did was rolled back. Absent on a real import.
    preview: bool | None = None
    # The account balance the file leads to (Avenue and XP statements).
    cash: CashBalanceOut | None = None


class SourceFreshnessOut(BaseModel):
    source: str
    label: str
    last_import_at: datetime | None
    last_import_inferred: bool
    covers_until: date | None
    last_transaction_date: date | None
    transactions: int
    stale: bool


class LedgerFreshnessOut(BaseModel):
    sources: list[SourceFreshnessOut]
    warnings: list[str]
