"""Announced cash distributions, from B3's public listed-companies pages.

The same data the B3 site shows under "Proventos em dinheiro": free, no
token, no quota. One request per issuer:

- companies: listedCompaniesProxy/CompanyCall/GetListedSupplementCompany
  payload {"issuingCompany": "BBSE", "language": "pt-br"}
- funds (FIIs): fundsProxy/fundsCall/GetListedSupplementFunds
  payload {"cnpj": "0", "identifierFund": "MXRF", "typeFund": 7}

the payload base64-encoded as the last path segment. What bites:

- the body is JSON inside a JSON string (decode until it stops being one),
  and a browser User-Agent is required;
- an unknown issuer answers 200 with a shell named "ISIN GENERIC" and no
  events, and one B3 no longer lists (renamed after a merger) answers 200 with an empty
  body — neither is an error;
- the events list every share class of the issuer; the class is in the
  ISIN (BR<code>ACNOR<digit> -> ON -> <code>3). Subscription receipts (R28M19) pay
  their own amounts and are not the quota: they are left out;
- the list is recent events only, not the full history (FIIs: about a
  year), which is enough for what is still to be paid;
- GetListedCashDividends, the other endpoint, has no payment date.

`rate` is gross per share. Checked against the ledger (quantity on the
record date x rate, JCP less 15%): the prediction lands within 1% of what
was actually received over twelve months.
"""

import base64
import json
import logging
import time
from dataclasses import dataclass
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal, InvalidOperation

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.models.dividend_event import DividendEvent
from app.models.enums import AssetClass, Market
from app.models.transaction import Transaction
from app.services.cotahist import BROWSER_UA, HTTP_TIMEOUT
from app.services.history import _holding_windows, today_sp
from app.services.portfolio import _engine_order

logger = logging.getLogger(__name__)

BASE_URL = "https://sistemaswebb3-listados.b3.com.br"
COMPANY_PATH = "listedCompaniesProxy/CompanyCall/GetListedSupplementCompany"
FUND_PATH = "fundsProxy/fundsCall/GetListedSupplementFunds"
FII_TYPE = 7
UNKNOWN_ISSUER = "ISIN GENERIC"

# Share class by the ISIN's instrument block (characters 7 onwards).
CLASS_SUFFIX = {
    "ACNOR": "3",  # ordinária
    "ACNPR": "4",  # preferencial
    "ACNPA": "5",  # preferencial classe A
    "ACNPB": "6",  # preferencial classe B
    "CDAM": "11",  # unit
    "UNT": "11",  # unit
    "CTF": "11",  # cota de fundo
}
KIND_BY_LABEL = {
    "DIVIDENDO": "dividend",
    "JRS CAP PROPRIO": "jcp",
    "RENDIMENTO": "yield",
}
# A position closed up to this long ago may still have something to receive:
# the right is fixed on the record date and some issuers pay over a year
# later (a dividend declared in one year can be paid in installments up to
# two years after).
RECENTLY_HELD = timedelta(days=730)
# The job also runs at startup, and a deploy restarts the process
# several times a day; one read of B3 a day is enough.
REFRESH_EVERY = timedelta(hours=20)
RATE_TOLERANCE = Decimal("1e-9")
PAUSE_BETWEEN_ISSUERS = 0.5  # seconds — a courtesy, there is no stated limit


class B3DividendsError(Exception):
    pass


@dataclass(frozen=True)
class AnnouncedEvent:
    ticker: str
    isin: str
    kind: str
    label: str
    rate: Decimal
    approved_on: date | None
    record_date: date
    payment_date: date | None
    related_to: str | None


def ticker_of(isin: str, issuer: str) -> str | None:
    """BR<code>ACNOR<digit> -> <code>3; None for anything that is not the share or the
    quota itself (subscription receipts, other issuers)."""
    if len(isin) != 12 or isin[2:6] != issuer:
        return None
    block = isin[6:]
    for prefix, suffix in CLASS_SUFFIX.items():
        if block.startswith(prefix):
            return issuer + suffix
    return None


