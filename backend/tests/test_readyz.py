"""GET /readyz (K1): ready only when the app engine answers SELECT 1 within a short timeout.

Unlike /healthz (liveness, never touches the database), a failure here only takes the pod out of
the Service; the body never carries the error text.
"""

import threading
from collections.abc import Iterator
from contextlib import contextmanager
from typing import Any

import pytest
from fastapi.testclient import TestClient
from sqlalchemy import Engine, create_engine

from app.db import get_engine
from app.main import create_app
from tests.jobs_support import make_settings

NOT_READY = {"status": "not_ready"}


@contextmanager
def _client(engine: Any, **settings: Any) -> Iterator[TestClient]:
    app = create_app(make_settings(**settings))
    app.dependency_overrides[get_engine] = lambda: engine
    with TestClient(app) as client:
        yield client


def test_ready_when_the_database_answers(app_engine: Engine) -> None:
    with _client(app_engine) as client:
        response = client.get("/readyz")
    assert response.status_code == 200
    assert response.json() == {"status": "ready"}


def test_not_ready_when_the_database_is_unreachable(capsys: pytest.CaptureFixture[str]) -> None:
    # Nothing listens on port 1: the connection is refused at once.
    engine = create_engine("postgresql+psycopg://nobody:s3cret@localhost:1/none")
    try:
        with _client(engine) as client:
            response = client.get("/readyz")
    finally:
        engine.dispose()
    assert response.status_code == 503
    assert response.json() == NOT_READY
    # The log names the error class only: no driver message, host or credentials.
    out = capsys.readouterr().out
    assert "readyz: database not ready (OperationalError)" in out
    assert "s3cret" not in out and "localhost" not in out


class _HangingEngine:
    """An engine whose connect() blocks until released, like a database behind a dead link."""

    def __init__(self) -> None:
        self.release = threading.Event()

    def connect(self) -> Any:
        self.release.wait(10)
        raise ConnectionError("released")


def test_not_ready_when_the_database_does_not_answer_in_time() -> None:
    engine = _HangingEngine()
    try:
        with _client(engine, readyz_timeout_s=0.1) as client:
            response = client.get("/readyz")
    finally:
        engine.release.set()
    assert response.status_code == 503
    assert response.json() == NOT_READY


def test_the_readiness_timeout_defaults_to_two_seconds() -> None:
    assert make_settings().readyz_timeout_s == 2.0


def test_healthz_still_never_touches_the_database() -> None:
    def fail() -> Engine:
        raise AssertionError("/healthz asked for the engine")

    with _client(None) as client:
        client.app.dependency_overrides[get_engine] = fail  # type: ignore[attr-defined]
        response = client.get("/healthz")
    assert response.status_code == 200
    assert response.json()["status"] == "ok"
