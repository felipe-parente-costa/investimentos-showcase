import logging
from contextlib import asynccontextmanager
from pathlib import Path

from fastapi import FastAPI
from fastapi.middleware.cors import CORSMiddleware
from fastapi.staticfiles import StaticFiles
from starlette.types import ASGIApp, Receive, Scope, Send

from app.api.admin import router as admin_router
from app.api.alerts import router as alerts_router
from app.api.health import router as health_router
from app.api.imports import router as imports_router
from app.api.market import router as market_router
from app.api.portfolio import router as portfolio_router
from app.api.reports import router as reports_router
from app.api.transactions import router as transactions_router
from app.core.config import settings
from app.core.logging import configure_logging


@asynccontextmanager
async def lifespan(app: FastAPI):
    configure_logging()
    scheduler = None
    if settings.scheduler_enabled:
        from app.jobs.scheduler import create_scheduler

        scheduler = create_scheduler()
        scheduler.start()
        logging.getLogger(__name__).info(
            "Scheduler started: %s", ", ".join(sorted(j.id for j in scheduler.get_jobs()))
        )
    yield
    if scheduler is not None:
        scheduler.shutdown(wait=False)


app = FastAPI(title="Investimentos", version="0.1.0", lifespan=lifespan)

app.add_middleware(
    CORSMiddleware,
    allow_origins=["http://localhost:5173"],
    allow_methods=["*"],
    allow_headers=["*"],
)

app.include_router(health_router)
app.include_router(imports_router)
app.include_router(portfolio_router)
app.include_router(transactions_router)
app.include_router(reports_router)
app.include_router(admin_router)
app.include_router(market_router)
app.include_router(alerts_router)


# --- Built frontend, served by this same process -----------------------
#
# In development the UI runs on the vite server, which proxies /api here
# and strips the prefix. For everyday use there is no vite: `npm run
# build` writes frontend/dist and this process serves it, so the platform
# is one process on one port instead of two terminals. The two modes must
# agree on URLs, so the prefix is stripped here exactly as vite does it —
# the frontend always calls /api/... either way.
FRONTEND_DIST = Path(__file__).resolve().parents[2] / "frontend" / "dist"


class StripApiPrefix:
    """Rewrites /api/x to /x before routing, mirroring the vite proxy."""

    def __init__(self, app: ASGIApp) -> None:
        self.app = app

    async def __call__(self, scope: Scope, receive: Receive, send: Send) -> None:
        if scope["type"] == "http":
            path = scope.get("path", "")
            if path == "/api" or path.startswith("/api/"):
                scope = dict(scope)
                scope["path"] = path[4:] or "/"
                raw = scope.get("raw_path")
                if raw:
                    scope["raw_path"] = raw[4:] or b"/"
        await self.app(scope, receive, send)


# Registered last so every API route wins first; this only catches what is
# left. Absent dist (a fresh clone, or a dev machine that never built) the
# API still works on its own — the mount is simply skipped.
if FRONTEND_DIST.is_dir():
    app.mount("/", StaticFiles(directory=FRONTEND_DIST, html=True), name="frontend")

app.add_middleware(StripApiPrefix)
