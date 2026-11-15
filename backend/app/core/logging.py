"""Where the platform's own log lines go.

uvicorn configures only its own loggers, so every `logging.getLogger(__name__)`
under `app.` used to fall through to Python's last-resort handler, which drops
anything below WARNING: the scheduled jobs ran with no trace in the journal
when they succeeded. `configure_logging` gives `app.*` a stderr handler at INFO
(systemd puts stderr in the journal and stamps the time itself) and APScheduler
one at WARNING, so its "raised an exception" traceback and "maximum number of
running instances reached" lines show up while its per-run chatter stays out.
"""

import logging
import sys

FORMAT = "%(levelname)s %(name)s: %(message)s"
LEVELS = {"app": logging.INFO, "apscheduler": logging.WARNING}


class _StderrHandler(logging.StreamHandler):
    """Looks sys.stderr up on every write instead of holding the stream it saw
    at creation, so a replaced stderr (pytest's capture) is never written to
    after it closed."""

    @property
    def stream(self):
        return sys.stderr

    @stream.setter
    def stream(self, _value) -> None:
        pass


def configure_logging() -> None:
    """Idempotent: a second call (the app's lifespan runs once per TestClient)
    keeps the one handler instead of doubling every line."""
    for name, level in LEVELS.items():
        target = logging.getLogger(name)
        target.setLevel(level)
        if not any(isinstance(h, _StderrHandler) for h in target.handlers):
            handler = _StderrHandler()
            handler.setFormatter(logging.Formatter(FORMAT))
            target.addHandler(handler)
