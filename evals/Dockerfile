# The eval image (K4): the API image plus the synthetic seed and the committed baseline, so the
# eval CronJobs run the same code as the API with no volume to prepare. Build from the
# repository root, on top of an API image built from the same commit:
#   docker build -f evals/Dockerfile --build-arg API_IMAGE=invoice-agent-api:kind -t invoice-agent-eval:kind .
# evals/Dockerfile.dockerignore keeps the context to these two paths.
ARG API_IMAGE=invoice-agent-api:kind
FROM ${API_IMAGE}
COPY data/seed /app/data/seed
COPY evals/baseline.json /app/evals/baseline.json
