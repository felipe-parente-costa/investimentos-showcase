import threading
from collections.abc import Generator, Iterator
from contextlib import contextmanager

from sqlalchemy import Engine, create_engine, event
from sqlalchemy.orm import Session, sessionmaker

from app.core.config import settings

connect_args = {}
if settings.database_url.startswith("sqlite"):
    connect_args["check_same_thread"] = False

engine = create_engine(settings.database_url, connect_args=connect_args)
SessionLocal = sessionmaker(bind=engine, autoflush=False, expire_on_commit=False)


# One request reads the database at a time. The endpoints are synchronous
# and run on a thread pool, and a screen fires several at once; each starts
# by materialising ~1,900 transactions row by row, and sqlite3 hands the
# GIL back on every row. Threads doing that together spend their time
# passing the GIL around instead of reading: measured on a book this size,
# the Dashboard's seven requests took 0.9 s one after the other and over
# 4 s fired together. With a single user there is no throughput to lose by
# queueing them. Scheduler jobs open their own sessions and are not queued.
_request_lock = threading.Lock()


def get_db() -> Generator[Session, None, None]:
    with _request_lock:
        db = SessionLocal()
        try:
            yield db
        finally:
            db.close()


# --- Previews: run real code against the real book, keep nothing ----------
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
        args = {"check_same_thread": False} if url.get_backend_name() == "sqlite" else {}
        engine = create_engine(url, connect_args=args)
        if url.get_backend_name() == "sqlite":

            @event.listens_for(engine, "connect")
            def _no_implicit_transactions(dbapi_connection, _record):
                dbapi_connection.isolation_level = None

            @event.listens_for(engine, "begin")
            def _begin(connection):
                connection.exec_driver_sql("BEGIN")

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
