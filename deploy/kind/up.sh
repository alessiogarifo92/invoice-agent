#!/usr/bin/env bash
# invoice-agent on a local kind cluster (K2): builds both images, loads them into kind, creates
# the Secrets and the master-data ConfigMap, installs the chart with values-kind.yaml, waits for
# the setup Job and every Deployment, then runs `helm test`. Safe to run again: it upgrades.
#
# Needs: docker, kind, kubectl, helm, openssl. Run it from anywhere:
#   bash deploy/kind/up.sh
# Optional environment:
#   GEMINI_API_KEY    a free key for the full pipeline. Without one the workers start with a
#                     placeholder key: uploads are accepted and claimed, but extraction fails.
#   KIND_CLUSTER      cluster name (default invoice-agent)
#   GATEWAY_API_CRDS  path or URL of the Gateway API CRDs (default: the pinned release below)
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
CLUSTER=${KIND_CLUSTER:-invoice-agent}
NAMESPACE=invoice-agent
RELEASE=invoice-agent
CHART="$ROOT/deploy/helm/invoice-agent"
GATEWAY_API_VERSION=v1.7.0
GATEWAY_API_CRDS=${GATEWAY_API_CRDS:-https://github.com/kubernetes-sigs/gateway-api/releases/download/$GATEWAY_API_VERSION/standard-install.yaml}
TOKEN_FILE="$ROOT/deploy/kind/.demo-token"

step() { printf '\n==> %s\n' "$*"; }

for tool in docker kind kubectl helm openssl; do
    command -v "$tool" >/dev/null || { echo "missing: $tool" >&2; exit 1; }
done

step "kind cluster $CLUSTER"
if ! kind get clusters 2>/dev/null | grep -qx "$CLUSTER"; then
    kind create cluster --name "$CLUSTER" --wait 120s
fi
kubectl config use-context "kind-$CLUSTER" >/dev/null

step "images"
docker build -q -t invoice-agent-api:kind "$ROOT/backend"
docker build -q -t invoice-agent-frontend:kind "$ROOT/frontend"
docker build -q -f "$ROOT/evals/Dockerfile" --build-arg API_IMAGE=invoice-agent-api:kind \
    -t invoice-agent-eval:kind "$ROOT"
kind load docker-image --name "$CLUSTER" invoice-agent-api:kind invoice-agent-frontend:kind \
    invoice-agent-eval:kind

step "Gateway API CRDs $GATEWAY_API_VERSION"
kubectl apply --server-side -f "$GATEWAY_API_CRDS" >/dev/null

step "namespace, Secrets and master data"
kubectl create namespace "$NAMESPACE" --dry-run=client -o yaml | kubectl apply -f - >/dev/null
# Pod Security Admission (K3): the API server rejects any pod that is not `restricted`.
kubectl label --overwrite namespace "$NAMESPACE" \
    pod-security.kubernetes.io/enforce=restricted \
    pod-security.kubernetes.io/warn=restricted \
    pod-security.kubernetes.io/audit=restricted >/dev/null

# Created once: the in-cluster database keeps the passwords it was initialised with.
if ! kubectl -n "$NAMESPACE" get secret invoice-agent-database >/dev/null 2>&1; then
    owner_password=$(openssl rand -hex 24)
    app_password=$(openssl rand -hex 24)
    db_host="$RELEASE-postgres:5432/invoice_agent"
    kubectl -n "$NAMESPACE" create secret generic invoice-agent-database \
        --from-literal=POSTGRES_PASSWORD="$owner_password" \
        --from-literal=OWNER_DATABASE_URL="postgresql+psycopg://owner:$owner_password@$db_host" \
        --from-literal=APP_ROLE_PASSWORD="$app_password" \
        --from-literal=DATABASE_URL="postgresql+psycopg://app:$app_password@$db_host" \
        --from-literal=EVAL_ADMIN_DATABASE_URL="postgresql://owner:$owner_password@$RELEASE-postgres:5432/postgres" >/dev/null
fi

if ! kubectl -n "$NAMESPACE" get secret invoice-agent-app >/dev/null 2>&1; then
    token=$(openssl rand -hex 24)
    token_hash=$(printf '%s' "$token" | openssl dgst -sha256 -r | cut -d' ' -f1)
    (umask 077 && printf '%s\n' "$token" > "$TOKEN_FILE")
    kubectl -n "$NAMESPACE" create secret generic invoice-agent-app \
        --from-literal=DEMO_TOKEN_HASHES="$token_hash" \
        --from-literal=GEMINI_API_KEY="${GEMINI_API_KEY:-kind-placeholder-no-llm}" >/dev/null
    echo "demo token written to $TOKEN_FILE (git-ignored)"
fi

kubectl -n "$NAMESPACE" create configmap invoice-agent-master-data \
    --from-file=master.json="$ROOT/data/seed/master.json" --dry-run=client -o yaml \
    | kubectl apply -f - >/dev/null

step "helm upgrade --install $RELEASE"
helm upgrade --install "$RELEASE" "$CHART" -n "$NAMESPACE" -f "$CHART/values-kind.yaml" \
    --wait --wait-for-jobs --timeout 10m

step "helm test"
helm test "$RELEASE" -n "$NAMESPACE" --logs