def _date(text: str | None) -> date | None:
    try:
        return datetime.strptime((text or "").strip(), "%d/%m/%Y").date()
    except ValueError:
        return None


def _decode(body: str) -> dict:
    try:
        payload = json.loads(body)
        while isinstance(payload, str):
            payload = json.loads(payload)
    except json.JSONDecodeError as exc:
        raise B3DividendsError(f"response is not JSON: {exc}") from exc
    if isinstance(payload, list):
        payload = payload[0] if payload else {}
    if not isinstance(payload, dict):
        raise B3DividendsError(f"unexpected payload of type {type(payload).__name__}")
    return payload


def parse_supplement(body: str, issuer: str) -> list[AnnouncedEvent]:
    """The cash distributions of one issuer's supplement, one per share
    class the book can hold. An unknown issuer yields nothing."""
    if not body.strip():
        return []  # an issuer B3 no longer lists (one renamed after a merger)
    payload = _decode(body)
    if UNKNOWN_ISSUER in (payload.get("tradingName"), payload.get("fund")):
        return []
    if (payload.get("code") or "").strip() != issuer:
        raise B3DividendsError(
            f"asked for {issuer}, got {payload.get('code')!r} — unexpected layout"
        )
    events: list[AnnouncedEvent] = []
    for item in payload.get("cashDividends") or []:
        isin = (item.get("isinCode") or "").strip()
        ticker = ticker_of(isin, issuer)
        record_date = _date(item.get("lastDatePrior"))
        if ticker is None or record_date is None:
            continue
        try:
            rate = Decimal((item.get("rate") or "").replace(".", "").replace(",", "."))
        except InvalidOperation:
            continue
        if rate <= 0:
            continue
        label = (item.get("label") or "").strip()
        events.append(
            AnnouncedEvent(
                ticker=ticker,
                isin=isin,
                kind=KIND_BY_LABEL.get(label, "other"),
                label=label,
                rate=rate,
                approved_on=_date(item.get("approvedOn")),
                record_date=record_date,
                payment_date=_date(item.get("paymentDate")),
                related_to=(item.get("relatedTo") or "").strip() or None,
            )
        )
    return events


def _get(path: str, payload: dict) -> str:
    token = base64.b64encode(json.dumps(payload, separators=(",", ":")).encode()).decode()
    url = f"{BASE_URL}/{path}/{token}"
    try:
        response = httpx.get(
            url, timeout=HTTP_TIMEOUT, headers={"User-Agent": BROWSER_UA},
            follow_redirects=True,
        )
    except httpx.HTTPError as exc:
        raise B3DividendsError(f"{path}: {exc}") from exc
    if response.status_code != 200:
        raise B3DividendsError(f"{path}: HTTP {response.status_code}")
    return response.text


def fetch_announced(issuer: str, *, fund: bool) -> list[AnnouncedEvent]:
    if fund:
        body = _get(FUND_PATH, {"cnpj": "0", "identifierFund": issuer, "typeFund": FII_TYPE})
    else:
        body = _get(COMPANY_PATH, {"issuingCompany": issuer, "language": "pt-br"})
    return parse_supplement(body, issuer)


# Injectable so tests never reach B3.
FETCHER = fetch_announced


def issuers_to_watch(db: Session) -> dict[tuple[str, bool], set[str]]:
    """(issuer code, is a fund) -> its tickers in the book that are held now
    or were until recently. One request serves every class of an issuer
    (a company's ON and PN shares share one issuer code)."""
    transactions = sorted(
        (
            tx
            for tx in db.execute(select(Transaction)).scalars()
            if tx.market is Market.br
            and tx.asset_class in (AssetClass.stock, AssetClass.fii)
        ),
        key=_engine_order,
    )
    today = today_sp()
    watch: dict[tuple[str, bool], set[str]] = {}
    classes = {tx.ticker: tx.asset_class for tx in transactions}
    for ticker, (_, last_held) in _holding_windows(transactions, today).items():
        if last_held < today - RECENTLY_HELD or len(ticker) < 5:
            continue
        key = (ticker[:4], classes[ticker] is AssetClass.fii)
        watch.setdefault(key, set()).add(ticker)
    return watch


