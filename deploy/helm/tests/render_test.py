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


def all_pods(docs: list[dict]) -> list[tuple[str, dict]]:
    """(name, pod spec) for every workload and pod the chart renders, hooks and tests included."""
    pods = []
    for d in docs:
        if d["kind"] in {"Deployment", "StatefulSet", "Job"}:
            pods.append((d["metadata"]["name"], pod_spec(d)))
        elif d["kind"] == "CronJob":
            pods.append((d["metadata"]["name"], d["spec"]["jobTemplate"]["spec"]["template"]["spec"]))
        elif d["kind"] == "Pod":
            pods.append((d["metadata"]["name"], d["spec"]))
    return pods


def test_every_pod_is_hardened() -> None:
    for args in ([], ["-f", str(CHART / "values-kind.yaml")]):
        pods = all_pods(render(*args))
        assert len(pods) >= 8
        for name, spec in pods:
            assert spec["automountServiceAccountToken"] is False, name
            assert spec["securityContext"]["runAsNonRoot"] is True, name
            assert spec["securityContext"]["seccompProfile"] == {"type": "RuntimeDefault"}, name
            for c in spec.get("initContainers", []) + spec["containers"]:
                sc = c["securityContext"]
                assert sc["allowPrivilegeEscalation"] is False, (name, c["name"])
                assert sc["readOnlyRootFilesystem"] is True, (name, c["name"])
                assert sc["capabilities"] == {"drop": ["ALL"]}, (name, c["name"])
                for kind in ("requests", "limits"):
                    assert {"cpu", "memory"} <= set(c["resources"][kind]), (name, c["name"], kind)
                mounts = {m["mountPath"] for m in c.get("volumeMounts", [])}
                assert "/tmp" in mounts, (name, c["name"])


def test_postgres_runs_as_its_own_user() -> None:
    docs = render("-f", str(CHART / "values-kind.yaml"))
    spec = pod_spec(by_kind(docs, "StatefulSet")["invoice-agent-postgres"])
    assert spec["securityContext"]["runAsUser"] == 999
    assert spec["securityContext"]["fsGroup"] == 999


def test_pdbs_and_spread() -> None:
    docs = render()
    pdbs = by_kind(docs, "PodDisruptionBudget")
    assert set(pdbs) == {"invoice-agent-api", "invoice-agent-worker"}
    deployments = by_kind(docs, "Deployment")
    for component in ("api", "worker"):
        assert deployments[f"invoice-agent-{component}"]["spec"]["replicas"] > pdbs[f"invoice-agent-{component}"]["spec"]["minAvailable"]
        assert "podAntiAffinity" in pod_spec(deployments[f"invoice-agent-{component}"])["affinity"]


def components_of(selector: dict) -> set[str]:
    if "matchLabels" in selector and "app.kubernetes.io/component" in selector["matchLabels"]:
        return {selector["matchLabels"]["app.kubernetes.io/component"]}
    for expr in selector.get("matchExpressions", []):
        if expr["key"] == "app.kubernetes.io/component":
            return set(expr["values"])
    return {"*"}


