"""The standalone worker process (`python -m app.jobs.worker`, K1): same image as the API, only
the command differs. It runs until SIGTERM or SIGINT, then stops like the lifespan does (a job
between stages goes back to the queue) and exits 0; without an LLM provider it refuses to start
with exit code 2. The provider is always fake: nothing here reaches a live API.
"""

import json
import os
import signal
import subprocess
import sys
import threading
import time
from collections.abc import Callable
from pathlib import Path

import pytest
from opentelemetry import trace
from opentelemetry.trace import Tracer
from sqlalchemy import Engine, create_engine

from app.agent import AgentDecision, AgentRequest
from app.config import Settings
from app.jobs import worker as worker_module
from app.jobs.worker import Worker
from tests.extraction_support import seed_fields
from tests.jobs_support import load_seed_master, make_settings, rows, sql_gateway, upload_seed
from tests.llm_support import FAKE_KEY, FakeProvider
from tests.support import BACKEND, ScratchDatabase

IBAN_SWAP = "INV-SEED-037"


def _wait_for(condition: Callable[[], bool], what: str, timeout: float = 15.0) -> None:
    deadline = time.monotonic() + timeout
    while not condition():
        assert time.monotonic() < deadline, f"timed out waiting for {what}"
        time.sleep(0.02)


def _capture_built_worker(
    monkeypatch: pytest.MonkeyPatch, build: Callable[[Settings], Worker] | None = None
) -> list[Worker]:
    """Make main() build its worker through `build` (default: the real one) and keep it."""
    built: list[Worker] = []
    real = worker_module.build_worker

    def capture(settings: Settings, tracer: Tracer | None = None) -> Worker:
        worker = build(settings) if build is not None else real(settings, tracer=tracer)
        built.append(worker)
        return worker

    monkeypatch.setattr(worker_module, "build_worker", capture)
    return built


def _signal_once_started(built: list[Worker], signum: int) -> threading.Thread:
    """Send `signum` to this process as soon as the worker thread runs (handlers run on the
    main thread, which is the one blocked in main())."""

    def send() -> None:
        _wait_for(lambda: bool(built) and built[0].is_alive(), "the worker thread")
        os.kill(os.getpid(), signum)

    thread = threading.Thread(target=send, daemon=True)
    thread.start()
    return thread


def test_without_an_llm_key_the_worker_refuses_to_start(
    capsys: pytest.CaptureFixture[str],
) -> None:
    assert worker_module.main(make_settings(gemini_api_key=None)) == 2
    err = capsys.readouterr().err
    assert "worker not started" in err
    assert "LLM_PROVIDER=gemini needs its API key" in err


class _FakeProvider:
    def __init__(self) -> None:
        self.tracer = trace.NoOpTracer()
        self.shutdowns = 0

    def get_tracer(self, name: str) -> Tracer:
        assert name == "invoice-agent.llm"
        return self.tracer

    def shutdown(self) -> None:
        self.shutdowns += 1


def test_with_langfuse_the_worker_gets_the_provider_tracer_and_flushes_it_on_exit(
    test_db: ScratchDatabase, monkeypatch: pytest.MonkeyPatch
) -> None:
    provider = _FakeProvider()
    monkeypatch.setattr(worker_module, "build_tracer_provider", lambda settings: provider)
    tracers: list[Tracer | None] = []
    real = worker_module.build_worker

    def capture(settings: Settings, tracer: Tracer | None = None) -> Worker:
        tracers.append(tracer)
        worker = real(settings, tracer=tracer)
        built.append(worker)
        return worker

    built: list[Worker] = []
    monkeypatch.setattr(worker_module, "build_worker", capture)
    settings = make_settings(database_url=test_db.app_sqlalchemy_url, worker_poll_interval_s=0.05)
    sender = _signal_once_started(built, signal.SIGTERM)

    assert worker_module.main(settings) == 0

    sender.join(5)
    assert tracers == [provider.tracer]
    assert provider.shutdowns == 1


def test_without_an_llm_key_the_tracer_provider_is_still_shut_down(
    monkeypatch: pytest.MonkeyPatch,
) -> None:
    provider = _FakeProvider()
    monkeypatch.setattr(worker_module, "build_tracer_provider", lambda settings: provider)

    assert worker_module.main(make_settings(gemini_api_key=None)) == 2
    assert provider.shutdowns == 1


def test_without_langfuse_keys_the_worker_uses_the_global_tracer(
    test_db: ScratchDatabase, monkeypatch: pytest.MonkeyPatch
) -> None:
    tracers: list[Tracer | None] = []
    real = worker_module.build_worker
    built: list[Worker] = []

    def capture(settings: Settings, tracer: Tracer | None = None) -> Worker:
        tracers.append(tracer)
        worker = real(settings, tracer=tracer)
        built.append(worker)
        return worker

    monkeypatch.setattr(worker_module, "build_worker", capture)
    settings = make_settings(
        database_url=test_db.app_sqlalchemy_url,
        worker_poll_interval_s=0.05,
        langfuse_public_key=None,
        langfuse_secret_key=None,
    )
    sender = _signal_once_started(built, signal.SIGTERM)

    assert worker_module.main(settings) == 0

    sender.join(5)
    assert tracers == [None]


