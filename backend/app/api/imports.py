from datetime import date
from decimal import Decimal

from fastapi import APIRouter, Depends, HTTPException, UploadFile
from sqlalchemy import select
from sqlalchemy.orm import Session

from app.core.db import get_db, preview_session
from app.models.enums import Market, Source
from app.models.transaction import Transaction
from app.parsers.avenue import parse_avenue_cash, parse_avenue_csv
from app.parsers.base import (
    ParseError,
    ParseResult,
    ParserWarning,
    PositionAssertion,
)
from app.parsers.binance import convert_usdt_to_brl, parse_binance_xlsx
from app.parsers.cei import parse_cei_xlsx
from app.parsers.xp import parse_xp_balance
from app.schemas.imports import (
    CashBalanceOut,
    CashIn,
    ImportResultOut,
    ImportWarningOut,
    LedgerFreshnessOut,
    SkippedRowOut,
    SourceFreshnessOut,
)
from app.services import binance_api
from app.services.avenue_precision import sync_exact_quantities
from app.services.cash import current_cash, store_avenue_cash, store_brl_balance
from app.services.freshness import ledger_freshness, record_import_run
from app.services.fx import get_usd_brl
from app.services.history import today_sp
from app.services.importer import import_transactions
from app.services.portfolio import ZERO, compute_positions
from app.services.lending import (
    CONFIRMED_TRADES,
    load_contracts,
    parse_lending_export_xlsx,
    reconcile,
    store_reference_events,
)

router = APIRouter(prefix="/imports")


def _run_import(
    content: bytes, parser, db: Session, source: Source, market: Market, currency: str
) -> ImportResultOut:
    try:
        result: ParseResult = parser(content)
    except ParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    summary = import_transactions(
        db, result.transactions, source=source, market=market, currency=currency
    )
    record_import_run(
        db,
        source,
        covers_until=_latest_date(result.transactions),
        imported=summary.imported,
        duplicates=summary.duplicates,
    )
    return ImportResultOut(
        imported=summary.imported,
        duplicates=summary.duplicates,
        skipped=[
            SkippedRowOut(row=s.row, movement_type=s.movement_type, reason=s.reason)
            for s in result.skipped
        ],
        warnings=_warnings_out(result),
    )


def _latest_date(*groups) -> date | None:
    """The latest date the uploaded file contains — how far it covers."""
    dates = [item.date for group in groups for item in group]
    return max(dates) if dates else None


def _warnings_out(result: ParseResult) -> list[ImportWarningOut]:
    return [
        ImportWarningOut(
            row=w.row,
            ticker=w.ticker,
            date=w.date,
            quantity=w.quantity,
            message=w.message,
        )
        for w in result.warnings
    ]


def _require_extension(file: UploadFile, extension: str, expected: str) -> None:
    if file.filename and not file.filename.lower().endswith(extension):
        raise HTTPException(
            status_code=422, detail=f"Envie o arquivo {extension} de {expected}."
        )


def _quantity(value: Decimal) -> str:
    return f"{value.normalize():f}".replace(".", ",")


