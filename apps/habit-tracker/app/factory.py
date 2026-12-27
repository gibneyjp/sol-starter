from __future__ import annotations

import hmac
import json
import time
import uuid
from contextlib import asynccontextmanager

from fastapi import FastAPI, Request
from fastapi.responses import JSONResponse
from sqlalchemy import Engine
from sqlalchemy.orm import sessionmaker

from app import __version__
from app.api import router
from app.batch_api import router as batch_router
from app.clock import app_now
from app.config import Settings
from app.db import build_engine, build_session_factory
from app.deep_work_api import router as deep_work_router
from app.finance_api import router as finance_router
from app.fitness_api import router as fitness_router
from app.fitness_api import start_background_sync
from app.gym_api import router as gym_router
from app.rate_limit import SlidingWindowLimiter
from app.routines_api import router as routines_router
from app.school_api import router as school_router
from app.services import gym
from app.services.actions import DomainError
from app.services.finance import FinanceCache
from app.services.finance_analytics import AnalyticsCache
from app.services.sparky import SparkyClient
from app.services.sure import SureClient
from app.services.vikunja import VikunjaClient
from app.tasks_api import router as tasks_router
from app.worker_api import catalog_router as worker_catalog_router
from app.worker_api import router as worker_router


def sync_gym_catalog(app: FastAPI) -> None:
    """Seed the user's rotation and bring the catalog rows in line with gym_catalog.json, once
    per start. A failure (database not up yet) is logged; requests seed a user with no
    exercises themselves, and the next start corrects catalog rows."""
    started = time.perf_counter()
    try:
        with app.state.session_factory() as session:
            written = gym.ensure_seeded(session, app.state.settings.owner_id, now=app_now(app))
            session.commit()
    except Exception as exc:  # noqa: BLE001 - the API must still start and serve
        print(
            json.dumps(
                {
                    "event": "gym_catalog_sync_error",
                    "error_type": type(exc).__name__,
                    "error": str(exc)[:300],
                }
            ),
            flush=True,
        )
        return
    print(
        json.dumps(
            {
                "event": "gym_catalog_sync",
                "written": written,
                "duration_ms": round((time.perf_counter() - started) * 1000, 2),
            }
        ),
        flush=True,
    )


def create_app(
    *,
    settings: Settings | None = None,
    engine: Engine | None = None,
    session_factory: sessionmaker | None = None,
    sparky_factory=None,
    vikunja_factory=None,
    sure_factory=None,
) -> FastAPI:
    settings = settings or Settings()
    settings.validate_runtime()
    # A broken catalog stops the API here, so the container fails its health check on deploy
    # instead of a gym request failing mid-workout.
    gym.validate_catalog()
    gym.configure(settings)
    engine = engine or build_engine(settings)
    session_factory = session_factory or build_session_factory(engine)

    @asynccontextmanager
    async def lifespan(app: FastAPI):
        sync_gym_catalog(app)
        stop = start_background_sync(app)
        try:
            yield
        finally:
            if stop is not None:
                stop.set()

    application = FastAPI(
        title="Sol Habit Tracker",
        version=__version__,
        description="Local-first habit events, scheduling, and adherence analytics.",
        lifespan=lifespan,
    )
    application.state.settings = settings
    application.state.engine = engine
    application.state.session_factory = session_factory

    def default_sparky() -> SparkyClient | None:
        key = settings.sparky_api_key.get_secret_value()
        return SparkyClient(settings.sparky_url, key) if key else None

    application.state.sparky_factory = sparky_factory or default_sparky

    def default_vikunja() -> VikunjaClient | None:
        token = settings.vikunja_token.get_secret_value()
        return VikunjaClient(settings.vikunja_url, token) if token else None

    application.state.vikunja_factory = vikunja_factory or default_vikunja

    def default_sure() -> SureClient | None:
        key = settings.sure_api_key.get_secret_value()
        return SureClient(settings.sure_url, key, host=settings.sure_host) if key else None

    application.state.sure_factory = sure_factory or default_sure
    application.state.finance_cache = FinanceCache()
    application.state.finance_analytics_cache = AnalyticsCache()
    auth_limiter = SlidingWindowLimiter(limit=settings.auth_failures_per_minute)
    mutation_limiter = SlidingWindowLimiter(limit=settings.mutations_per_minute)

    @application.middleware("http")
    async def authenticate(request: Request, call_next):
        if request.url.path == "/api/v1/health":
            return await call_next(request)
        supplied = request.headers.get("Authorization", "")
        worker_route = request.url.path.startswith("/api/v1/worker/")
        token = (
            settings.worker_api_token.get_secret_value()
            if worker_route
            else settings.api_token.get_secret_value()
        )
        # Compared as bytes: compare_digest refuses text outside ASCII, which a client can send.
        expected = f"Bearer {token}".encode()
        auth_scope = "worker" if worker_route else "owner"
        client_host = request.client.host if request.client else "unknown"
        client_key = f"{auth_scope}:{client_host}"
        if not hmac.compare_digest(supplied.encode(), expected):
            if not await auth_limiter.allow(client_key):
                return JSONResponse(status_code=429, content={"detail": "rate limit exceeded"})
            return JSONResponse(status_code=401, content={"detail": "invalid bearer token"})
        if request.method not in {"GET", "HEAD", "OPTIONS"} and not await mutation_limiter.allow(
            client_key
        ):
            return JSONResponse(status_code=429, content={"detail": "rate limit exceeded"})
        return await call_next(request)

    @application.middleware("http")
    async def structured_access_log(request: Request, call_next):
        started = time.perf_counter()
        request_id = str(uuid.uuid4())
        response = await call_next(request)
        route = request.scope.get("route")
        route_path = getattr(route, "path", "unmatched")
        print(
            json.dumps(
                {
                    "event": "http_request",
                    "request_id": request_id,
                    "method": request.method,
                    "route": route_path,
                    "status": response.status_code,
                    "duration_ms": round((time.perf_counter() - started) * 1000, 2),
                }
            ),
            flush=True,
        )
        response.headers["X-Request-ID"] = request_id
        return response

    @application.exception_handler(DomainError)
    async def handle_domain_error(_: Request, exc: DomainError) -> JSONResponse:
        return JSONResponse(status_code=exc.status_code, content={"detail": exc.detail})

    application.include_router(router)
    application.include_router(batch_router)
    application.include_router(routines_router)
    application.include_router(tasks_router)
    application.include_router(school_router)
    application.include_router(finance_router)
    application.include_router(fitness_router)
    application.include_router(gym_router)
    application.include_router(deep_work_router)
    application.include_router(worker_router)
    application.include_router(worker_catalog_router)
    return application
