"""Read the Binance account through its API (read-only key) and import it.

The key lives in backend/.env (APP_BINANCE_API_KEY / APP_BINANCE_API_SECRET,
outside git). It was checked on 2026-11-13 against
/sapi/v1/account/apiRestrictions: reading only — no trading, withdrawal,
margin, futures or transfer. Nothing here ever sends anything but GETs.

What is read, all through app/parsers/binance_api.py and the importer (so a
fill already imported from a Trade History file is a duplicate, not a new
row): spot fills on the BRL and USDT pairs of the tracked coins, Converts,
"Comprar cripto" payments and withdrawals; deposits and Earn rewards are
read only to be reported. USDT-quoted fills get their BRL cost from the
PTAX of the day, as the file import does.

The first run reads everything since FULL_START. Later runs start a week
before the newest row this sync wrote, so a late-settling movement is not
missed and a quiet account does not re-read four years every day. A trade
older than about November 2024 is not served by the API at all; those come
from the exports already in the book.
"""

import hashlib
import hmac
import logging
import time
import urllib.parse
from dataclasses import dataclass, field
from datetime import date, datetime, timedelta, timezone
from decimal import Decimal

import httpx
from sqlalchemy import func, select
from sqlalchemy.orm import Session

from app.core.config import settings
from app.models.enums import Market, Source
from app.models.transaction import Transaction
from app.parsers.base import ParseResult, SkippedRow
from app.parsers.binance import convert_usdt_to_brl
from app.parsers.binance_api import (
    QUOTES,
    TRACKED,
    parse_converts,
    parse_fiat_payments,
    parse_trades,
    parse_withdrawals,
    unsupported,
)
from app.services.freshness import record_import_run
from app.services.fx import get_usd_brl
from app.services.importer import import_transactions

logger = logging.getLogger(__name__)

BASE_URL = "https://api.binance.com"
FULL_START = datetime(2022, 10, 1, tzinfo=timezone.utc)
OVERLAP = timedelta(days=7)
NOTE_PREFIX = "Binance API"
PAUSE = 0.25  # seconds between calls; the account endpoints throttle bursts
RETRIES = 3
RECV_WINDOW_MS = 10_000
INVALID_SYMBOL = -1121  # Binance's code for a pair that does not exist
# Binance refuses a signed call whose timestamp is RECV_WINDOW_MS off its own
# clock (code -1021), and a WSL clock drifts after the laptop sleeps. Every
# sync measures the offset to the server first and signs with it.
_clock_offset_ms = 0


class BinanceApiError(Exception):
    def __init__(self, message: str, code: int | None = None) -> None:
        super().__init__(message)
        self.code = code  # Binance's own error code, when it sent one


@dataclass
class SyncResult:
    imported: int = 0
    duplicates: int = 0
    skipped: list[SkippedRow] = field(default_factory=list)
    started_at: datetime | None = None


def configured() -> bool:
    return bool(settings.binance_api_key and settings.binance_api_secret)


def _error_code(response: httpx.Response) -> int | None:
    try:
        body = response.json()
    except ValueError:
        return None
    return body.get("code") if isinstance(body, dict) else None


def _sync_clock() -> None:
    """Offset between Binance's clock and this machine's, from the public
    (unsigned) time endpoint; left at zero when it cannot be read."""
    global _clock_offset_ms
    try:
        sent = time.time() * 1000
        response = httpx.get(f"{BASE_URL}/api/v3/time", timeout=10)
        received = time.time() * 1000
        server = response.json()["serverTime"]
    except (httpx.HTTPError, ValueError, KeyError, TypeError):
        return
    _clock_offset_ms = int(server - (sent + received) / 2)


def _get(path: str, params: dict) -> object:
    """One signed GET, retried with back-off when Binance throttles."""
    for attempt in range(RETRIES):
        signed = dict(
            params,
            timestamp=int(time.time() * 1000) + _clock_offset_ms,
            recvWindow=RECV_WINDOW_MS,
        )
        query = urllib.parse.urlencode(signed)
        signature = hmac.new(
            settings.binance_api_secret.encode(), query.encode(), hashlib.sha256
        ).hexdigest()
        try:
            response = httpx.get(
                f"{BASE_URL}{path}?{query}&signature={signature}",
                headers={"X-MBX-APIKEY": settings.binance_api_key},
                timeout=20,
            )
        except httpx.HTTPError as exc:
            raise BinanceApiError(f"{path}: {exc}") from exc
        if response.status_code == 429 and attempt < RETRIES - 1:
            time.sleep(5 * (attempt + 1))
            continue
        if response.status_code != 200:
            raise BinanceApiError(
                f"{path}: HTTP {response.status_code} {response.text[:200]}",
                code=_error_code(response),
            )
        time.sleep(PAUSE)
        try:
            return response.json()
        except ValueError as exc:
            raise BinanceApiError(f"{path}: response is not JSON") from exc
    raise BinanceApiError(f"{path}: throttled")