@pytest.mark.parametrize("signum", [signal.SIGTERM, signal.SIGINT])
def test_a_signal_stops_the_worker_and_exits_0(
    signum: int, test_db: ScratchDatabase, monkeypatch: pytest.MonkeyPatch
) -> None:
    # An empty queue: the thread sweeps and polls, and never calls a provider.
    settings = make_settings(database_url=test_db.app_sqlalchemy_url, worker_poll_interval_s=0.05)
    built = _capture_built_worker(monkeypatch)
    before = {s: signal.getsignal(s) for s in (signal.SIGTERM, signal.SIGINT)}
    sender = _signal_once_started(built, signum)

    assert worker_module.main(settings) == 0

    sender.join(5)
    assert not built[0].is_alive()
    # The handlers are put back, so the caller (here pytest) keeps its own.
    assert {s: signal.getsignal(s) for s in before} == before


def test_a_signal_hands_a_job_between_stages_back_to_the_queue(
    test_db: ScratchDatabase, app_engine: Engine, monkeypatch: pytest.MonkeyPatch
) -> None:
    load_seed_master(test_db)
    invoice_id = upload_seed(app_engine, IBAN_SWAP)
    holder: list[Worker] = []

    def terminated_while_thinking(request: AgentRequest) -> AgentDecision | None:
        # The orchestrator sends SIGTERM while the agent stage runs; it ends normally, and
        # the pipeline sees the stop at the next stage boundary.
        os.kill(os.getpid(), signal.SIGTERM)
        _wait_for(holder[0]._stop.is_set, "main() to ask the worker to stop")
        return None

    def build(settings: Settings) -> Worker:
        gateway = sql_gateway(
            app_engine, FakeProvider("gemini", json.dumps(seed_fields(IBAN_SWAP)))
        )
        worker = Worker(
            app_engine, gateway, owner="w1", agent=terminated_while_thinking, poll_s=0.05
        )
        holder.append(worker)
        return worker

    _capture_built_worker(monkeypatch, build)

    assert worker_module.main(make_settings()) == 0

    (job,) = rows(app_engine, "SELECT * FROM jobs WHERE invoice_id = :id", id=invoice_id)
    assert (job.status, job.stage, job.lease_owner, job.attempts) == ("queued", "propose", None, 0)


def test_a_worker_thread_that_dies_exits_1(
    monkeypatch: pytest.MonkeyPatch, capsys: pytest.CaptureFixture[str]
) -> None:
    # Worker() never connects, and the replaced loop never reaches the database.
    engine = create_engine("postgresql+psycopg://nobody@localhost:1/none")

    def build(settings: Settings) -> Worker:
        worker = Worker(engine, sql_gateway(engine, FakeProvider("gemini")))
        # A loop that returns at once stands in for a thread killed by an unexpected error.
        monkeypatch.setattr(worker, "_loop", lambda: None)
        return worker

    _capture_built_worker(monkeypatch, build)
    assert worker_module.main(make_settings(), check_interval_s=0.01) == 1
    assert "worker thread exited" in capsys.readouterr().err


# --- the real command, in its own process --------------------------------------------------


def _worker_process(tmp_path: Path, **env: str) -> subprocess.Popen[str]:
    """`python -m app.jobs.worker` with only `env` (plus PATH): run from an empty directory,
    so no local .env is read."""
    return subprocess.Popen(
        [sys.executable, "-m", "app.jobs.worker"],
        cwd=tmp_path,
        env={"PATH": os.environ.get("PATH", ""), "PYTHONPATH": str(BACKEND), **env},
        stdout=subprocess.PIPE,
        stderr=subprocess.PIPE,
        text=True,
    )


def _read_until(proc: subprocess.Popen[str], marker: str, timeout: float = 30.0) -> str:
    """stdout up to the first line containing `marker`; kills the process on timeout."""
    assert proc.stdout is not None
    timer = threading.Timer(timeout, proc.kill)
    timer.start()
    seen: list[str] = []
    try:
        for line in proc.stdout:
            seen.append(line)
            if marker in line:
                return "".join(seen)
    finally:
        timer.cancel()
    pytest.fail(f"{marker!r} never appeared; output: {''.join(seen)!r}")


def test_the_command_stops_on_sigterm_with_exit_0(tmp_path: Path, test_db: ScratchDatabase) -> None:
    proc = _worker_process(
        tmp_path,
        DATABASE_URL=test_db.app_url,
        GEMINI_API_KEY=FAKE_KEY,
        WORKER_POLL_INTERVAL_S="0.05",
    )
    try:
        _read_until(proc, "started")
        proc.send_signal(signal.SIGTERM)
        out, err = proc.communicate(timeout=30)
    finally:
        proc.kill()
    assert proc.returncode == 0, err
    assert "stopped" in out


def test_the_command_without_an_llm_key_exits_2(tmp_path: Path) -> None:
    proc = _worker_process(tmp_path)
    out, err = proc.communicate(timeout=60)
    assert proc.returncode == 2
    assert "worker not started" in err
