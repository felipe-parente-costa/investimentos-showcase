"""In-process APScheduler jobs.

- refresh_quotes: every 5 minutes (and once at startup). US (yfinance),
  crypto (Binance) and Tesouro Direto (market=br but asset_class=
  fixed_income, marked to market via Tesouro Transparente). Market.br
  stocks/FIIs are excluded — refresh_br_quotes_daily covers those. This is
  the only caller allowed to fetch quotes live (`get_quote(..., live=True)`);
  on-demand /portfolio requests read the cache only and never fetch.
- refresh_br_quotes_daily: once a day (06:00 BRT — see the Passo 0 timing
  investigation: COTAHIST publishes 20:17-23:59 BRT the session it covers,
  this leaves >6h of margin) AND once at startup, with a catch-up walk for
  official closes of sessions missed while the app was down/suspended
  (reconciler pattern — the cron instant alone is a lottery on a machine
  that sleeps). Batch-prices every open Market.br stock/FII from a single
  COTAHIST download instead of one brapi call per ticker per 5-minute tick
  (21 tickers x 288 ticks/day was ~12x brapi's 15k/month quota).
- refresh_br_stock_quotes_afternoon: once per weekday (15:00 BRT), one
  brapi call per open BR *stock* (FIIs stay on the daily close only) —
  brings an intraday price on top of the COTAHIST D-1 close for the rest
  of the afternoon. Budget: 13 tickers x ~22 trading days ~= 290/month,
  well under brapi's 1,000/month free quota even with fetch_ibov's
  ~150-310 on the same token. Additive by design: any failure (one ticker
  or the whole window) just leaves the COTAHIST close serving as before.
  Skipped on B3 holidays (services/b3_calendar.py), where brapi would only
  repeat the previous session's close.
- reconcile_monthly_snapshots: twice a day and at startup (replaces the old
  day-1 cron, which lost its only firing chance on 2026-07-01). Creates
  the previous month's snapshot when missing and regenerates any COMPLETED
  month whose stored numbers went stale (a close row dated inside its
  window, or a transaction dated up to its month end, landed after the
  snapshot was computed). The running month is not stored at all: the
  reports endpoint computes it on request. Every regeneration records
  last_recomputed_at + recompute_reason.
- refresh_announced_dividends: once a day (07:00 BRT) and at startup. Reads
  B3's public supplement for every issuer held now or until recently and
  stores the cash distributions it announced (services/b3_dividends.py) —
  what the "Proventos" screen shows as still to be received. Free, no
  token; skipped when the last read is under 20 hours old, so restarts do
  not repeat it.
- sync_binance: once a day (07:30 BRT) and at startup, when the read-only
  API key is configured. Imports new fills, Converts, "Comprar cripto" and
  withdrawals (services/binance_api.py); skipped when it ran less than 20
  hours ago, so restarts do not repeat it.
- evaluate_alerts: every 5 minutes, a minute after startup. Turns the book's
  state into observations (price rules, allocation drift, dividends,
  operational problems) and creates an alert for each that just started
  (services/alerts.py) — the pop-ups the screens show.
- prune_intraday_quotes: once a day (03:45 BRT) and at startup. Deletes the 5-minute
  spot snapshots except the newest per ticker — the one the price on
  screen reads; every dated number reads the official closes, which stay.
- daily_backup: once a day, copies the SQLite database into backups/ and
  rotates to the most recent backups.
- startup_backup: once at startup, the same backup only if today's file is
  missing. It never overwrites: a deploy restarts the process
  several times a day, and each restart would replace the day's snapshot.
"""

import logging
import time
from datetime import datetime, timedelta, timezone

from apscheduler.events import EVENT_JOB_ERROR, EVENT_JOB_EXECUTED, EVENT_JOB_SUBMITTED
from apscheduler.schedulers.background import BackgroundScheduler
from sqlalchemy import func, select

