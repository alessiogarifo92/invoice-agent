#!/usr/bin/env bash
# NetworkPolicy check (K3), against a release installed by deploy/kind/up.sh: the api reaches
# Postgres, a pod outside the allowed set does not. Exit 0 only when both hold.
set -euo pipefail

NAMESPACE=${NAMESPACE:-invoice-agent}
RELEASE=${RELEASE:-invoice-agent}
TARGET="$RELEASE-postgres"
# A TCP connect with a timeout: the policy drops packets, so a blocked connect times out.
PROBE="import socket,sys
try:
    socket.create_connection(('$TARGET', 5432), timeout=5).close(); print('connected'); sys.exit(0)
except OSError as exc:
    print(f'blocked: {type(exc).__name__}'); sys.exit(1)"

echo "api -> $TARGET:5432 (allowed)"
kubectl -n "$NAMESPACE" exec "deploy/$RELEASE-api" -c api -- python -c "$PROBE"

echo "outsider -> $TARGET:5432 (must be blocked)"
kubectl -n "$NAMESPACE" delete pod np-outsider --ignore-not-found >/dev/null
# Same image, `restricted`-compliant, but a label no policy allows.
overrides=$(cat <<JSON
{"spec": {"automountServiceAccountToken": false,
  "securityContext": {"runAsNonRoot": true, "seccompProfile": {"type": "RuntimeDefault"}},
  "containers": [{"name": "np-outsider", "image": "invoice-agent-api:kind", "imagePullPolicy": "Never",
    "command": ["python", "-c", $(printf '%s' "$PROBE" | python3 -c 'import json,sys;print(json.dumps(sys.stdin.read()))')],
    "securityContext": {"allowPrivilegeEscalation": false, "readOnlyRootFilesystem": true,
                        "capabilities": {"drop": ["ALL"]}}}]}}
JSON
)
kubectl -n "$NAMESPACE" run np-outsider --image=invoice-agent-api:kind --restart=Never \
    --labels=app.kubernetes.io/name=outsider --overrides="$overrides" >/dev/null
kubectl -n "$NAMESPACE" wait pod/np-outsider --for=jsonpath='{.status.phase}'=Failed --timeout=90s >/dev/null \
    || { echo "FAIL: the outsider pod did not fail to connect"; kubectl -n "$NAMESPACE" logs np-outsider || true; exit 1; }
kubectl -n "$NAMESPACE" logs np-outsider
kubectl -n "$NAMESPACE" delete pod np-outsider >/dev/null
echo "PASS: only the allowed pods reach Postgres"