def _assertion_warnings(
    db: Session, assertions: list[PositionAssertion]
) -> list[ParserWarning]:
    """Compare what B3 says a position was with what the book computes then.

    `Atualização` rows restate holdings instead of moving them, so they are
    never imported. Comparing them is free drift detection. Each ticker's
    latest statement is checked against the book AS OF the statement's date
    (transactions up to and including it), never against today's book: a
    trade after the statement would otherwise read as drift, and a real
    divergence could hide behind one. On a real export this flags exactly
    the tickers whose statement disagrees with the ledger, and stays quiet on
    every ticker whose statement agrees with the book of its day, however
    old.

    One exclusion, measured: a ticker with `Empréstimo` rows in the file can
    be stated as the lot on loan, not the whole position (a few shares
    stated while many times that were held).
    """
    latest: dict[str, PositionAssertion] = {}
    for a in assertions:
        if a.lending_ticker:
            continue
        known = latest.get(a.ticker)
        if known is None or a.date > known.date:
            latest[a.ticker] = a
    if not latest:
        return []

    transactions = db.execute(select(Transaction)).scalars().all()
    held_on: dict[date, dict[str, Decimal]] = {}
    for on in {a.date for a in latest.values()}:
        positions = compute_positions(t for t in transactions if t.date <= on)
        held: dict[str, Decimal] = {}
        for (ticker, _custody), position in positions.positions.items():
            held[ticker] = held.get(ticker, ZERO) + position.quantity
        held_on[on] = held

    warnings: list[ParserWarning] = []
    for ticker, a in sorted(latest.items()):
        book = held_on[a.date].get(ticker, ZERO)
        if book == a.quantity:
            continue
        warnings.append(
            ParserWarning(
                row=a.row,
                ticker=ticker,
                date=a.date,
                quantity=a.quantity,
                message=(
                    f"A B3 informa {_quantity(a.quantity)} {ticker} em "
                    f"{a.date:%d/%m/%Y}; o Lastro calcula {_quantity(book)} nessa "
                    f"data. É uma posição informada, não uma movimentação: nada foi "
                    f"importado desta linha. Se a corretora concordar com a B3, "
                    f"corrija com um lançamento manual."
                ),
            )
        )
    return warnings


def _maybe_preview(db: Session, preview: bool, run) -> ImportResultOut:
    """`run(db)` for real, or inside a session whose every write is thrown
    away. A preview runs the very same code — that is the point of it."""
    if not preview:
        return run(db)
    with preview_session(db) as scratch:
        result = run(scratch)
    result.preview = True
    return result


@router.post("/cei", response_model=ImportResultOut, response_model_exclude_none=True)
async def import_cei(
    file: UploadFile, preview: bool = False, db: Session = Depends(get_db)
) -> ImportResultOut:
    _require_extension(file, ".xlsx", "Movimentação da B3")
    content = await file.read()
    return _maybe_preview(db, preview, lambda session: _import_cei(session, content))


def _import_cei(db: Session, content: bytes) -> ImportResultOut:
    try:
        result = parse_cei_xlsx(content)
    except ParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    # One upload, both jobs. The unfiltered Movimentação export carries the
    # lending rows too (`Empréstimo` and `Atualização` arrive mixed in with
    # the trades), so the same file
    # feeds the reconciler's reference events and the ledger. Doing it here,
    # in this order, is what used to depend on the user importing two files
    # in the right sequence:
    #
    #   1. store the lending events, so the contracts exist;
    #   2. import `Reembolso` rows as income — real money the main parser
    #      skips, and the reason the second card existed at all;
    #   3. only then reconcile and import the transactions.
    #
    # A filtered export still works: each parser simply finds fewer of its
    # own rows, so there is no wrong file to upload.
    lending = parse_lending_export_xlsx(content)
    # Taken before reconciliation drops custody legs: the file covers them too.
    covers_until = _latest_date(
        result.transactions, result.assertions, lending.events, lending.reembolsos
    )
    events_added = store_reference_events(db, lending.events)
    income = import_transactions(
        db, lending.reembolsos, source=Source.cei, market=Market.br, currency="BRL"
    )

    # Lending reconciliation (design doc §3.2/§3.8): custody legs are
    # classified and dropped BEFORE import, so lending churn never enters as
    # trades and the blanket warnings collapse to the genuinely undecidable
    # cases. With no events anywhere this is a no-op and the parser's
    # fail-loud warnings pass through unchanged.
    contracts = load_contracts(db)
    if contracts:
        result, _stats = reconcile(result, contracts, CONFIRMED_TRADES)

    summary = import_transactions(
        db, result.transactions, source=Source.cei, market=Market.br, currency="BRL"
    )

    result.warnings.extend(_assertion_warnings(db, result.assertions))
    record_import_run(
        db,
        Source.cei,
        covers_until=covers_until,
        imported=summary.imported + income.imported,
        duplicates=summary.duplicates + income.duplicates,
    )

    # The main parser reports the lending rows as skipped, which was true
    # when they had nowhere to go. They have a home now, so the honest
    # report is the lending parser's own account of them (its skips are the
    # zero-quantity fee lines, redundant by design).
    # `Atualização` is deliberately absent: the lending parser consumes those
    # rows as reference events, so only the main parser explains to the user
    # why they were not imported. Filtering them here would leave a row that
    # is neither imported nor reported.
    handled = {"empréstimo", "reembolso"}
    skipped = [s for s in result.skipped if s.movement_type.strip().lower() not in handled]
    skipped += [s for s in lending.skipped if s.movement_type.strip().lower() in handled]

    return ImportResultOut(
        imported=summary.imported + income.imported,
        duplicates=summary.duplicates + income.duplicates,
        skipped=[
            SkippedRowOut(row=s.row, movement_type=s.movement_type, reason=s.reason)
            for s in sorted(skipped, key=lambda s: s.row)
        ],
        warnings=_warnings_out(result),
        events_added=events_added,
        events_known=len(lending.events) - events_added,
    )


