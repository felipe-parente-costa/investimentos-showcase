"""Report endpoints: the years and the months.

A completed month is read from its stored snapshot (the reconciler job
creates it and keeps it current). The running month is computed on every
request, as of today, and stored nowhere: a stored photo of it went stale
the next day and contradicted the annual report."""

import re
from datetime import datetime, timezone
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db
from app.models.monthly_snapshot import MonthlySnapshot
from app.schemas.reports import (
    AnnualReportsOut,
    SnapshotDetailOut,
    SnapshotListOut,
    SnapshotSummaryOut,
)
from app.services.annual_reports import build_annual_reports
from app.services.history import today_sp
from app.services.reports import SnapshotData, build_snapshot_data

router = APIRouter(prefix="/reports")

YEAR_MONTH_RE = re.compile(r"^\d{4}-\d{2}$")
CENTS = Decimal("0.01")
PCT = Decimal("0.0001")


def _money(value: Decimal) -> Decimal:
    # The NUMERIC(24,10) column pads to 10 places on read; trim to cents.
    return value.quantize(CENTS)


def _pct(value: Decimal | None) -> Decimal | None:
    return value.quantize(PCT) if value is not None else None


def _current_month() -> str:
    # São Paulo's date: after 21:00 on the last day of a month the UTC date
    # is already next month.
    today = today_sp()
    return f"{today.year:04d}-{today.month:02d}"


def _summary(snapshot: MonthlySnapshot | SnapshotData) -> SnapshotSummaryOut:
    return SnapshotSummaryOut(
        year_month=snapshot.year_month,
        as_of_date=snapshot.as_of_date,
        total_brl=_money(snapshot.total_brl),
        month_return_pct=_pct(snapshot.month_return_pct),
        cumulative_return_pct=_pct(snapshot.cumulative_return_pct),
        income_month_brl=_money(snapshot.income_month_brl),
    )


def _detail(snapshot: MonthlySnapshot | SnapshotData) -> SnapshotDetailOut:
    stored = isinstance(snapshot, MonthlySnapshot)
    return SnapshotDetailOut(
        **_summary(snapshot).model_dump(),
        created_at=snapshot.created_at if stored else datetime.now(timezone.utc),
        last_recomputed_at=snapshot.last_recomputed_at if stored else None,
        recompute_reason=snapshot.recompute_reason if stored else None,
        positions=snapshot.payload.get("positions", []),
        allocation_class=snapshot.payload.get("allocation_class", {}),
        allocation_currency=snapshot.payload.get("allocation_currency", {}),
        allocation_broker=snapshot.payload.get("allocation_broker", {}),
        usd_brl_rate=snapshot.payload.get("usd_brl_rate"),
    )


@router.get("/annual", response_model=AnnualReportsOut)
def list_annual(db: Session = Depends(get_db)) -> AnnualReportsOut:
    """One report per calendar year, newest first, computed from the engine
    on request (nothing stored, so it always reflects the current book)."""
    return AnnualReportsOut.model_validate(build_annual_reports(db), from_attributes=True)


@router.get("/monthly", response_model=SnapshotListOut)
def list_monthly(db: Session = Depends(get_db)) -> SnapshotListOut:
    # Up to and without the running month: a row of it may still exist, from
    # when a button stored one.
    items: list[MonthlySnapshot | SnapshotData] = list(
        db.execute(
            select(MonthlySnapshot)
            .where(MonthlySnapshot.year_month < _current_month())
            .order_by(MonthlySnapshot.year_month)
        ).scalars()
    )
    running = build_snapshot_data(db, today_sp())
    if running is not None:
        items.append(running)
    return SnapshotListOut(items=[_summary(item) for item in items])


@router.get("/monthly/{year_month}", response_model=SnapshotDetailOut)
def get_monthly(year_month: str, db: Session = Depends(get_db)) -> SnapshotDetailOut:
    if not YEAR_MONTH_RE.match(year_month):
        raise HTTPException(status_code=422, detail="Use o formato AAAA-MM.")
    if year_month == _current_month():
        snapshot = build_snapshot_data(db, today_sp())
    else:
        snapshot = db.execute(
            select(MonthlySnapshot).where(MonthlySnapshot.year_month == year_month)
        ).scalar_one_or_none()
    if snapshot is None:
        raise HTTPException(status_code=404, detail="Relatório não encontrado.")
    return _detail(snapshot)