from app.core.config import settings
from app.core.db import SessionLocal
from app.models.enums import AssetClass, Market, Source
from app.models.quote import Quote
from app.models.transaction import Transaction
from app.services.b3_calendar import is_session
from app.services.b3_dividends import refresh_dividend_events
from app.services.backup import BackupError, backup_exists_for, create_backup
from app.services.cotahist import (
    CotahistError,
    br_tickers_from_open_positions,
    expected_previous_session,
    fetch_cotahist,
    missing_sessions,
    session_already_stored,
    store_cotahist_closes,
    store_cotahist_quotes,
)
from app.services.fx import get_usd_brl
from app.services.history import store_treasury_closes
from app.services.portfolio import compute_positions
from app.services.quotes import (
    SAO_PAULO,
    QuoteFetchError,
    fetch_brapi,
    get_crypto_usd_quote,
    get_quote,
    prune_intraday_snapshots,
)
from app.models.monthly_snapshot import MonthlySnapshot
from app.services.reports import (
    generate_monthly_snapshot,
    ledger_fingerprint,
    month_bounds,
    previous_month,
)

logger = logging.getLogger(__name__)

REFRESH_MINUTES = 5
BR_QUOTES_HOUR_UTC = 9  # 06:00 BRT
BR_QUOTES_MINUTE_UTC = 0
# 15:00 BRT. Brazil abolished DST in 2019, so BRT is a fixed UTC-3 offset —
# a fixed UTC cron hour is safe (same convention as BR_QUOTES_HOUR_UTC).
BR_AFTERNOON_HOUR_UTC = 18
BR_AFTERNOON_MINUTE_UTC = 0
# Budget guard: the ticker list is derived live from open positions, so it
# grows silently with every new BR stock bought — exactly the unwatched
# growth that caused the original quota blowout (21 tickers in the 5-minute
# loop ~= 181k calls/month). 20 tickers x ~22 sessions ~= 440 calls/month,
# which still fits the 1,000/month hard limit next to fetch_ibov's estimated
# ~150-310; past that the margin is no longer a given. The job keeps pricing
# every ticker (never aborts, never truncates silently) but logs a loud
# warning so the growth is a conscious decision, not a surprise on the bill.
BR_AFTERNOON_TICKER_BUDGET = 20


def refresh_quotes() -> None:
    with SessionLocal() as db:
        transactions = db.execute(select(Transaction)).scalars().all()
        computed = compute_positions(transactions)
        fresh = 0
        served_stale = 0
        failed: list[str] = []
        needs_fx = False
        crypto_usd_warmed: set[str] = set()
        for position in computed.positions.values():
            if not position.is_open:
                continue
            if position.market is Market.br and position.asset_class is not AssetClass.fixed_income:
                continue  # covered once/day by refresh_br_quotes_daily (COTAHIST)
            if position.currency != "BRL":
                needs_fx = True
            # One ticker's failure (a write that lost the race for the
            # database, a source answering nonsense) must not cost the other
            # twenty their price for the next five minutes.
            try:
                quote = get_quote(
                    db, position.ticker, position.market, position.asset_class, live=True
                )
                if (
                    quote is not None
                    and not quote.stale
                    and position.asset_class is AssetClass.fixed_income
                ):
                    # The PU just read is that date's official close: land it
                    # (and any day missed before it) where the engine reads.
                    store_treasury_closes(db, position.ticker, quote.quote_date)
                if quote is not None:
                    if quote.stale:
                        served_stale += 1
                    else:
                        fresh += 1
                    if quote.currency != "BRL":
                        needs_fx = True
                # The USD view of the Cripto section reads the {ticker}USDT cache
                # with live=False; this job is what keeps it warm. Positions are
                # keyed (ticker, custody) — hot/cold BTC share one USDT quote.
                if position.market is Market.crypto and position.ticker not in crypto_usd_warmed:
                    crypto_usd_warmed.add(position.ticker)
                    get_crypto_usd_quote(db, position.ticker, live=True)
            except Exception:
                db.rollback()
                failed.append(position.ticker)
                logger.exception("%s: quote refresh failed; the others go on", position.ticker)
        if needs_fx:
            get_usd_brl(db, datetime.now(timezone.utc).date())
        # "fresh" = current price, whether from a live fetch that just ran or
        # a cache hit inside its freshness window (get_quote does not report
        # which); the earlier label "fetched live" overcounted network
        # activity. "stale" = the fetch failed and an old cache row served.
        logger.info(
            "Quote refresh done: %d tickers fresh (fetched or cache hit), "
            "%d served from stale cache after fetch failure%s",
            fresh,
            served_stale,
            f", {len(failed)} failed: {', '.join(failed)}" if failed else "",
        )


