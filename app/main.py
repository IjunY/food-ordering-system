import asyncio
import logging
from pathlib import Path

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from fastapi.staticfiles import StaticFiles
from sqlalchemy.exc import DataError, OperationalError
from sqlalchemy.orm import sessionmaker
from starlette.responses import Response
from starlette.types import Scope

from app.admin.router import router as admin_router
from app.assistant.router import router as assistant_router
from app.auth.router import router as auth_router
from app.auth.security import PASSWORD_CHECKS
from app.core.cache import Cache, get_redis
from app.core.config import Settings, get_settings
from app.core.counter import Counter
from app.core.db import DB_CONNECTIONS, get_engine
from app.core.errors import AppError
from app.core.metrics import MetricsMiddleware
from app.core.metrics import router as metrics_router
from app.groups.router import router as groups_router
from app.menu.router import router as menu_router
from app.orders.router import router as orders_router
from app.payments.config import get_payment_settings
from app.payments.router import router as payments_router
from app.pet.router import router as pet_router
from app.reports.router import router as reports_router
from app.uploads.router import router as uploads_router

logger = logging.getLogger(__name__)

FRONTEND_DIR = Path(__file__).resolve().parent.parent / "frontend"


class FrontendFiles(StaticFiles):
    """The frontend's files, with Cache-Control: no-cache.

    Without it, browsers guess how long a file stays fresh and can keep an old
    js/*.js after an update while loading the new ones next to it. no-cache makes
    them ask every time; unchanged files come back as a quick 304.
    """

    async def get_response(self, path: str, scope: Scope) -> Response:
        response = await super().get_response(path, scope)
        response.headers.setdefault("Cache-Control", "no-cache")
        return response


def create_app(settings: Settings | None = None) -> FastAPI:
    # If not a test (settings == None) - get settings from .env
    if settings is None:
        settings = get_settings()
        get_payment_settings().check_for(settings.app_env)
    app = FastAPI(title="Food Ordering System", version="0.1.0")

    app.state.app_settings = settings

    # creates the session factory at startup
    app.state.session_factory = sessionmaker(
        bind=get_engine(settings), expire_on_commit=False
    )
    # Turns to use the database, one per connection (app.core.db.get_db_slot)
    app.state.db_slots = asyncio.Semaphore(DB_CONNECTIONS)
    # Turns to check a password (app.auth.security.run_password_check)
    app.state.password_slots = asyncio.Semaphore(PASSWORD_CHECKS)
    # In Redis, shared by all copies of the app (app/menu/cache.py, app/auth/limits.py)
    redis = get_redis(settings)
    app.state.menu_cache = Cache(redis, "menu")
    app.state.counter = Counter(redis)

    # Errors raised by the service layer -> {"detail": "..."} with the matching status code
    @app.exception_handler(AppError)
    def handle_app_error(request: Request, exc: AppError) -> JSONResponse:
        headers = {}
        if exc.status_code == 401:
            headers["WWW-Authenticate"] = "Bearer"
        if exc.retry_after is not None:
            headers["Retry-After"] = str(exc.retry_after)
        return JSONResponse(
            status_code=exc.status_code, content={"detail": exc.detail}, headers=headers
        )

    # No database accepts changes, or the connection broke: normal for about half a minute
    # when the primary is gone and a standby takes over (README.md). The frontend then says
    # that the server is busy and tries again.
    @app.exception_handler(OperationalError)
    def handle_database_down(request: Request, exc: OperationalError) -> JSONResponse:
        logger.error("Database problem on %s: %s", request.url.path, exc.orig)
        return JSONResponse(
            status_code=503,
            content={"detail": "The server is busy. Please try again."},
        )

    # Something the database cannot store or look up, e.g. an id with 30 digits
    @app.exception_handler(DataError)
    def handle_impossible_value(request: Request, exc: DataError) -> JSONResponse:
        logger.warning("Impossible value on %s: %s", request.url.path, exc.orig)
        return JSONResponse(status_code=422, content={"detail": "Invalid value"})

    app.add_middleware(MetricsMiddleware)
    app.include_router(metrics_router)

    # Every other endpoint lives under /api
    app.include_router(auth_router, prefix="/api")
    app.include_router(menu_router, prefix="/api")
    app.include_router(orders_router, prefix="/api")
    app.include_router(groups_router, prefix="/api")
    app.include_router(payments_router, prefix="/api")
    app.include_router(reports_router, prefix="/api")
    app.include_router(pet_router, prefix="/api")
    app.include_router(admin_router, prefix="/api")
    app.include_router(uploads_router, prefix="/api")
    app.include_router(assistant_router, prefix="/api")

    # The frontend calls this on start-up to tell whether a real backend is there
    # (if not, e.g. when the pages are opened as plain files, it uses its demo data)
    @app.get("/api/health", tags=["health"])
    def health() -> dict[str, str]:
        return {"status": "ok"}

    # Uploaded photos (POST /api/uploads saves them here)
    settings.upload_dir.mkdir(parents=True, exist_ok=True)
    app.mount("/uploads", StaticFiles(directory=settings.upload_dir), name="uploads")

    # Serves the frontend (frontend/index.html at "/"), so one address runs the whole app.
    # Mounted last so the /api routes above take priority.
    if FRONTEND_DIR.is_dir():
        app.mount(
            "/", FrontendFiles(directory=FRONTEND_DIR, html=True), name="frontend"
        )

    return app
