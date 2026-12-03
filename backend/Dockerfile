# One image for the API and the standalone worker (K1); only the command differs:
#   API:    the default CMD (uvicorn; Render injects PORT, compose and Kubernetes use 8000)
#   worker: python -m app.jobs.worker
# Runs as a non-root numeric UID and works with a read-only root filesystem: only /tmp needs to
# be writable (bytecode is compiled at build time; HOME and caches point to /tmp). No
# HEALTHCHECK: Kubernetes probes /healthz (liveness) and /readyz (readiness); Render has its own.

FROM python:3.12.16-slim-trixie AS build
COPY --from=ghcr.io/astral-sh/uv:0.13.8 /uv /usr/local/bin/uv
ENV UV_COMPILE_BYTECODE=1 UV_LINK_MODE=copy UV_PYTHON_DOWNLOADS=never
WORKDIR /app
COPY pyproject.toml uv.lock ./
RUN uv sync --frozen --no-dev --no-install-project
COPY alembic.ini ./
COPY alembic ./alembic
COPY app ./app
COPY scripts ./scripts
RUN python -m compileall -q alembic app scripts

# The runtime stage gets the virtualenv and the code only: no uv, no build tools.
FROM python:3.12.16-slim-trixie
WORKDIR /app
COPY --from=build /app /app
ENV PATH="/app/.venv/bin:$PATH" \
    PYTHONUNBUFFERED=1 \
    PYTHONDONTWRITEBYTECODE=1 \
    HOME=/tmp \
    XDG_CACHE_HOME=/tmp/.cache \
    TMPDIR=/tmp
USER 10001:10001
EXPOSE 8000

# exec: uvicorn itself receives SIGTERM and shuts the lifespan down cleanly.
CMD ["sh", "-c", "exec uvicorn app.main:app --host 0.0.0.0 --port ${PORT:-8000}"]