def refresh_br_quotes_daily() -> None:
    # The pregão calendar is São Paulo time; the UTC date is already
    # tomorrow between 21:00 BRT and midnight, which would request a
    # not-yet-existent file and skew the expected-session warning.
    today_sp = datetime.now(timezone.utc).astimezone(SAO_PAULO).date()
    expected = expected_previous_session(today_sp)
    with SessionLocal() as db:
        tickers = br_tickers_from_open_positions(db)
        if not tickers:
            logger.info("COTAHIST refresh skipped: no open Market.br positions")
            return
        # Gaps BEFORE the main store: the catch-up below must see the session
        # the main fetch is about to close as missing too, so it is skipped
        # by `stored_session` instead of probed twice.
        missing = missing_sessions(db, expected)
        result = None
        if session_already_stored(db, tickers, expected):
            # Weekend/holiday: the cron fires daily, but the expected session
            # is already in the table — skip instead of re-inserting it.
            logger.info(
                "COTAHIST refresh skipped: session %s already stored for all "
                "%d tickers", expected.isoformat(), len(tickers),
            )
        else:
            try:
                result = fetch_cotahist(tickers, on=today_sp)
            except CotahistError as exc:
                logger.error("COTAHIST refresh failed: %s", exc)
            else:
                written = store_cotahist_quotes(db, result)
                if result.missing:
                    logger.warning(
                        "COTAHIST session %s: %d ticker(s) not priced by the "
                        "pregão and left out: %s",
                        result.session_date.isoformat(),
                        len(result.missing),
                        ", ".join(result.missing),
                    )

        # Catch-up: the walk-back above only ever lands the NEWEST published
        # file, so a day with the app down/suspended would leave that
        # session's official close missing forever — and the yfinance
        # backfill is blocked from writing BR closes past the cutoff. Probe
        # each missing session exactly (no fallback; holidays are not
        # candidates); a failed download is a not-yet-published file or a
        # holiday the calendar does not know, logged and retried on every
        # run — the warning is the prompt to fix b3_calendar.
        stored_session = result.session_date if result is not None else None
        for session in missing:
            if session == stored_session:
                continue
            try:
                catchup = fetch_cotahist(tickers, on=session, max_fallback_days=0)
            except CotahistError as exc:
                logger.warning(
                    "COTAHIST catch-up %s: no usable file (%s) — not yet "
                    "published, a holiday missing from b3_calendar, or parse "
                    "failure; will retry next run",
                    session.isoformat(), exc,
                )
                continue
            closes = store_cotahist_closes(db, catchup)
            logger.info(
                "COTAHIST catch-up: session %s recovered, %d official close "
                "row(s) written", catchup.session_date.isoformat(), closes,
            )

    if result is None:
        return

    if result.session_date < expected:
        logger.warning(
            "COTAHIST session %s is %d day(s) older than expected (%s) — source "
            "may be delayed beyond a normal weekend/holiday gap",
            result.session_date.isoformat(),
            (expected - result.session_date).days,
            expected.isoformat(),
        )
    logger.info(
        "COTAHIST refresh done: %d tickers priced (session %s, %d fallback day(s))",
        written,
        result.session_date.isoformat(),
        result.fallback_days,
    )


