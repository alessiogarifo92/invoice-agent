"""Render tests for the Helm chart (K2): `helm template` with each values file, then assertions on
the parsed manifests. Run with `python3 deploy/helm/tests/render_test.py` (needs helm and PyYAML
or the backend's virtualenv); `make chart-lint` runs it.
"""

import subprocess
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[3]
CHART = ROOT / "deploy" / "helm" / "invoice-agent"


def render(*args: str) -> list[dict]:
    out = subprocess.run(
        ["helm", "template", "invoice-agent", str(CHART), *args],
        check=True, capture_output=True, text=True,
    ).stdout
    return [doc for doc in yaml.safe_load_all(out) if doc]


def by_kind(docs: list[dict], kind: str) -> dict[str, dict]:
    return {d["metadata"]["name"]: d for d in docs if d["kind"] == kind}


def pod_spec(doc: dict) -> dict:
    return doc["spec"]["template"]["spec"]


def containers(doc: dict) -> list[dict]:
    spec = pod_spec(doc)
    return spec.get("initContainers", []) + spec["containers"]


def env_names(container: dict) -> set[str]:
    return {e["name"] for e in container.get("env", [])}


def test_defaults() -> None:
    docs = render()
    deployments = by_kind(docs, "Deployment")
    assert set(deployments) == {"invoice-agent-api", "invoice-agent-worker", "invoice-agent-frontend"}
    assert not by_kind(docs, "StatefulSet"), "postgres must be off by default"

    worker = deployments["invoice-agent-worker"]
    assert worker["spec"]["replicas"] >= 2, "SKIP LOCKED needs at least two workers"
    assert containers(worker)[0]["command"] == ["python", "-m", "app.jobs.worker"]

    api = containers(deployments["invoice-agent-api"])[0]
    assert api["readinessProbe"]["httpGet"]["path"] == "/readyz"
    assert api["livenessProbe"]["httpGet"]["path"] == "/healthz"
    assert {"name": "WORKER_ENABLED", "value": "false"} in api["env"]

    # Only the setup Job sees the owner connection.
    for name, doc in deployments.items():
        for c in containers(doc):
            assert "OWNER_DATABASE_URL" not in env_names(c), name

    job = by_kind(docs, "Job")["invoice-agent-setup"]
    assert job["metadata"]["annotations"]["helm.sh/hook"] == "pre-install,pre-upgrade"
    steps = [c["name"] for c in containers(job)]
    assert steps == ["wait-for-db", "migrate", "app-role", "master-data"]
    assert all("OWNER_DATABASE_URL" in env_names(c) for c in containers(job))
    assert "load_master_data.py" not in " ".join(containers(job)[-1]["command"])

    routes = by_kind(docs, "HTTPRoute")
    assert set(routes) == {"invoice-agent-api", "invoice-agent-frontend"}
    assert not by_kind(docs, "Gateway")

    # Every pod gets a writable /tmp, so a read-only root filesystem works (K1 images).
    for doc in [*deployments.values(), job]:
        assert {"name": "tmp", "emptyDir": {}} in pod_spec(doc)["volumes"]


def test_secrets_are_referenced_never_rendered() -> None:
    for args in ([], ["-f", str(CHART / "values-kind.yaml")]):
        docs = render(*args)
        assert not by_kind(docs, "Secret")
        for doc in docs:
            if doc["kind"] in {"Deployment", "Job", "StatefulSet"}:
                for c in containers(doc):
                    for e in c.get("env", []):
                        if e["name"] in {"DATABASE_URL", "OWNER_DATABASE_URL", "APP_ROLE_PASSWORD",
                                         "POSTGRES_PASSWORD"}:
                            assert "secretKeyRef" in e["valueFrom"], (doc["metadata"]["name"], e)


def test_kind_values() -> None:
    docs = render("-f", str(CHART / "values-kind.yaml"))
    postgres = by_kind(docs, "StatefulSet")["invoice-agent-postgres"]
    assert postgres["metadata"]["annotations"]["helm.sh/hook"] == "pre-install"
    assert int(postgres["metadata"]["annotations"]["helm.sh/hook-weight"]) < 0
    assert by_kind(docs, "Service")["invoice-agent-postgres"]["metadata"]["annotations"]["helm.sh/hook"] == "pre-install"

    job = by_kind(docs, "Job")["invoice-agent-setup"]
    master = containers(job)[-1]
    assert master["command"][-1] == "/master/master.json"
    assert {"name": "master-data", "configMap": {"name": "invoice-agent-master-data"}} in pod_spec(job)["volumes"]

    for doc in by_kind(docs, "Deployment").values():
        for c in containers(doc):
            assert c["imagePullPolicy"] == "Never"
            assert c["image"].endswith(":kind")
    assert "invoice-agent" in by_kind(docs, "Gateway")


def test_required_values_fail_loudly() -> None:
    result = subprocess.run(
        ["helm", "template", "x", str(CHART), "--set", "frontend.apiUrl="],
        capture_output=True, text=True,
    )
    assert result.returncode != 0 and "frontend.apiUrl is required" in result.stderr


if __name__ == "__main__":
    tests = [v for k, v in sorted(globals().items()) if k.startswith("test_")]
    for test in tests:
        test()
        print(f"PASS {test.__name__}")
    sys.exit(0)