@router.post("/binance", response_model=ImportResultOut, response_model_exclude_none=True)
async def import_binance(
    file: UploadFile, preview: bool = False, db: Session = Depends(get_db)
) -> ImportResultOut:
    _require_extension(file, ".xlsx", "Spot Trade/Order History da Binance")
    content = await file.read()
    return _maybe_preview(db, preview, lambda session: _import_binance(session, content))


def _import_binance(db: Session, content: bytes) -> ImportResultOut:
    try:
        result = parse_binance_xlsx(content)
    except ParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    # Order History rows priced in USDT need the day's USD/BRL (PTAX) to land
    # a BRL cost basis; raise rather than silently mispricing if FX is missing.
    if any(tx.currency == "USDT" for tx in result.transactions):
        convert_usdt_to_brl(result.transactions, _usd_brl_fetcher(db))

    summary = import_transactions(
        db, result.transactions, source=Source.binance, market=Market.crypto, currency="BRL"
    )
    record_import_run(
        db,
        Source.binance,
        covers_until=_latest_date(result.transactions),
        imported=summary.imported,
        duplicates=summary.duplicates,
    )
    return ImportResultOut(
        imported=summary.imported,
        duplicates=summary.duplicates,
        skipped=[
            SkippedRowOut(row=s.row, movement_type=s.movement_type, reason=s.reason)
            for s in result.skipped
        ],
        warnings=_warnings_out(result),
    )


def _usd_brl_fetcher(db: Session):
    def fetch(on):
        fx = get_usd_brl(db, on)
        if fx is None:
            raise HTTPException(
                status_code=502,
                detail=f"USD/BRL (PTAX) indisponível para {on}; não é possível "
                "converter ordens em USDT para BRL.",
            )
        return fx.rate

    return fetch


@router.post("/avenue", response_model=ImportResultOut, response_model_exclude_none=True)
async def import_avenue(
    file: UploadFile, preview: bool = False, db: Session = Depends(get_db)
) -> ImportResultOut:
    _require_extension(file, ".csv", "extrato da Avenue")
    content = await file.read()
    return _maybe_preview(
        db,
        preview,
        lambda session: _import_avenue(session, content),
    )


def _import_avenue(db: Session, content: bytes) -> ImportResultOut:
    result = _run_import(
        content, parse_avenue_csv, db, Source.avenue, Market.us, "USD"
    )
    sync_exact_quantities(db)
    store_avenue_cash(db, parse_avenue_cash(content))
    result.cash = _cash_out(db, "USD")
    return result


def _cash_out(db: Session, currency: str) -> CashBalanceOut:
    cash = current_cash(db)
    amount, as_of = (
        (cash.usd, cash.usd_as_of) if currency == "USD" else (cash.brl, cash.brl_as_of)
    )
    return CashBalanceOut(currency=currency, amount=amount, as_of=as_of)