def test_network_policies() -> None:
    kind = by_kind(render("-f", str(CHART / "values-kind.yaml")), "NetworkPolicy")
    deny = kind["invoice-agent-default-deny"]["spec"]
    assert deny["policyTypes"] == ["Ingress", "Egress"] and "ingress" not in deny and "egress" not in deny
    assert components_of(deny["podSelector"]) == {"*"}

    # Only api, worker and setup reach postgres, on 5432.
    pg = kind["invoice-agent-postgres-ingress"]["spec"]
    assert components_of(pg["podSelector"]) == {"postgres"}
    assert components_of(pg["ingress"][0]["from"][0]["podSelector"]) == {"api", "worker", "setup", "eval-llm"}
    assert pg["ingress"][0]["ports"] == [{"protocol": "TCP", "port": 5432}]

    # HTTPS out only for api and worker, never to private ranges; the frontend gets no egress.
    https = kind["invoice-agent-https-egress"]["spec"]
    assert components_of(https["podSelector"]) == {"api", "worker", "eval-llm"}
    block = https["egress"][0]["to"][0]["ipBlock"]
    assert block["cidr"] == "0.0.0.0/0" and "10.0.0.0/8" in block["except"]
    assert https["egress"][0]["ports"] == [{"protocol": "TCP", "port": 443}]
    for name, policy in kind.items():
        if "Egress" in policy["spec"]["policyTypes"] and policy["spec"].get("egress"):
            assert "frontend" not in components_of(policy["spec"]["podSelector"]) or name.endswith("-dns"), name

    # api and frontend accept traffic only from the Gateway's namespace and the helm test.
    for component, port in (("api", 8000), ("frontend", 8080)):
        rule = kind[f"invoice-agent-{component}-ingress"]["spec"]["ingress"][0]
        assert rule["ports"] == [{"protocol": "TCP", "port": port}]
        sources = rule["from"]
        assert sources[0]["namespaceSelector"]["matchLabels"] == {"kubernetes.io/metadata.name": "envoy-gateway-system"}
        assert components_of(sources[1]["podSelector"]) == {"test"}

    # External database: no postgres policy, egress to its port on public addresses instead.
    external = by_kind(render(), "NetworkPolicy")
    assert "invoice-agent-postgres-ingress" not in external
    db = external["invoice-agent-database-egress"]["spec"]["egress"][0]
    assert db["ports"] == [{"protocol": "TCP", "port": 5432}] and "ipBlock" in db["to"][0]

    assert not by_kind(render("--set", "networkPolicy.enabled=false"), "NetworkPolicy")


def test_eval_cronjobs() -> None:
    docs = render()
    crons = by_kind(docs, "CronJob")
    assert set(crons) == {f"invoice-agent-eval-layer{n}" for n in (1, 2, 3)}
    for name, cron in crons.items():
        spec = cron["spec"]
        assert spec["concurrencyPolicy"] == "Forbid", name
        assert spec["successfulJobsHistoryLimit"] == spec["failedJobsHistoryLimit"] == 3, name
        job = spec["jobTemplate"]["spec"]
        assert job["backoffLimit"] == 0 and job["activeDeadlineSeconds"] > 0, name
        container = job["template"]["spec"]["containers"][0]
        assert container["image"] == "ghcr.io/alessiogarifo92/invoice-agent-eval:main", name
        assert "--seed-dir" in container["command"], name

    layer1, layer2, layer3 = (crons[f"invoice-agent-eval-layer{n}"]["spec"] for n in (1, 2, 3))
    # Layer 1 is nightly and offline: no keys, no database, DNS-only network.
    assert layer1["suspend"] is False
    l1 = layer1["jobTemplate"]["spec"]["template"]
    assert l1["metadata"]["labels"]["app.kubernetes.io/component"] == "eval-offline"
    assert "env" not in l1["spec"]["containers"][0] and "envFrom" not in l1["spec"]["containers"][0]
    # Layers 2 and 3 spend LLM quota: suspended, never on the fallback provider.
    for layer in (layer2, layer3):
        assert layer["suspend"] is True
        tpl = layer["jobTemplate"]["spec"]["template"]
        assert tpl["metadata"]["labels"]["app.kubernetes.io/component"] == "eval-llm"
        env = {e["name"]: e for e in tpl["spec"]["containers"][0]["env"]}
        assert env["LLM_FALLBACK_PROVIDER"]["value"] == "none"
    l3_env = {e["name"]: e for e in layer3["jobTemplate"]["spec"]["template"]["spec"]["containers"][0]["env"]}
    assert l3_env["EVAL_ADMIN_DATABASE_URL"]["valueFrom"]["secretKeyRef"]["optional"] is True

    assert not by_kind(render("--set", "evals.enabled=false"), "CronJob")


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
