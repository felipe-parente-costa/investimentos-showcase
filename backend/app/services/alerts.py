"""Alerts: tell the user once when something starts, never while it lasts.

Every evaluation turns the current state of the book into a list of
Observations — conditions that are true right now, each with a stable key
("price:3", "allocation:fii:under", "op:ledger:0", "dividend:new:...").
An alert is created on the way in: the first evaluation that sees a key
(after it has held for its kind's minimum duration) fires it; later ones
stay quiet; when the key stops being observed its state is dropped, so the
next time the condition starts it fires again. That is what keeps a pop-up
from repeating every five minutes, and what makes a price alert re-arm
after the price comes back. Re-arming waits REARM_AFTER of the condition
staying clear: a price or a bucket hovering at its threshold crosses it
back and forth between evaluations, and each crossing would be a new pop-up.

The very first evaluation ever has nothing to compare with. Observations
marked `baseline_silent` (dividends already announced before alerts
existed) are then recorded as known without a pop-up — twenty of them at
once would be noise, not news.
"""

from dataclasses import dataclass
from datetime import datetime, timedelta, timezone

from sqlalchemy import delete, func, select
from sqlalchemy.orm import Session

from app.models.alert import Alert, AlertCondition

SEEN_RETENTION = timedelta(days=90)
REARM_AFTER = timedelta(hours=12)


@dataclass(frozen=True)
class Observation:
    key: str
    kind: str  # price | allocation | dividend | operational
    severity: str  # info | warning
    title: str
    message: str
    link: str | None = None
    min_duration: timedelta = timedelta(0)
    baseline_silent: bool = False


def _aware(moment: datetime) -> datetime:
    return moment if moment.tzinfo else moment.replace(tzinfo=timezone.utc)


def evaluate(
    db: Session, observations: list[Observation], now: datetime | None = None
) -> list[Alert]:
    """Fire what just started, forget what stopped. Returns the new alerts."""
    now = now or datetime.now(timezone.utc)
    conditions = {c.key: c for c in db.execute(select(AlertCondition)).scalars()}
    first_run = not conditions and db.execute(select(Alert.id).limit(1)).first() is None
    observed: set[str] = set()
    created: list[Alert] = []
    for item in observations:
        if item.key in observed:
            continue
        observed.add(item.key)
        condition = conditions.get(item.key)
        if condition is not None:
            condition.cleared_at = None  # back (or never gone): still told once
        if condition is None:
            condition = AlertCondition(key=item.key, since=now, fired=False)
            db.add(condition)
            conditions[item.key] = condition
        if condition.fired or now - _aware(condition.since) < item.min_duration:
            continue
        condition.fired = True
        if first_run and item.baseline_silent:
            continue
        alert = Alert(
            key=item.key, kind=item.kind, severity=item.severity, title=item.title,
            message=item.message, link=item.link, created_at=now, seen_at=None,
        )
        db.add(alert)
        created.append(alert)
    for key, condition in conditions.items():
        if key in observed:
            continue
        if not condition.fired:
            db.delete(condition)  # never told: its hold restarts from zero
        elif condition.cleared_at is None:
            condition.cleared_at = now
        elif now - _aware(condition.cleared_at) >= REARM_AFTER:
            db.delete(condition)
    # "fetch": SQLite hands datetimes back without a timezone, so the
    # default in-Python sync of the deleted rows cannot compare them.
    db.execute(
        delete(Alert)
        .where(Alert.seen_at.is_not(None), Alert.created_at < now - SEEN_RETENTION)
        .execution_options(synchronize_session="fetch")
    )
    db.commit()
    return created


def recent(db: Session, limit: int = 50) -> tuple[int, list[Alert]]:
    unread = db.execute(select(func.count(Alert.id)).where(Alert.seen_at.is_(None))).scalar_one()
    items = db.execute(
        select(Alert).order_by(Alert.created_at.desc(), Alert.id.desc()).limit(limit)
    ).scalars().all()
    return unread, items


def mark_seen(db: Session, alert_id: int | None = None) -> int:
    """One alert, or all of them when `alert_id` is None."""
    now = datetime.now(timezone.utc)
    query = select(Alert).where(Alert.seen_at.is_(None))
    if alert_id is not None:
        query = query.where(Alert.id == alert_id)
    rows = db.execute(query).scalars().all()
    for row in rows:
        row.seen_at = now
    db.commit()
    return len(rows)
