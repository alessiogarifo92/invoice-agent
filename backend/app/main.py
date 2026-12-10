import asyncio
import threading
from collections.abc import AsyncIterator
from contextlib import asynccontextmanager
from typing import Annotated

import httpx
from fastapi import Depends, FastAPI, Request
from fastapi.middleware.cors import CORSMiddleware
from fastapi.responses import JSONResponse
from opentelemetry.sdk.trace import TracerProvider
from sqlalchemy import Engine, text

from app import llm_ping
from app.api import audit, invoices, proposals, spend
from app.api.auth import DemoTokenRejected
from app.api.common import error_response
from app.config import Settings, get_settings
from app.db import get_engine
from app.jobs.worker import Worker, build_worker
from app.llm.gateway import GatewayConfigError
from app.observability import build_tracer_provider

# CORS (phase 3: the Pages app calls the API cross-origin). Exact origins from CORS_ORIGINS,
# no credentials (the demo token travels in Authorization, never in a cookie), only the
# methods and request headers the app uses, and the ETag readable by the decision screen.
CORS_METHODS = ["GET", "POST"]
CORS_HEADERS = ["Authorization", "Content-Type", "If-Match"]
CORS_EXPOSE = ["ETag"]


def run_startup_ping(settings: Settings, provider: TracerProvider) -> llm_ping.PingResult:
    """One traced Gemini call, flushed to Langfuse straight away (T0 walking skeleton)."""
    with httpx.Client() as client:
        result = llm_ping.ping(settings, client, provider.get_tracer("invoice-agent.startup"))
    provider.force_flush()
    print(
        f"startup llm ping: ok={result.ok} model={result.model} "
        f"latency_ms={result.latency_ms} {result.error}".rstrip(),
        flush=True,
    )
    return result


def database_ready(engine: Engine) -> bool:
    """A trivial round trip on the app engine. Logs the error class only, never its text."""
    try:
        with engine.connect() as conn:
            conn.execute(text("SELECT 1"))
    except Exception as exc:
        print(f"readyz: database not ready ({type(exc).__name__})", flush=True)
        return False
    return True


def start_worker(settings: Settings, provider: TracerProvider | None = None) -> Worker | None:
    """The pipeline worker thread, when WORKER_ENABLED is set and an LLM provider is configured.

    Starting it connects to nothing: its first loop, in its own thread, runs the lazy sweep.
    """
    if not settings.worker_enabled:
        return None
    try:
        tracer = provider.get_tracer("invoice-agent.llm") if provider is not None else None
        worker = build_worker(settings, tracer=tracer)
    except GatewayConfigError as exc:
        print(f"worker not started: {exc}", flush=True)
        return None
    worker.start()
    return worker


def create_app(settings: Settings | None = None) -> FastAPI:
    settings = settings or get_settings()

    @asynccontextmanager
    async def lifespan(app: FastAPI) -> AsyncIterator[None]:
        provider = build_tracer_provider(settings)
        app.state.tracer_provider = provider
        app.state.startup_ping_thread = None
        if settings.llm_ping_on_startup and provider is not None:
            # Off the event loop and non-blocking: startup and /healthz never wait on it.
            thread = threading.Thread(
                target=run_startup_ping, args=(settings, provider), daemon=True
            )
            thread.start()
            app.state.startup_ping_thread = thread
        # The worker's LLM spans go to the same Langfuse provider as the startup ping.
        worker = start_worker(settings, provider)
        app.state.worker = worker
        yield
        if worker is not None:
            # Joining waits for the current stage at most; off the event loop.
            await asyncio.to_thread(worker.stop)
            worker.engine.dispose()
        if provider is not None:
            provider.shutdown()

    app = FastAPI(title="invoice-agent", version=settings.app_version, lifespan=lifespan)
    # Routers read the settings this app was built with (tests pass their own).
    app.state.settings = settings
    app.add_middleware(
        CORSMiddleware,
        allow_origins=settings.cors_origin_list,
        allow_methods=CORS_METHODS,
        allow_headers=CORS_HEADERS,
        expose_headers=CORS_EXPOSE,
        allow_credentials=False,
    )

    @app.exception_handler(DemoTokenRejected)
    def demo_token_rejected(request: Request, exc: DemoTokenRejected) -> JSONResponse:
        return error_response(
            401,
            "unauthorized",
            "a valid demo token is required (Authorization: Bearer <token>)",
            headers={"WWW-Authenticate": "Bearer"},
        )

    @app.get("/healthz")
    def healthz() -> dict[str, str]:
        # Liveness only: must never touch the database (Neon scales to zero,
        # and Render health checks would otherwise wake it up).
        return {"status": "ok", "version": settings.app_version}

    @app.get("/readyz")
    async def readyz(engine: Annotated[Engine, Depends(get_engine)]) -> JSONResponse:
        # Readiness (K1, Kubernetes): the app engine must answer within readyz_timeout_s. The
        # check runs in a thread, so a database that never answers cannot block the event
        # loop; after a timeout that thread is left to end on its own (the engine sets no
        # connect timeout, so the OS's bounds a dead link).
        try:
            ready = await asyncio.wait_for(
                asyncio.to_thread(database_ready, engine), settings.readyz_timeout_s
            )
        except TimeoutError:
            print("readyz: database not ready (timeout)", flush=True)
            ready = False
        if ready:
            return JSONResponse({"status": "ready"})
        return JSONResponse({"status": "not_ready"}, status_code=503)

    app.include_router(audit.router)
    app.include_router(invoices.router)
    app.include_router(proposals.router)
    app.include_router(spend.router)
    return app


app = create_app()
