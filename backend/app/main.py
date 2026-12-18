from __future__ import annotations

import logging
import time
import uuid
from contextlib import asynccontextmanager
from functools import lru_cache
from pathlib import Path

from alembic.script import ScriptDirectory
from anyio import to_thread
from fastapi import FastAPI, Request
from fastapi.exceptions import RequestValidationError
from sqlalchemy import text
from sqlalchemy.orm.exc import StaleDataError
from sqlalchemy.exc import IntegrityError
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from starlette.exceptions import HTTPException as StarletteHTTPException

from app.ai.providers import AIProviderError, execution_records
from app.body_limit import RequestBodyLimit
from app.api import (
    activities,
    auth,
    events,
    incidents,
    planning,
    proposals,
    resources,
    simulations,
    system,
)
from app.config import get_settings
from app.database import Base, SessionLocal, engine
from app.models import AIExecution
from app.scripts.seed import seed_database
from app.security import unavailable_account_hash
from app.services.ai_admission import AIAdmission
from app.services.auth_admission import AuthAdmission
from app.services.durable_admission import DurableAdmission

settings = get_settings()
logging.basicConfig(
    level=getattr(logging, settings.log_level.upper(), logging.INFO),
    format="%(asctime)s %(levelname)s %(name)s %(message)s",
)
logger = logging.getLogger("missionflow")
logging.getLogger("httpx").setLevel(logging.WARNING)
logging.getLogger("httpcore").setLevel(logging.WARNING)


@asynccontextmanager
async def lifespan(application: FastAPI):
    if engine.dialect.name == "postgresql":
        admission = DurableAdmission(engine, settings)
        application.state.auth_admission = admission
        application.state.ai_admission = admission
    else:
        application.state.auth_admission = AuthAdmission(settings)
        application.state.ai_admission = AIAdmission(settings.ai_max_concurrent_workflows)
    await to_thread.run_sync(unavailable_account_hash)
    if settings.environment == "test":
        Base.metadata.create_all(bind=engine)
        if settings.enable_demo_seed:
            with SessionLocal() as db:
                seed_database(db)
    yield


app = FastAPI(
    title=settings.app_name,
    version="4.0.0",
    description=(
        "Event operations API. AI suggestions are non-authoritative and all approvals "
        "are revalidated against deterministic constraints."
    ),
    lifespan=lifespan,
    docs_url=None if settings.environment == "production" else "/docs",
    redoc_url=None if settings.environment == "production" else "/redoc",
    openapi_url=None if settings.environment == "production" else "/openapi.json",
)

app.add_middleware(RequestBodyLimit, maximum=settings.api_max_body_bytes)


def persist_ai_records(records: list[dict]) -> None:
    try:
        with SessionLocal.begin() as session:
            session.add_all(AIExecution(**fields) for fields in records)
    except Exception as exc:
        logger.error(
            "ai_trace_write_failed request_id=%s type=%s",
            records[0]["request_id"],
            type(exc).__name__,
        )


@app.middleware("http")
async def request_context(request: Request, call_next):
    import re

    supplied = request.headers.get("X-Request-ID", "")
    request_id = supplied if re.fullmatch(r"[A-Za-z0-9_-]{1,64}", supplied) else str(uuid.uuid4())
    request.state.request_id = request_id
    start = time.perf_counter()
    records: list[dict] = []
    token = execution_records.set(records)
    try:
        response = await call_next(request)
    except Exception as exc:
        if settings.environment == "test":
            raise
        logger.error(
            "unhandled_request_error request_id=%s type=%s", request_id, type(exc).__name__
        )
        response = JSONResponse(
            status_code=500,
            content={
                "detail": {
                    "code": "SERVER_ERROR",
                    "message": "The request could not be completed.",
                    "request_id": request_id,
                }
            },
        )
    finally:
        execution_records.reset(token)
    if records:
        await to_thread.run_sync(persist_ai_records, records)
    if request.url.path.startswith(settings.api_prefix):
        response.headers["Cache-Control"] = "no-store"
    response.headers["X-Content-Type-Options"] = "nosniff"
    response.headers["X-Frame-Options"] = "DENY"
    response.headers["Referrer-Policy"] = "strict-origin-when-cross-origin"
    if settings.environment == "production":
        response.headers["Strict-Transport-Security"] = "max-age=31536000"
    response.headers["X-Request-ID"] = request_id
    response.headers["X-Process-Time-Ms"] = f"{(time.perf_counter() - start) * 1000:.2f}"
    return response


