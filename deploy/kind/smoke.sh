#!/usr/bin/env bash
# End-to-end smoke test through the Gateway (K5), against a release installed by up.sh:
#   1. the frontend and the API answer on their hosts at localhost:8080 (Envoy Gateway);
#   2. a seed invoice uploaded with the demo token is claimed by a worker;
#   3. LIVE=1 (a real LLM key): it reaches a proposal awaiting approval;
#   4. the audit hash chain verifies.
# Exit 0 only if every step holds.
set -euo pipefail

ROOT=$(cd "$(dirname "$0")/../.." && pwd)
GATEWAY=${GATEWAY:-http://127.0.0.1:8080}
API_HOST=${API_HOST:-api.invoice-agent.localhost}
WEB_HOST=${WEB_HOST:-invoice-agent.localhost}
INVOICE=${INVOICE:-INV-SEED-037}
TOKEN=$(cat "$ROOT/deploy/kind/.demo-token")

api() { curl -fsS --max-time 20 -H "Host: $API_HOST" "$@"; }
json() { python3 -c "import json,sys; d=json.load(sys.stdin); print($1)"; }

echo "1. Gateway: frontend and API"
for i in $(seq 1 30); do
    api "$GATEWAY/healthz" >/dev/null 2>&1 && break
    [ "$i" = 30 ] && { echo "FAIL: the API is not reachable through the Gateway"; exit 1; }
    sleep 2
done
api "$GATEWAY/readyz"; echo
index=$(curl -fsS --max-time 20 -H "Host: $WEB_HOST" "$GATEWAY/")
grep -q '<div id="app"' <<<"$index" || { echo "FAIL: the frontend did not serve the app"; exit 1; }
echo "frontend OK"

echo "2. Upload $INVOICE with the demo token"
upload=$(api -H "Authorization: Bearer $TOKEN" \
    -F "file=@$ROOT/data/seed/invoices/$INVOICE.pdf;type=application/pdf" "$GATEWAY/invoices")
id=$(json "d['id']" <<<"$upload")
echo "invoice $id"

claimed=""
for i in $(seq 1 60); do
    state=$(api "$GATEWAY/invoices/$id")
    attempts=$(json "(d.get('job') or {}).get('attempts', 0)" <<<"$state")
    status=$(json "d['status']" <<<"$state")
    if [ "$attempts" -ge 1 ] || [ "$status" != "received" ]; then
        claimed=yes
        echo "claimed by a worker: status=$status attempts=$attempts"
        break
    fi
    sleep 2
done
[ -n "$claimed" ] || { echo "FAIL: no worker claimed the job in 120 s: $state"; exit 1; }

if [ "${LIVE:-0}" = 1 ]; then
    echo "3. Live LLM: waiting for a proposal"
    for i in $(seq 1 90); do
        state=$(api "$GATEWAY/invoices/$id")
        status=$(json "d['status']" <<<"$state")
        case $status in
            pending_approval)
                proposal=$(api "$GATEWAY/proposals/$(json "d['proposal_id']" <<<"$state")")
                echo "proposal: $(json "{k: d.get(k) for k in ('final_action', 'rule_floor', 'agent_action')}" <<<"$proposal")"
                break ;;
            awaiting_quota)
                echo "WARNING: the free LLM quota is used up; the pipeline is waiting for it"; break ;;
            failed)
                echo "FAIL: processing failed: $state"; exit 1 ;;
        esac
        [ "$i" = 90 ] && { echo "FAIL: no proposal in 6 minutes: $state"; exit 1; }
        sleep 4
    done
fi

echo "4. Audit chain"
audit=$(api "$GATEWAY/audit/verify")
echo "$audit"
[ "$(json "d['ok']" <<<"$audit")" = True ] || { echo "FAIL: the audit chain does not verify"; exit 1; }
echo "PASS: end-to-end smoke"