def store_events(
    db: Session, events: list[AnnouncedEvent], tickers: set[str]
) -> tuple[int, int, int]:
    """Make the stored events of `tickers` mirror one issuer's list.
    Returns (new, updated, removed).

    An event is told apart by its payment date too: one dividend paid in
    installments repeats ticker, label, record date and rate (one dividend
    seen paid in three yearly installments, another in four).
    Keyed without it, every read after the first wrote the installments'
    dates over one another, losing one and counting another twice. Rows
    are matched exactly first; what is left is matched without the payment
    date (B3 set or moved it). A stored row the list no longer carries,
    dated inside the span the list covers, was withdrawn or corrected by
    B3 and goes; older rows are past the list's horizon and stay."""
    now = datetime.now(timezone.utc)
    stored = db.execute(
        select(DividendEvent).where(DividendEvent.ticker.in_(tickers))
    ).scalars().all()
    unmatched = list(stored)
    wanted = [event for event in events if event.ticker in tickers]

    def take(event: AnnouncedEvent, exact: bool) -> DividendEvent | None:
        for row in unmatched:
            if (
                (row.ticker, row.label, row.record_date)
                == (event.ticker, event.label, event.record_date)
                # B3 writes 11 decimals; the column keeps 10.
                and abs(row.rate - event.rate) <= RATE_TOLERANCE
                and (not exact or row.payment_date == event.payment_date)
            ):
                unmatched.remove(row)
                return row
        return None

    pairs: list[tuple[AnnouncedEvent, DividendEvent | None]] = []
    for event in wanted:
        pairs.append((event, take(event, exact=True)))
    pairs = [(event, row or take(event, exact=False)) for event, row in pairs]

    created = updated = 0
    for event, row in pairs:
        if row is None:
            db.add(
                DividendEvent(
                    ticker=event.ticker, isin=event.isin, kind=event.kind,
                    label=event.label, rate=event.rate, approved_on=event.approved_on,
                    record_date=event.record_date, payment_date=event.payment_date,
                    related_to=event.related_to, source="b3", fetched_at=now,
                )
            )
            created += 1
            continue
        if (row.payment_date, row.approved_on, row.related_to) != (
            event.payment_date, event.approved_on, event.related_to,
        ):
            row.payment_date = event.payment_date
            row.approved_on = event.approved_on
            row.related_to = event.related_to
            updated += 1
        row.fetched_at = now

    removed = 0
    if events:
        horizon = min(event.record_date for event in events)
        for row in unmatched:
            if row.record_date >= horizon:
                db.delete(row)
                removed += 1
    db.commit()
    return created, updated, removed


def refresh_dividend_events(db: Session, *, force: bool = False) -> dict[str, int] | None:
    """Reads B3 once for every issuer worth watching and stores what it
    announced. None when the last read is recent enough to skip. An issuer
    that fails is logged and left for the next run; the others still land."""
    latest = db.execute(select(func.max(DividendEvent.fetched_at))).scalar()
    if latest is not None and not force:
        if latest.tzinfo is None:
            latest = latest.replace(tzinfo=timezone.utc)
        if datetime.now(timezone.utc) - latest < REFRESH_EVERY:
            return None
    watch = issuers_to_watch(db)
    totals = {"issuers": 0, "failed": 0, "new": 0, "updated": 0, "removed": 0}
    for index, ((issuer, fund), tickers) in enumerate(sorted(watch.items())):
        if index:
            time.sleep(PAUSE_BETWEEN_ISSUERS)
        try:
            events = FETCHER(issuer, fund=fund)
        except B3DividendsError as exc:
            totals["failed"] += 1
            logger.warning("B3 dividends %s: %s — left for the next run", issuer, exc)
            continue
        created, updated, removed = store_events(db, events, tickers)
        totals["issuers"] += 1
        totals["new"] += created
        totals["updated"] += updated
        totals["removed"] += removed
    return totals
