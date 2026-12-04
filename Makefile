.PHONY: verify verify-backend verify-frontend e2e verify-synth eval-l1 eval-l3 eval-results up migrate seed load-master chart-lint chart-scan kind-up kind-smoke

SEED ?= 20261110

verify: verify-backend verify-frontend verify-synth eval-l1

verify-backend:
	cd backend && uv sync --frozen
	cd backend && uv run ruff check .
	cd backend && uv run ruff format --check .
	cd backend && uv run mypy
	cd backend && uv run pytest

verify-frontend:
	cd frontend && npm ci
	cd frontend && npm run lint
	cd frontend && npm run typecheck
	cd frontend && npm test
	cd frontend && npm run e2e

# Playwright (desktop 1280x800 + Pixel 7) against a mocked API, no backend needed; ~35 s, so it is
# part of verify-frontend. Needs Chromium: `npx playwright install chromium` once (CI does it).
e2e:
	cd frontend && npm run e2e

verify-synth:
	cd synth && uv sync --frozen
	cd synth && uv run ruff check .
	cd synth && uv run ruff format --check .
	cd synth && uv run mypy
	cd synth && uv run pytest

# Layer-1 eval ($0, no DB): rules + matching on the seed's ground truth. Exit 1 if a fraud or
# injection case is approved or recall falls below evals/baseline.json; refresh the baseline
# deliberately with: cd backend && uv run python -m app.evals.layer1 ... --write-baseline
eval-l1:
	cd backend && uv run python -m app.evals.layer1 --seed-dir ../data/seed --baseline ../evals/baseline.json

# Layer-3 eval (live LLM, free-tier quota; nightly in CI, eval-layer3.yml): the full pipeline on
# the seed's flagged cases in a throwaway database it creates and drops. Needs
# EVAL_ADMIN_DATABASE_URL (a Postgres URL allowed to CREATE DATABASE) and the LLM_PROVIDER's
# key, e.g. GEMINI_API_KEY. Exit 1 if a fraud or injection case is approved; exhausted quota
# passes with a warning.
eval-l3:
	cd backend && uv run python -m app.evals.layer3 --seed-dir ../data/seed --report ../evals/out/layer3-report.json

# evals/results.json (#72) from a fresh Layer-1 run plus whichever Layer-2/3 reports are in
# evals/out (make eval-l3, or a CI run's artifact). Each layer keeps its own date and commit.
eval-results:
	cd backend && uv run python -m app.evals.layer1 --seed-dir ../data/seed \
		--baseline ../evals/baseline.json --report ../evals/out/layer1-report.json
	cd backend && for n in 1 2 3; do \
		report=../evals/out/layer$$n-report.json; \
		if [ -f $$report ]; then \
			uv run python -m app.evals.results update --results ../evals/results.json \
				--layer $$n --report $$report --commit $$(git rev-parse HEAD) || exit 1; \
		fi; \
	done

# Regenerates the committed synthetic dataset; the same SEED gives byte-identical files.
seed:
	cd synth && uv run python -m synth --seed $(SEED) --out ../data/seed --force

up:
	docker compose up --build

migrate:
	cd backend && uv run alembic upgrade head

# Owner connection (OWNER_DATABASE_URL); optional MASTER=path, default data/seed/master.json.
load-master:
	cd backend && uv run python scripts/load_master_data.py $(MASTER)

# Helm chart (K2): render tests (python3 with PyYAML), lint both values files and validate the rendered manifests (Gateway API kinds
# against the CRDs catalog). Needs helm and kubeconform.
CHART := deploy/helm/invoice-agent
KUBECONFORM_SCHEMAS := -schema-location default -schema-location 'https://raw.githubusercontent.com/datreeio/CRDs-catalog/main/{{.Group}}/{{.ResourceKind}}_{{.ResourceAPIVersion}}.json'
chart-lint:
	python3 deploy/helm/tests/render_test.py
	helm lint --strict $(CHART)
	helm lint --strict $(CHART) -f $(CHART)/values-kind.yaml
	helm template invoice-agent $(CHART) | kubeconform -strict -summary $(KUBECONFORM_SCHEMAS)
	helm template invoice-agent $(CHART) -f $(CHART)/values-kind.yaml | kubeconform -strict -summary $(KUBECONFORM_SCHEMAS)

# Security scans of the rendered manifests (K3), both values files: kube-linter (default checks;
# justified exceptions are ignore-check annotations in the templates) and trivy's misconfiguration
# scan, failing on HIGH or CRITICAL. Needs helm, kube-linter and trivy.
CHART_RENDER := evals/out/chart
chart-scan:
	mkdir -p $(CHART_RENDER)
	helm template invoice-agent $(CHART) > $(CHART_RENDER)/default.yaml
	helm template invoice-agent $(CHART) -f $(CHART)/values-kind.yaml > $(CHART_RENDER)/kind.yaml
	kube-linter lint $(CHART_RENDER)/default.yaml $(CHART_RENDER)/kind.yaml
	trivy config --quiet --severity HIGH,CRITICAL --exit-code 1 $(CHART_RENDER)

# The whole stack on a local kind cluster; see deploy/kind/up.sh.
kind-up:
	bash deploy/kind/up.sh

# Upload smoke test through the Gateway against a running kind stack (LIVE=1 waits for a proposal).
kind-smoke:
	bash deploy/kind/smoke.sh