def refresh_br_stock_quotes_afternoon() -> None:
    """One brapi quote per open BR stock (never FIIs), once per weekday at
    15:00 BRT. Writes source='brapi' rows that _latest_cached picks over the
    morning's COTAHIST close until the next 06:00 job supersedes them.
    Strictly additive: a failed ticker is logged and skipped, a fully failed
    window writes nothing — either way the COTAHIST close keeps serving."""
    today_sp = datetime.now(timezone.utc).astimezone(SAO_PAULO).date()
    if not is_session(today_sp):
        # The cron is mon-fri; on a holiday brapi would only repeat the
        # previous close and spend quota on it.
        logger.info("brapi afternoon refresh skipped: %s is a B3 holiday", today_sp)
        return
    with SessionLocal() as db:
        transactions = db.execute(select(Transaction)).scalars().all()
        computed = compute_positions(transactions)
        tickers = sorted(
            position.ticker
            for position in computed.positions.values()
            if position.is_open
            and position.market is Market.br
            and position.asset_class is AssetClass.stock
        )
        if not tickers:
            logger.info("brapi afternoon refresh skipped: no open BR stock positions")
            return
        if len(tickers) > BR_AFTERNOON_TICKER_BUDGET:
            logger.warning(
                "brapi afternoon window: %d open BR stocks exceed the budgeted "
                "%d (~%d calls/month at ~22 sessions, against the 1,000/month "
                "hard limit shared with fetch_ibov) — still pricing all of "
                "them; review the brapi budget",
                len(tickers), BR_AFTERNOON_TICKER_BUDGET, len(tickers) * 22,
            )
        priced = 0
        failed: list[str] = []
        for ticker in tickers:
            try:
                fetched = fetch_brapi(ticker)
            except QuoteFetchError as exc:
                failed.append(ticker)
                logger.warning(
                    "%s: brapi afternoon fetch failed (%s); COTAHIST close keeps serving",
                    ticker, exc,
                )
                continue
            db.add(
                Quote(
                    ticker=ticker,
                    date=fetched.quote_date,
                    close_price=fetched.price,
                    currency=fetched.currency,
                    source=fetched.source,
                    kind="intraday",
                    fetched_at=datetime.now(timezone.utc),
                )
            )
            priced += 1
        db.commit()
    logger.info(
        "brapi afternoon refresh done: %d/%d BR stock tickers priced%s",
        priced,
        len(tickers),
        f" (failed: {', '.join(failed)})" if failed else "",
    )