def _windows(start: datetime, end: datetime, days: int):
    while start < end:
        stop = min(start + timedelta(days=days), end)
        yield int(start.timestamp() * 1000), int(stop.timestamp() * 1000)
        start = stop


def _trades(symbol: str) -> list[dict] | None:
    rows: list[dict] = []
    from_id = 0
    while True:
        try:
            page = _get("/api/v3/myTrades", {"symbol": symbol, "fromId": from_id, "limit": 1000})
        except BinanceApiError as exc:
            # Only "no such pair" means the pair is not there. Any other
            # refusal (a clock out of the window, a revoked key) must fail
            # the sync, not read as an account with no trades.
            if exc.code == INVALID_SYMBOL:
                return None
            raise
        rows += page
        if len(page) < 1000:
            return rows
        from_id = page[-1]["id"] + 1


def fetch(start: datetime, end: datetime) -> dict[str, object]:
    """Everything the sync reads, as the API returns it."""
    _sync_clock()
    data: dict[str, object] = {"trades": {}}
    for coin in sorted(TRACKED):
        for quote in QUOTES:
            symbol = f"{coin}{quote}"
            trades = _trades(symbol)
            if trades is not None:
                data["trades"][symbol] = trades
    data["converts"] = [
        row
        for a, b in _windows(start, end, 29)
        for row in (_get("/sapi/v1/convert/tradeFlow", {"startTime": a, "endTime": b, "limit": 1000}).get("list") or [])
    ]
    data["fiat_payments"] = [
        row
        for a, b in _windows(start, end, 89)
        for row in (_get("/sapi/v1/fiat/payments", {"transactionType": 0, "beginTime": a, "endTime": b, "rows": 500}).get("data") or [])
    ]
    data["withdrawals"] = [
        row
        for a, b in _windows(start, end, 89)
        for row in _get("/sapi/v1/capital/withdraw/history", {"startTime": a, "endTime": b})
    ]
    data["deposits"] = [
        row
        for a, b in _windows(start, end, 89)
        for row in _get("/sapi/v1/capital/deposit/hisrec", {"startTime": a, "endTime": b})
    ]
    data["rewards"] = [
        row
        for a, b in _windows(start, end, 179)
        for row in (_get("/sapi/v1/asset/assetDividend", {"startTime": a, "endTime": b, "limit": 500}).get("rows") or [])
    ]
    return data


# Injectable so tests never reach Binance.
FETCHER = fetch


def sync_start(db: Session, full: bool = False) -> datetime:
    if full:
        return FULL_START
    newest = db.execute(
        select(func.max(Transaction.date)).where(
            Transaction.source == Source.binance, Transaction.notes.like(f"{NOTE_PREFIX}%")
        )
    ).scalar()
    if newest is None:
        return FULL_START
    return max(FULL_START, datetime.combine(newest, datetime.min.time(), tzinfo=timezone.utc) - OVERLAP)


def sync(db: Session, *, full: bool = False, now: datetime | None = None) -> SyncResult:
    if not configured():
        raise BinanceApiError("chave da API da Binance não configurada no .env")
    now = now or datetime.now(timezone.utc)
    start = sync_start(db, full)
    data = FETCHER(start, now)

    parsed: list[ParseResult] = [parse_trades(symbol, trades) for symbol, trades in data["trades"].items()]
    parsed += [
        parse_converts(data["converts"]),
        parse_fiat_payments(data["fiat_payments"]),
        parse_withdrawals(data["withdrawals"]),
    ]
    transactions = [tx for result in parsed for tx in result.transactions]

    def ptax(day: date) -> Decimal:
        rate = get_usd_brl(db, day)
        if rate is None:
            raise BinanceApiError(f"PTAX indisponível para {day}; fills em USDT não convertidos")
        return rate.rate

    convert_usdt_to_brl(transactions, ptax)
    summary = import_transactions(db, transactions, source=Source.binance, market=Market.crypto, currency="BRL")
    record_import_run(
        db, Source.binance, covers_until=now.date(), imported=summary.imported, duplicates=summary.duplicates
    )
    skipped = [row for result in parsed for row in result.skipped]
    skipped += unsupported(data["deposits"], data["rewards"])
    return SyncResult(summary.imported, summary.duplicates, skipped, start)
