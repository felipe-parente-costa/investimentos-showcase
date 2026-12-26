import asyncio
from collections.abc import AsyncGenerator, Iterator
from contextlib import contextmanager

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings

# How long a writer waits for the other writer before giving up. The sqlite3
# default (5 s) is shorter than an import of the full B3 file.
SQLITE_BUSY_TIMEOUT_S = 30

SQLITE_CONNECT_ARGS = {
    "check_same_thread": False,
    "timeout": SQLITE_BUSY_TIMEOUT_S,
}


def use_wal(engine: Engine) -> None:
    """Readers and the writer stop blocking each other.

    In SQLite's default rollback journal, a commit has to wait until nobody
    is reading. The daily backup reads the whole file for 13-17 s when the
    machine wakes up, and every quote job whose commit landed there died
    with "database is locked" (several times a week). With
    a write-ahead log the reader keeps its own snapshot and the commit goes
    through.

    The mode is stored in the file, so this is a no-op after the first
    connection. Consequence: recent commits may live in `<db>-wal`, so the
    database must be copied with the backup API (services/backup.py or
    `sqlite3 .backup`), never with a plain `cp` while the app is running.
    """

    @event.listens_for(engine, "connect")
    def _enable_wal(dbapi_connection, _record):
        dbapi_connection.execute("PRAGMA journal_mode=WAL").close()


def make_engine(url: str) -> Engine:
    if not url.startswith("sqlite"):
        return create_engine(url)
    engine = create_engine(url, connect_args=dict(SQLITE_CONNECT_ARGS))
    use_wal(engine)
    return engine


engine = make_engine(settings.database_url)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


# One request reads the database at a time. The endpoints are synchronous
# and run on a thread pool, and a screen fires several at once; each starts
# by materialising every transaction row by row, and sqlite3 hands the
# GIL back on every row. Threads doing that together spend their time
# passing the GIL around instead of reading: measured on a book this size,
# the Dashboard's seven requests took 0.9 s one after the other and over
# 4 s fired together. With a single user there is no throughput to lose by
# queueing them. Scheduler jobs open their own sessions and are not queued.
#
# The queue is on the event loop, not on the thread pool: a thread waiting
# for a lock is a thread taken. With 40 requests waiting that way, the one
# holding the lock had no thread left to run its endpoint on, and the
# service froze until a restart.
_request_lock = asyncio.Lock()


async def get_db() -> AsyncGenerator[Session, None]:
    async with _request_lock:
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()


# --- Previews: run the real code against the live book, keep nothing -----
#
# An import preview must go through exactly the path a real import takes
# (store lending events, reconcile, insert, record the run) or it previews
# something else. Those services commit as they go, and some commit on the
# side (fx stores a PTAX it had to fetch). So the preview session sits in
# an outer transaction on its own connection and every commit inside it is
# only a SAVEPOINT; the outer transaction is always rolled back. pysqlite
# needs its implicit transaction handling switched off for SAVEPOINT to
# work, which is why previews get their own engine instead of touching the
# one every request uses.
_preview_engines: dict[str, Engine] = {}


def _preview_engine(like: Session) -> Engine:
    url = like.get_bind().engine.url
    key = url.render_as_string(hide_password=False)
    engine = _preview_engines.get(key)
    if engine is None:
        args = dict(SQLITE_CONNECT_ARGS) if url.get_backend_name() == "sqlite" else {}
        engine = create_engine(url, connect_args=args)
        if url.get_backend_name() == "sqlite":

            @event.listens_for(engine, "connect")
            def _no_implicit_transactions(dbapi_connection, _record):
                dbapi_connection.isolation_level = None

            @event.listens_for(engine, "begin")
            def _begin(connection):
                # IMMEDIATE because a preview always ends up writing: a
                # deferred transaction that read first cannot be upgraded
                # once any job has committed in between, whatever the
                # timeout (SQLITE_BUSY_SNAPSHOT).
                connection.exec_driver_sql("BEGIN IMMEDIATE")

        _preview_engines[key] = engine
    return engine


@contextmanager
def preview_session(like: Session) -> Iterator[Session]:
    """A session on the same database as `like` whose work is always
    thrown away, commits included."""
    with _preview_engine(like).connect() as connection:
        outer = connection.begin()
        session = Session(
            bind=connection,
            join_transaction_mode="create_savepoint",
            autoflush=False,
            expire_on_commit=False,
        )
        try:
            yield session
        finally:
            session.close()
            outer.rollback()