# Keep CORS outside the error boundary so even a redacted 500 reaches allowed browsers.
app.add_middleware(
    CORSMiddleware,
    allow_origins=settings.cors_origins,
    allow_credentials=True,
    allow_methods=["GET", "POST", "PATCH", "DELETE", "OPTIONS"],
    allow_headers=["Authorization", "Content-Type", "If-Match", "Idempotency-Key", "X-Request-ID"],
    expose_headers=["X-Request-ID", "X-Process-Time-Ms", "Retry-After"],
)


@app.exception_handler(StarletteHTTPException)
async def http_error(request: Request, exc: StarletteHTTPException) -> JSONResponse:
    detail = dict(exc.detail) if isinstance(exc.detail, dict) else {"message": str(exc.detail)}
    detail.setdefault(
        "code",
        {
            400: "INVALID_REQUEST",
            401: "UNAUTHENTICATED",
            403: "FORBIDDEN",
            404: "NOT_FOUND",
            409: "STATE_CONFLICT",
            422: "INVALID_DOMAIN_INPUT",
            428: "VERSION_REQUIRED",
        }.get(exc.status_code, "HTTP_ERROR"),
    )
    detail.setdefault("request_id", request.state.request_id)
    return JSONResponse(
        status_code=exc.status_code, content={"detail": detail}, headers=exc.headers
    )


@app.exception_handler(AIProviderError)
async def provider_error(request: Request, exc: AIProviderError) -> JSONResponse:
    return JSONResponse(
        status_code=exc.status_code,
        headers={"Retry-After": str(exc.retry_after)} if exc.retry_after is not None else None,
        content={
            "detail": {
                "code": exc.code,
                "message": str(exc),
                "retryable": exc.retryable,
                "request_id": request.state.request_id,
            }
        },
    )


@app.exception_handler(RequestValidationError)
async def invalid_request(request: Request, exc: RequestValidationError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={
            "detail": {
                "code": "INVALID_REQUEST",
                "message": "Check the highlighted fields.",
                "field_errors": [
                    {"field": ".".join(map(str, error["loc"])), "message": error["msg"]}
                    for error in exc.errors()
                ],
                "request_id": request.state.request_id,
            }
        },
    )


@app.exception_handler(IntegrityError)
@app.exception_handler(StaleDataError)
async def concurrent_write(request: Request, exc: Exception) -> JSONResponse:
    return JSONResponse(
        status_code=409,
        content={
            "detail": {
                "code": "WRITE_CONFLICT",
                "message": "The data changed. Refresh and retry.",
                "request_id": request.state.request_id,
            }
        },
    )


@lru_cache(maxsize=1)
def migration_heads() -> frozenset[str]:
    directory = Path(__file__).resolve().parents[1] / "alembic"
    return frozenset(ScriptDirectory(str(directory)).get_heads())


@app.get("/ready", tags=["system"])
def ready() -> JSONResponse:
    try:
        with engine.connect() as connection:
            revisions = frozenset(
                connection.scalars(text("SELECT version_num FROM alembic_version"))
            )
            if revisions != migration_heads():
                return JSONResponse(status_code=503, content={"status": "migration_required"})
    except Exception:
        return JSONResponse(status_code=503, content={"status": "unavailable"})
    return JSONResponse(content={"status": "ready"})


@app.exception_handler(ValueError)
async def value_error_handler(request: Request, exc: ValueError) -> JSONResponse:
    return JSONResponse(
        status_code=422,
        content={
            "detail": {
                "code": "INVALID_DOMAIN_INPUT",
                "message": str(exc),
                "request_id": getattr(request.state, "request_id", None),
            }
        },
    )


@app.get("/health", tags=["system"])
def health() -> dict[str, str]:
    return {"status": "ok", "service": "missionflow-api", "version": "4.0.0"}


for router in (
    auth.router,
    events.router,
    resources.router,
    activities.router,
    incidents.router,
    planning.router,
    proposals.router,
    simulations.router,
    system.router,
):
    app.include_router(router, prefix=settings.api_prefix)