def reconcile_monthly_snapshots() -> None:
    """Reconciler for the frozen monthly snapshots (Desenho A', 2026-07-14).

    Replaces the old day-1 cron whose single monthly firing was an uptime
    lottery (it provably missed its only chance, 2026-07-01). Two duties:

    1. Create the previous month's snapshot when missing, as_of its last
       day — on the first run of the new month that finds the app alive.
    2. Regenerate any COMPLETED month whose stored numbers are stale:
       a kind='close' row with date <= as_of, or a transaction dated up to
       the month end, landed AFTER the snapshot was computed — or the
       month's ledger fingerprint no longer matches (a manual row was
       edited, re-dated or deleted, which leaves no newer row behind) —
       or the photo was taken before the month ended (a button that no
       longer exists, pressed on the 19th: that day's value stood as "end
       of month", about 5% away from the last day). A completed month is
       always regenerated AS OF ITS LAST DAY. This covers
       late imports (observed: +6d and +13d after June closed), manual
       corrections via the transactions API (the M2 case), price
       corrections in quotes, and the month-end close that lands the
       morning after — without write-hooks in the import/quotes paths
       (rejected: 4 extra touchpoints; recursion risk in the quotes
       writer, which runs inside snapshot generation itself).

    The current month is excluded DYNAMICALLY (compared against today's
    São Paulo date, never a constant): the reports endpoint computes it on
    request (api/reports.py), so nothing of it needs to be stored.
    Every regeneration records last_recomputed_at + recompute_reason."""
    today_sp = datetime.now(timezone.utc).astimezone(SAO_PAULO).date()
    current_ym = f"{today_sp.year:04d}-{today_sp.month:02d}"
    prev_ym, prev_last_day = previous_month(today_sp)
    with SessionLocal() as db:
        missing = db.execute(
            select(MonthlySnapshot).where(MonthlySnapshot.year_month == prev_ym)
        ).scalar_one_or_none() is None
        if missing:
            snapshot = generate_monthly_snapshot(db, prev_last_day)
            if snapshot is None:
                logger.info("Monthly snapshot %s skipped: no transactions", prev_ym)
            else:
                logger.info(
                    "Monthly snapshot %s created (total R$ %s)",
                    prev_ym, snapshot.total_brl,
                )

        rows = db.execute(
            select(MonthlySnapshot)
            .where(MonthlySnapshot.year_month != current_ym)
            .order_by(MonthlySnapshot.year_month)
        ).scalars().all()
        transactions = db.execute(select(Transaction)).scalars().all()
        for row in rows:
            month_end = month_bounds(row.as_of_date)[1]
            close_stale = db.execute(
                select(Quote.id).where(
                    Quote.kind == "close",
                    Quote.date <= row.as_of_date,
                    Quote.fetched_at > row.created_at,
                ).limit(1)
            ).first() is not None
            tx_stale = db.execute(
                select(Transaction.id).where(
                    Transaction.date <= month_end,
                    Transaction.created_at > row.created_at,
                ).limit(1)
            ).first() is not None
            early = row.as_of_date < month_end
            # Edited, re-dated or deleted: nothing newer than the photo is
            # left behind for the two checks above to see.
            tx_changed = (
                not tx_stale
                and row.ledger_hash != ledger_fingerprint(transactions, month_end)
            )
            if not (close_stale or tx_stale or tx_changed or early):
                continue
            # Specific reason, not a generic "reconciler ran": exemplar +
            # count per condition, enough to understand months later why the
            # number moved without re-running the investigation.
            reasons = []
            if early:
                reasons.append(
                    f"foto de {row.as_of_date.isoformat()} levada ao fim do mês"
                )
            if close_stale:
                n = db.execute(
                    select(func.count()).select_from(Quote).where(
                        Quote.kind == "close",
                        Quote.date <= row.as_of_date,
                        Quote.fetched_at > row.created_at,
                    )
                ).scalar()
                ex = db.execute(
                    select(Quote.ticker, Quote.date).where(
                        Quote.kind == "close",
                        Quote.date <= row.as_of_date,
                        Quote.fetched_at > row.created_at,
                    ).order_by(Quote.fetched_at.desc()).limit(1)
                ).first()
                reasons.append(
                    f"{n} close(s) novo(s) p/ datas <= as_of "
                    f"(ex.: {ex.ticker} {ex.date.isoformat()})"
                )
            if tx_stale:
                n = db.execute(
                    select(func.count()).select_from(Transaction).where(
                        Transaction.date <= month_end,
                        Transaction.created_at > row.created_at,
                    )
                ).scalar()
                ex = db.execute(
                    select(Transaction.ticker, Transaction.date).where(
                        Transaction.date <= month_end,
                        Transaction.created_at > row.created_at,
                    ).order_by(Transaction.created_at.desc()).limit(1)
                ).first()
                reasons.append(
                    f"{n} transação(ões) nova(s) até o fim do mês "
                    f"(ex.: {ex.ticker} {ex.date.isoformat()})"
                )
            if tx_changed:
                reasons.append(
                    "lançamento editado ou excluído até o fim do mês"
                    if row.ledger_hash
                    else "primeira conferência dos lançamentos do mês"
                )
            before_total = row.total_brl
            snapshot = generate_monthly_snapshot(
                db, month_end,
                recompute_reason=("reconciler: " + "; ".join(reasons))[:200],
            )
            logger.info(
                "Monthly snapshot %s regenerated (%s): total %s -> %s",
                row.year_month, snapshot.recompute_reason,
                before_total, snapshot.total_brl,
            )


def refresh_announced_dividends() -> None:
    with SessionLocal() as db:
        totals = refresh_dividend_events(db)
    if totals is None:
        logger.info("Announced dividends refresh skipped: read less than 20h ago")
        return
    logger.info(
        "Announced dividends refresh done: %d issuers read (%d failed), "
        "%d new event(s), %d updated, %d withdrawn by B3",
        totals["issuers"], totals["failed"], totals["new"], totals["updated"],
        totals["removed"],
    )