@router.post("/xp", response_model=ImportResultOut, response_model_exclude_none=True)
async def import_xp(
    file: UploadFile, preview: bool = False, db: Session = Depends(get_db)
) -> ImportResultOut:
    """The XP account statement, read only for its balance."""
    _require_extension(file, ".xlsx", "extrato de conta da XP")
    content = await file.read()
    try:
        balance = parse_xp_balance(content)
    except ParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc
    return _maybe_preview(
        db, preview, lambda session: _store_balance(session, balance.as_of, balance.amount, False)
    )


@router.put("/cash", response_model=ImportResultOut, response_model_exclude_none=True)
def type_cash_balance(payload: CashIn, db: Session = Depends(get_db)) -> ImportResultOut:
    """The XP balance typed by the user, as of today."""
    return _store_balance(db, today_sp(), payload.amount, True)


def _store_balance(db: Session, as_of: date, amount: Decimal, typed: bool) -> ImportResultOut:
    store_brl_balance(db, as_of, amount, typed)
    return ImportResultOut(imported=0, duplicates=0, skipped=[], cash=_cash_out(db, "BRL"))


@router.post("/lending-events", response_model=ImportResultOut, response_model_exclude_none=True)
async def import_lending_events(
    file: UploadFile, db: Session = Depends(get_db)
) -> ImportResultOut:
    """Filtered B3 Movimentação exports for the lending reconciler.

    `Empréstimo`/`Atualização` rows become reference data in the
    lending_events table (no import_hash — they are classification context,
    not portfolio facts); `Reembolso` rows are real income and import as
    normal `yield_` transactions. Idempotency: reimporting adds nothing; a
    newer export only extends the timeline (design doc §3.8).
    """
    _require_extension(file, ".xlsx", 'Movimentação filtrada da B3 (filtro "Outros")')
    content = await file.read()
    try:
        parse = parse_lending_export_xlsx(content)
    except ParseError as exc:
        raise HTTPException(status_code=422, detail=str(exc)) from exc

    added = store_reference_events(db, parse.events)
    summary = import_transactions(
        db, parse.reembolsos, source=Source.cei, market=Market.br, currency="BRL"
    )
    return ImportResultOut(
        imported=summary.imported,
        duplicates=summary.duplicates,
        skipped=[
            SkippedRowOut(row=s.row, movement_type=s.movement_type, reason=s.reason)
            for s in parse.skipped
        ],
        warnings=[],
        events_added=added,
        events_known=len(parse.events) - added,
    )


@router.post("/binance-api", response_model=ImportResultOut, response_model_exclude_none=True)
def import_binance_api(
    preview: bool = False, full: bool = False, db: Session = Depends(get_db)
) -> ImportResultOut:
    """Read the Binance account through the read-only API key and import
    what is new (fills, Converts, "Comprar cripto", withdrawals). Same
    importer and hashes as the file import, so nothing comes in twice;
    ?preview=true runs it and keeps nothing."""
    if not binance_api.configured():
        raise HTTPException(status_code=422, detail="Chave da API da Binance não configurada.")

    def run(session: Session) -> ImportResultOut:
        try:
            result = binance_api.sync(session, full=full)
        except binance_api.BinanceApiError as exc:
            raise HTTPException(status_code=502, detail=str(exc)) from exc
        return ImportResultOut(
            imported=result.imported,
            duplicates=result.duplicates,
            skipped=[
                SkippedRowOut(row=s.row, movement_type=s.movement_type, reason=s.reason)
                for s in result.skipped
            ],
            warnings=[],
        )

    return _maybe_preview(db, preview, run)


@router.get("/freshness", response_model=LedgerFreshnessOut)
def get_ledger_freshness(db: Session = Depends(get_db)) -> LedgerFreshnessOut:
    freshness = ledger_freshness(db)
    return LedgerFreshnessOut(
        sources=[
            SourceFreshnessOut(
                source=f.source.value,
                label=f.label,
                last_import_at=f.last_import_at,
                last_import_inferred=f.last_import_inferred,
                covers_until=f.covers_until,
                last_transaction_date=f.last_transaction_date,
                transactions=f.transactions,
                stale=f.stale,
            )
            for f in freshness.sources
        ],
        warnings=freshness.warnings,
    )
