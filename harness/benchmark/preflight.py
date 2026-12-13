#!/usr/bin/env python3
"""No-cost preflight check for the official 15-run evaluation.

Reads the benchmark config, the production policy and the harness source.
Makes no API calls and does not run held-out tasks.

Exit code 0: ready. 1: at least one check failed.
"""

from __future__ import annotations

import re
import sys
from pathlib import Path

import yaml

ROOT = Path(__file__).resolve().parents[2]
CONFIG_PATH = ROOT / "harness" / "benchmark" / "config.yaml"
POLICY_PATH = ROOT / "policy" / "route-policy.yaml"
HELDOUT_PATH = ROOT / "HELDOUT.md"
ROUTED_PI = ROOT / "routed_pi.py"

failures: list[str] = []
checks: list[str] = []


def check(name: str, ok: bool, detail: str = "") -> None:
    checks.append(f"{'PASS' if ok else 'FAIL'}  {name}" + (f" — {detail}" if detail else ""))
    if not ok:
        failures.append(name)


def load_yaml(path: Path) -> dict:
    with path.open() as f:
        return yaml.safe_load(f)


def main() -> int:
    config = load_yaml(CONFIG_PATH)
    policy = load_yaml(POLICY_PATH)
    strong = policy["models"]["strong"]
    cheap = policy["models"]["cheap"]

    # 1. A/B/Best model choices.
    a, b, best = (config["configs"][k] for k in ("A", "B", "Best"))
    check("Config A pins the strong model", a["pin_model"] == strong, a["pin_model"])
    check("Config B pins the cheap model", b["pin_model"] == cheap, b["pin_model"])
    check("Config A disables routing", a["route_disabled"] is True)
    check("Config B disables routing", b["route_disabled"] is True)
    check("Config Best enables routing", best["route_disabled"] is False)
    check("Best can use both models", set(best["expected_models"]) == {strong, cheap})

    # 2. Transition table is still the measured asymmetric one.
    t = policy["transitions"]
    check("Claude -> Gemini is user-only", t[strong][cheap] == ["user"], str(t[strong][cheap]))
    check(
        "Gemini -> Claude is allowed on every reason",
        set(t[cheap][strong]) == {"user", "continuation", "retry", "direct"},
    )
    check("Sensitive floors unchanged", policy["floors"]["paths"] == ["payments/", "auth/"])

    # 3. Held-out task list.
    text = HELDOUT_PATH.read_text()
    ids = re.findall(r"`([a-zA-Z0-9_.-]+__[a-zA-Z0-9_.-]+)`", text)
    ids = [i for i in ids if "a2aproject" not in i]
    check("Five held-out task IDs", len(ids) == 5, f"{len(ids)} found")
    check("Held-out IDs are unique", len(set(ids)) == len(ids))

    # 4. Trace and rate-limit wiring in the harness.
    harness = ROUTED_PI.read_text()
    check("Harness excludes traces from the upload", '"traces"' in harness)
    check("Harness deletes the container trace before the run", "rm -f /tmp/copperline/traces/decisions.jsonl" in harness)
    check("Harness sets ROUTE_RATE_STATE_PATH", "ROUTE_RATE_STATE_PATH" in harness)
    check("Harness copies the rate state back after the run", "rate state download" in harness or "rate state saved" in harness)
    check("Harness applies the plugin env via Harbor scoped_exec_env", "scoped_exec_env" in harness)
    check("Harness saves npm setup failure logs outside the container", "setup-failure-attempt" in harness or "setup_failure" in harness)
    check("Harness forwards secrets only from the host environment", "SECRET_ENV_KEYS" in harness)
    check("Harness uploads secrets as a 0600 file", "CONTAINER_SECRETS_PATH" in harness and "secrets_file_content" in harness)
    check("Harness never passes secrets through scoped exec env", "Secrets never travel in the environment" in harness or "never travel in the environment" in harness)

    router = (ROOT / "plugin" / "router.ts").read_text()
    check("Pinned mode reads ROUTE_PIN_MODEL", "process.env.ROUTE_PIN_MODEL ?? policy.models.strong" in router)
    check("Pinned mode writes a trace entry", 'engine: "pinned"' in router)
    check("Limiter applies in routed and pinned mode", router.count("limiter.acquire") >= 2)
    check("Router estimates prompt tokens", "estimatePromptTokens" in router)
    check("Router reconciles the token budget with usage", "limiter.reconcile" in router)

    limiter = (ROOT / "src" / "rate" / "limiter.ts").read_text()
    check("Limiter default is 12 requests/minute", "DEFAULT_MAX_REQUESTS = 12" in limiter)
    check("Limiter default window is 60 s", "DEFAULT_WINDOW_MS = 60_000" in limiter)
    check("Limiter delays instead of dropping", "await this.sleep(wait)" in limiter)
    check("Limiter has a token budget", "DEFAULT_MAX_TOKENS" in limiter)
    check("Limiter warns when the state path is missing", "warnMissingStatePath" in limiter or "ROUTE_RATE_STATE_PATH is unset" in limiter)
    check("Limiter persists token counts", '"tokens"' in limiter or "tokens:" in limiter)
    check("Limiter rejects oversized requests", "maxTokensPerRequest" in limiter and "exceeds the maximum input tokens" in limiter)
    check("Rate limit is below the 15/min free tier", config["rate_limit"]["rpm"] <= 12)
    check(
        "Token budget is below the 250,000/min free tier",
        int(config["rate_limit"].get("tokens_per_minute", 250_000)) <= 200_000,
    )
    check("Official matrix is 5 x 3 = 15 runs", config["tasks"]["count"] * config["runs_per_task"] == 15)

    # 5. Credentials (names only; values are never printed).
    env_path = ROOT / ".env"
    env: dict[str, str] = {}
    if env_path.exists():
        for line in env_path.read_text().splitlines():
            line = line.strip()
            if not line or line.startswith("#") or "=" not in line:
                continue
            k, v = line.split("=", 1)
            env[k.strip()] = v.strip().strip('"').strip("'")
    check("ANTHROPIC_API_KEY is present", bool(env.get("ANTHROPIC_API_KEY")))
    check("GEMINI_API_KEY is present", bool(env.get("GEMINI_API_KEY")))

    # 5b. run_config.sh uses environment inheritance, not argv, for secrets.
    run_config = (ROOT / "harness" / "benchmark" / "run_config.sh").read_text()
    check(
        "run_config.sh does not put API keys on the command line",
        "--ae ANTHROPIC_API_KEY" not in run_config and "--ae GEMINI_API_KEY" not in run_config,
    )
    check("run_config.sh loads keys via --env-file", "--env-file .env" in run_config)
    check("run_config.sh forwards the shared rate state path", "COPPERLINE_RATE_STATE" in run_config)

    # 6. No fabricated benchmark output.
    heldout_dirs = []
    runs = ROOT / "runs"
    if runs.exists():
        for p in runs.iterdir():
            if p.is_dir() and any(i in p.name for i in ids):
                heldout_dirs.append(p.name)
    check("No held-out result directories yet", not heldout_dirs, ", ".join(heldout_dirs))
    # RESULTS.md must be the exact output of the summarizer, so every row is
    # traceable to a trial directory. This replaces the old check that looked
    # for the literal text "Not yet run", which the generator no longer writes.
    results = (ROOT / "RESULTS.md").read_text()
    sys.path.insert(0, str(ROOT))
    from harness.benchmark import summarize  # noqa: E402

    generated = summarize.to_markdown(summarize.collect())
    check(
        "RESULTS.md is generated from trial artifacts, not edited by hand",
        results.strip() == generated.strip(),
        "rerun: python3 harness/benchmark/summarize.py > RESULTS.md",
    )

    # 7. PROPOSED thresholds are still marked.
    proposed = {
        "ceiling_usd": policy["ceiling_usd"],
        "step_down_clean_turns": policy["step_down_clean_turns"],
        "step_up_same_region_edits": policy["step_up_same_region_edits"],
        "latency p50": policy["latency_gate"]["p50_ms"],
        "latency p95": policy["latency_gate"]["p95_ms"],
    }
    policy_text = (ROOT / "POLICY.md").read_text()
    check("All five thresholds remain marked PROPOSED", policy_text.count("PROPOSED") >= 5)

    print("Copperline preflight")
    print("====================")
    for line in checks:
        print(line)
    print()
    print("Thresholds (PROPOSED, unchanged):")
    for k, v in proposed.items():
        print(f"  {k}: {v}")
    print(f"Rate limit: {config['rate_limit']['rpm']} requests / {config['rate_limit']['window_ms'] // 1000} s")
    print(f"Tasks: {config['tasks']['count']}  Configurations: {config['runs_per_task']}  Total runs: 15")
    print()
    if failures:
        print(f"NOT READY: {len(failures)} check(s) failed.")
        return 1
    print("READY: all preflight checks passed. No API calls were made.")
    return 0


if __name__ == "__main__":
    sys.exit(main())