def sync_binance() -> None:
    from app.models.import_run import ImportRun
    from app.services import binance_api

    if not binance_api.configured():
        logger.info("Binance sync skipped: no API key in backend/.env")
        return
    with SessionLocal() as db:
        last = db.execute(
            select(func.max(ImportRun.imported_at)).where(ImportRun.source == Source.binance)
        ).scalar()
        if last is not None:
            last = last if last.tzinfo else last.replace(tzinfo=timezone.utc)
            if datetime.now(timezone.utc) - last < timedelta(hours=20):
                logger.info("Binance sync skipped: ran less than 20h ago")
                return
        try:
            result = binance_api.sync(db)
        except binance_api.BinanceApiError as exc:
            logger.warning("Binance sync failed: %s", exc)
            return
    logger.info(
        "Binance sync done: %d new, %d already known, %d reported",
        result.imported, result.duplicates, len(result.skipped),
    )


def evaluate_alerts() -> None:
    from app.api.alerts import run_evaluation

    with SessionLocal() as db:
        created = run_evaluation(db)
    if created:
        logger.info("Alerts: %d new", created)


def daily_backup() -> None:
    try:
        result = create_backup()
    except BackupError as exc:
        logger.warning("Daily backup skipped: %s", exc)
        return
    logger.info(
        "Daily backup saved: %s (%d kept, %d rotated out)",
        result.path.name,
        result.total_backups,
        len(result.deleted),
    )
    if result.manual_deleted:
        logger.info(
            "Manual backups older than %d days deleted: %d (%s)",
            settings.backup_manual_keep_days,
            len(result.manual_deleted),
            ", ".join(result.manual_deleted),
        )
    if result.mirror_error:
        logger.warning("Backup mirror copy failed: %s", result.mirror_error)
    elif result.mirror_path:
        logger.info("Backup mirrored to %s", result.mirror_path)


def prune_intraday_quotes() -> None:
    with SessionLocal() as db:
        deleted, kept = prune_intraday_snapshots(db)
    logger.info(
        "Intraday prune: %d snapshot row(s) deleted, %d kept (the newest per ticker)",
        deleted,
        kept,
    )


def startup_backup() -> None:
    if backup_exists_for():
        logger.info("Startup backup skipped: today's backup already exists")
        return
    daily_backup()


# Every 5 minutes: a run line each would bury the daily jobs in ~576 lines a
# day, and refresh_quotes already logs its own outcome every run. Failures
# are still logged for these — APScheduler writes the traceback itself.
QUIET_JOBS = frozenset({"refresh_quotes", "evaluate_alerts"})


def _log_job_runs(scheduler: BackgroundScheduler) -> None:
    """One line per finished run of every daily/startup job, so the journal
    answers "did the 07:30 Binance read happen?" without opening the database.
    A job that raises is logged by APScheduler (with traceback) at ERROR."""
    started: dict[str, float] = {}

    def on_submitted(event) -> None:
        started[event.job_id] = time.monotonic()

    def on_done(event) -> None:
        t0 = started.pop(event.job_id, None)
        if event.exception is not None or event.job_id in QUIET_JOBS:
            return
        elapsed = time.monotonic() - t0 if t0 is not None else 0.0
        logger.info("Job %s finished in %.1fs", event.job_id, elapsed)

    scheduler.add_listener(on_submitted, EVENT_JOB_SUBMITTED)
    scheduler.add_listener(on_done, EVENT_JOB_EXECUTED | EVENT_JOB_ERROR)


