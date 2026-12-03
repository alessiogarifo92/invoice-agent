#!/usr/bin/env bash
# CI only: installs the pinned kind, helm, kubeconform, kube-linter and trivy into ~/.local/bin
# and adds it to the job's PATH. Used by k8s.yml and k8s-live.yml.
set -euo pipefail

KIND_VERSION=v0.33.0
HELM_VERSION=v3.22.1
KUBECONFORM_VERSION=v0.8.0
KUBE_LINTER_VERSION=v0.8.3
TRIVY_VERSION=0.76.2

bin="$HOME/.local/bin"
mkdir -p "$bin"
[ -n "${GITHUB_PATH:-}" ] && echo "$bin" >> "$GITHUB_PATH"

curl -fsSLo "$bin/kind" "https://kind.sigs.k8s.io/dl/$KIND_VERSION/kind-linux-amd64"
chmod +x "$bin/kind"
curl -fsSL "https://get.helm.sh/helm-$HELM_VERSION-linux-amd64.tar.gz" \
    | tar -xz -C "$bin" --strip-components=1 linux-amd64/helm
curl -fsSL "https://github.com/yannh/kubeconform/releases/download/$KUBECONFORM_VERSION/kubeconform-linux-amd64.tar.gz" \
    | tar -xz -C "$bin" kubeconform
curl -fsSL "https://github.com/stackrox/kube-linter/releases/download/$KUBE_LINTER_VERSION/kube-linter-linux.tar.gz" \
    | tar -xz -C "$bin" kube-linter
curl -fsSL "https://github.com/aquasecurity/trivy/releases/download/v$TRIVY_VERSION/trivy_${TRIVY_VERSION}_Linux-64bit.tar.gz" \
    | tar -xz -C "$bin" trivy
