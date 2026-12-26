"""Alerts: what fired (the pop-ups), and the rules the user sets.

The pop-ups read GET /alerts; the scheduler evaluates every five minutes
(collect_observations -> services.alerts.evaluate), and POST /alerts/evaluate
runs it at once, so a rule just created can fire without waiting.
"""

import re
from datetime import date, datetime, timezone
from decimal import Decimal
from urllib.parse import quote

from fastapi import APIRouter, Depends, HTTPException
from pydantic import BaseModel, Field
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.api.portfolio import allocation_values, get_portfolio, portfolio_health
from app.core.db import get_db
from app.models.alert import Alert, AlertRule
from app.services.alerts import Observation, evaluate, mark_seen, recent
from app.services.allocation import build_allocation
from app.services.data_health import WARNING
from app.services.history import today_sp
from app.services.income_calendar import build_income_calendar
from app.services.quotes import SAO_PAULO

router = APIRouter(prefix="/alerts")

KIND_LABELS = {"dividend": "dividendo", "jcp": "JCP", "yield": "rendimento", "other": "provento"}
CURRENCY_SYMBOL = {"BRL": "R$", "USD": "US$"}
_DUE = re.compile(r"líquidos a receber em (\d{2}/\d{2}/\d{4})")
QUOTES_HOLD = 30  # minutes stale quotes must last before they pop up


def _money(value: Decimal, currency: str = "BRL") -> str:
    text = f"{value.quantize(Decimal('0.01')):,.2f}".replace(",", "_").replace(".", ",").replace("_", ".")
    return f"{CURRENCY_SYMBOL.get(currency, currency)} {text}"


def _number(value: Decimal) -> str:
    text = f"{value.normalize():f}" if value != 0 else "0"
    return text.replace(".", ",")


def _plain(value: Decimal) -> Decimal:
    """30.0000000000 -> 30, without normalize()'s 3E+1."""
    return Decimal(f"{value.normalize():f}")


def _points(fraction: Decimal) -> str:
    return f"{abs(fraction) * 100:.1f}".replace(".", ",")


def _date(day) -> str:
    return day.strftime("%d/%m/%Y")