def create_scheduler() -> BackgroundScheduler:
    scheduler = BackgroundScheduler(
        timezone="UTC",
        # A laptop suspend freezes the WSL VM and every timer fires late on
        # resume; APScheduler's default misfire_grace_time=1s then silently
        # DROPS the run (observed 2026-07-14: process up for 24h straight
        # and the 09:00 UTC cron never executed). Every job here is
        # idempotent, so a late run always beats a dropped one; coalesce
        # folds a multi-firing backlog into a single run.
        job_defaults={"misfire_grace_time": None, "coalesce": True},
    )
    scheduler.add_job(
        refresh_quotes,
        "interval",
        id="refresh_quotes",
        minutes=REFRESH_MINUTES,
        # misfire_grace_time=None is a documented no-op for this job: the
        # next 5-minute tick is minutes away anyway; after a suspend the
        # resumed firing just arrives up to ~5 min earlier (verdict of the
        # 2026-07-14 job-by-job review).
        next_run_time=datetime.now(timezone.utc),
    )
    scheduler.add_job(
        refresh_br_quotes_daily,
        "cron",
        id="refresh_br_quotes_daily",
        hour=BR_QUOTES_HOUR_UTC,
        minute=BR_QUOTES_MINUTE_UTC,
        # Also once at startup: the cron instant is a lottery on a machine
        # that sleeps (down = the firing never existed, memory jobstore has
        # no catch-up). The job is a cheap no-op when nothing is missing;
        # combined with its own catch-up walk it reconciles missed sessions
        # on the first opportunity instead of a fixed hour.
        next_run_time=datetime.now(timezone.utc),
    )
    scheduler.add_job(
        refresh_br_stock_quotes_afternoon,
        "cron",
        id="refresh_br_stock_quotes_afternoon",
        day_of_week="mon-fri",
        hour=BR_AFTERNOON_HOUR_UTC,
        minute=BR_AFTERNOON_MINUTE_UTC,
        # No out-of-hours guard on purpose (2026-07-14 review): a late
        # firing during the pregão is a live price (the job's purpose);
        # after the close it captures the day's close hours before the
        # 06:00 COTAHIST job; pre-open it echoes the previous close as a
        # harmless session-dated duplicate (680c0fb semantics).
    )
    scheduler.add_job(
        reconcile_monthly_snapshots,
        "cron",
        id="reconcile_monthly_snapshots",
        # 00:30 and 06:30 BRT. The first closes the month that just ended,
        # which the screen stops computing on request at midnight; the
        # second takes in the last session's official closes, read at 06:00.
        hour="3,9",
        minute=30,
        # Same literal config that fixed the COTAHIST job: daily + at
        # startup (next_run_time=now), with the scheduler-wide
        # misfire_grace_time=None + coalesce=True — never a single
        # unattended monthly firing again.
        next_run_time=datetime.now(timezone.utc),
    )
    scheduler.add_job(
        refresh_announced_dividends,
        "cron",
        id="refresh_announced_dividends",
        hour=10,  # 07:00 BRT, after the 06:00 COTAHIST job
        minute=0,
        # At startup too, like every job whose cron instant a sleeping
        # machine can miss; the job itself skips when read recently.
        next_run_time=datetime.now(timezone.utc),
    )
    scheduler.add_job(
        sync_binance,
        "cron",
        id="sync_binance",
        hour=10,
        minute=30,  # 07:30 BRT
        next_run_time=datetime.now(timezone.utc) + timedelta(minutes=2),
    )
    scheduler.add_job(
        evaluate_alerts,
        "interval",
        id="evaluate_alerts",
        minutes=REFRESH_MINUTES,
        # A minute after startup, so the startup quote and COTAHIST runs
        # land first and the first evaluation sees today's prices.
        next_run_time=datetime.now(timezone.utc) + timedelta(minutes=1),
    )
    scheduler.add_job(
        daily_backup,
        "cron",
        id="daily_backup",
        hour=0,
        minute=20,
    )
    scheduler.add_job(
        prune_intraday_quotes,
        "cron",
        id="prune_intraday_quotes",
        hour=6,
        minute=45,  # 03:45 BRT: after the backup, before the 06:00 COTAHIST job
        # A suspended night runs on wake (misfire_grace_time=None), but a
        # machine that was OFF at 03:45 comes back with no memory of the
        # missed run. So it also runs at startup: pruning is safe at any
        # hour (only rows nothing reads go), and a laptop shut down every
        # night still gets it once a day.
        next_run_time=datetime.now(timezone.utc) + timedelta(minutes=3),
    )
    # The 00:20 cron alone never fired from 2026-08-18 to 2026-10-18: the
    # WSL distro was rebooting every 5 minutes and no process lived through
    # that instant. A one-shot run at startup closes the gap on the first
    # opportunity (no trigger = run once, now).
    scheduler.add_job(startup_backup, id="startup_backup")
    _log_job_runs(scheduler)
    return scheduler
