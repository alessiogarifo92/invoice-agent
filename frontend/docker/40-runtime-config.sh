#!/bin/sh
# Runs from the nginx image's /docker-entrypoint.sh before nginx starts (K1). Writes, from the
# API_URL environment variable, the files nginx.conf reads from the writable /tmp:
#   /tmp/runtime/config.js  window.__APP_CONFIG__ = {"apiUrl": "<API_URL>"} (src/api/config.ts)
#   /tmp/runtime/csp.conf   the Content-Security-Policy header, with the API origin allowed
# API_URL must be an absolute http(s) URL made of plain URL characters only, so nothing in it
# can break out of the JavaScript string or the nginx directive. Without a valid one the
# container refuses to start (nginx would then also miss csp.conf and stop).
set -eu

ME=$(basename "$0")
OUT=/tmp/runtime

fail() {
    echo "$ME: $1" >&2
    exit 1
}

api_url=${API_URL:-}
[ -n "$api_url" ] || fail "API_URL is not set (the API's absolute URL, e.g. https://api.example.com)"
case $api_url in
    *[!A-Za-z0-9.:/_~-]*) fail "API_URL may only contain letters, digits and . : / _ ~ -" ;;
esac
printf '%s\n' "$api_url" | grep -Eq '^https?://[A-Za-z0-9.-]+(:[0-9]{1,5})?(/[A-Za-z0-9._~/-]*)?$' \
    || fail "API_URL must look like http(s)://host[:port][/path]"

# Scheme, host and port: what CSP source expressions match on.
api_origin=$(printf '%s\n' "$api_url" | sed -E 's#^(https?://[^/]+).*$#\1#')
# JSON string escaping; a no-op after the check above, kept so the file stays valid JS anyway.
api_json=$(printf '%s\n' "$api_url" | sed -e 's/\\/\\\\/g' -e 's/"/\\"/g')

mkdir -p "$OUT"
printf 'window.__APP_CONFIG__ = {"apiUrl": "%s"};\n' "$api_json" > "$OUT/config.js.tmp"
mv "$OUT/config.js.tmp" "$OUT/config.js"

# style-src needs 'unsafe-inline' for the static style="" attributes Vue renders; scripts stay
# strict (no inline script, no eval).
csp="default-src 'self'; script-src 'self'; style-src 'self' 'unsafe-inline'; img-src 'self'"
csp="$csp; font-src 'self'; connect-src 'self' $api_origin; frame-src $api_origin"
csp="$csp; object-src 'none'; base-uri 'self'; form-action 'self'; frame-ancestors 'none'"
printf 'add_header Content-Security-Policy "%s" always;\n' "$csp" > "$OUT/csp.conf.tmp"
mv "$OUT/csp.conf.tmp" "$OUT/csp.conf"

echo "$ME: runtime config written for API origin $api_origin"