def collect_observations(db: Session) -> list[Observation]:
    """Everything that is true right now and worth telling."""
    from datetime import timedelta

    portfolio = get_portfolio(db)
    observations: list[Observation] = []
    rules = db.execute(select(AlertRule)).scalars().all()

    quoted = {}
    for position in portfolio.positions:
        if position.quote_price is not None:
            quoted.setdefault(position.ticker, position)
    for rule in (r for r in rules if r.kind == "price"):
        position = quoted.get(rule.ticker)
        if position is None:
            continue
        price = position.quote_price
        above = rule.direction == "above"
        if (price >= rule.threshold) if above else (price <= rule.threshold):
            currency = position.quote_currency or position.currency
            observations.append(
                Observation(
                    key=f"price:{rule.id}",
                    kind="price",
                    severity="info",
                    title=f"{rule.ticker} {'acima' if above else 'abaixo'} de {_money(rule.threshold, currency)}",
                    message=(
                        f"Cotação {_money(price, currency)}"
                        + (f" em {_date(position.quote_date)}" if position.quote_date else "")
                        + f"; preço médio {_money(position.average_price, position.currency)}."
                    ),
                    link=f"#/ativo/{quote(rule.ticker)}",
                )
            )

    allocation_rule = next((r for r in rules if r.kind == "allocation"), None)
    if allocation_rule is not None:
        values, _ = allocation_values(portfolio)
        allocation = build_allocation(db, values)
        limit = allocation_rule.threshold / 100
        for bucket in allocation.buckets:
            if bucket.deviation_pct is None or abs(bucket.deviation_pct) <= limit:
                continue
            under = bucket.deviation_pct < 0
            observations.append(
                Observation(
                    key=f"allocation:{bucket.key}:{'under' if under else 'over'}",
                    kind="allocation",
                    severity="info",
                    title=f"{bucket.label}: {_points(bucket.deviation_pct)} p.p. {'abaixo' if under else 'acima'} da meta",
                    message=(
                        f"Peso {_points(bucket.weight_pct)}% contra meta de {_points(bucket.target_pct)}%."
                        + (" O próximo aporte aqui aproxima da meta." if under else " Aportes nos outros segmentos aproximam da meta.")
                    ),
                    link="#/planejamento",
                )
            )

    today = today_sp()
    for payment in build_income_calendar(db).announced:
        kind = KIND_LABELS.get(payment.kind, "provento")
        identity = f"{payment.ticker}:{payment.kind}:{payment.record_date}:{payment.rate.normalize()}"
        when = _date(payment.payment_date) if payment.payment_date else "data a definir"
        observations.append(
            Observation(
                key=f"dividend:new:{identity}",
                kind="dividend",
                severity="info",
                title=f"{payment.ticker} anunciou {kind}",
                message=(
                    f"{_money(payment.net_brl)} líquidos a receber em {when} "
                    f"({_number(payment.quantity)} cotas na data-com, {_date(payment.record_date)})."
                ),
                link="#/proventos",
                baseline_silent=True,
            )
        )
        if payment.payment_date == today:
            observations.append(
                Observation(
                    key=f"dividend:paid:{identity}",
                    kind="dividend",
                    severity="info",
                    title=f"Hoje cai {kind} de {payment.ticker}",
                    message=f"{_money(payment.net_brl)} líquidos.",
                    link="#/proventos",
                )
            )

    for issue in portfolio_health(db, portfolio).issues:
        if issue.severity != WARNING:
            continue
        if issue.key == "quotes":
            observations.append(
                Observation(
                    key="op:quotes",
                    kind="operational",
                    severity="warning",
                    title=issue.title,
                    message=f"{issue.explanation} Afetados: {', '.join(issue.items)}.",
                    min_duration=timedelta(minutes=QUOTES_HOLD),
                )
            )
            continue
        for item in issue.items:
            # Keyed by what it is about, not by its wording: "há 122 dias"
            # becomes "há 123 dias" tomorrow and must not fire again.
            subject = item.split(":")[0] if issue.key == "ledger" else item if issue.key == "no_fx" else ""
            observations.append(
                Observation(
                    key=f"op:{issue.key}:{subject}",
                    kind="operational",
                    severity="warning",
                    title=issue.title,
                    message=item if issue.key != "no_fx" else f"{item}: {issue.explanation}",
                    link="#/import" if issue.key == "ledger" else None,
                )
            )
    return observations


def _current_wording(alert: Alert, today: date) -> tuple[str, str]:
    """An alert keeps the words of the day it fired, and stays in the bell for
    weeks: "a receber em 21/12" still read as future on 25/12. The date is
    said to have been the announced one, not that the money arrived — only
    the statement knows that."""
    title, message = alert.title, alert.message
    if alert.kind != "dividend":
        return title, message
    due = _DUE.search(message)
    if due and datetime.strptime(due.group(1), "%d/%m/%Y").date() < today:
        message = _DUE.sub(r"líquidos, com pagamento marcado para \1", message)
    created = alert.created_at
    if created.tzinfo is None:
        created = created.replace(tzinfo=timezone.utc)
    day = created.astimezone(SAO_PAULO).date()
    if title.startswith("Hoje cai ") and day < today:
        title = f"{title.removeprefix('Hoje cai ')}: pagamento em {_date(day)}"
        title = title[0].upper() + title[1:]
    return title, message


def run_evaluation(db: Session) -> int:
    return len(evaluate(db, collect_observations(db)))


class AlertOut(BaseModel):
    id: int
    kind: str
    severity: str
    title: str
    message: str
    link: str | None
    created_at: datetime
    seen_at: datetime | None

    model_config = {"from_attributes": True}


class AlertsOut(BaseModel):
    unread: int
    items: list[AlertOut]


class PriceRuleIn(BaseModel):
    ticker: str = Field(min_length=1, max_length=40)
    direction: str = Field(pattern="^(above|below)$")
    threshold: Decimal = Field(gt=0)


class AllocationRuleIn(BaseModel):
    # percentage points; null removes the rule
    threshold_pp: Decimal | None = Field(default=None, gt=0, le=100)


class PriceRuleOut(BaseModel):
    id: int
    ticker: str
    direction: str
    threshold: Decimal
    currency: str | None
    current_price: Decimal | None
    created_at: datetime


class RulesOut(BaseModel):
    price: list[PriceRuleOut]
    allocation_threshold_pp: Decimal | None


@router.get("", response_model=AlertsOut)
def list_alerts(limit: int = 50, db: Session = Depends(get_db)) -> AlertsOut:
    unread, items = recent(db, max(1, min(limit, 200)))
    today = today_sp()
    out = []
    for alert in items:
        item = AlertOut.model_validate(alert)
        item.title, item.message = _current_wording(alert, today)
        out.append(item)
    return AlertsOut(unread=unread, items=out)


@router.post("/seen", response_model=AlertsOut)
def mark_all_seen(db: Session = Depends(get_db)) -> AlertsOut:
    mark_seen(db)
    return list_alerts(50, db)


@router.post("/{alert_id}/seen", response_model=AlertsOut)
def mark_one_seen(alert_id: int, db: Session = Depends(get_db)) -> AlertsOut:
    mark_seen(db, alert_id)
    return list_alerts(50, db)


@router.post("/evaluate", response_model=AlertsOut)
def evaluate_now(db: Session = Depends(get_db)) -> AlertsOut:
    run_evaluation(db)
    return list_alerts(50, db)


@router.get("/rules", response_model=RulesOut)
def get_rules(db: Session = Depends(get_db)) -> RulesOut:
    rules = db.execute(select(AlertRule).order_by(AlertRule.created_at)).scalars().all()
    prices = {}
    for position in get_portfolio(db).positions:
        if position.quote_price is not None:
            prices.setdefault(position.ticker, position)
    allocation = next((r for r in rules if r.kind == "allocation"), None)
    return RulesOut(
        price=[
            PriceRuleOut(
                id=r.id, ticker=r.ticker, direction=r.direction, threshold=_plain(r.threshold),
                currency=(prices[r.ticker].quote_currency if r.ticker in prices else None),
                current_price=(prices[r.ticker].quote_price if r.ticker in prices else None),
                created_at=r.created_at,
            )
            for r in rules
            if r.kind == "price"
        ],
        allocation_threshold_pp=_plain(allocation.threshold) if allocation else None,
    )


@router.post("/rules/price", response_model=RulesOut, status_code=201)
def add_price_rule(payload: PriceRuleIn, db: Session = Depends(get_db)) -> RulesOut:
    ticker = payload.ticker.strip().upper()
    held = {p.ticker.upper(): p.ticker for p in get_portfolio(db).positions if p.quote_price is not None}
    if ticker not in held:
        raise HTTPException(status_code=422, detail=f"{ticker} não é uma posição com cotação na carteira.")
    db.add(
        AlertRule(kind="price", ticker=held[ticker], direction=payload.direction,
                  threshold=payload.threshold, created_at=datetime.now(timezone.utc))
    )
    db.commit()
    return get_rules(db)


@router.delete("/rules/{rule_id}", response_model=RulesOut)
def delete_rule(rule_id: int, db: Session = Depends(get_db)) -> RulesOut:
    rule = db.get(AlertRule, rule_id)
    if rule is None:
        raise HTTPException(status_code=404, detail="Regra não encontrada.")
    db.delete(rule)
    db.commit()
    return get_rules(db)


@router.put("/rules/allocation", response_model=RulesOut)
def set_allocation_rule(payload: AllocationRuleIn, db: Session = Depends(get_db)) -> RulesOut:
    for rule in db.execute(select(AlertRule).where(AlertRule.kind == "allocation")).scalars():
        db.delete(rule)
    if payload.threshold_pp is not None:
        db.add(AlertRule(kind="allocation", threshold=payload.threshold_pp,
                         created_at=datetime.now(timezone.utc)))
    db.commit()
    return get_rules(db)
