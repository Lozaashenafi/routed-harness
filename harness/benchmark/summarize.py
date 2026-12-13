#!/usr/bin/env python3
"""Build RESULTS.md from trial-level artifacts.

Source of truth:
  - <trial>/result.json      reward, cost, tokens, model, timestamps
  - <trial>/agent/decisions.jsonl   per-request routing trace
  - <trial>/verifier/report.json    per-test fail_to_pass / pass_to_pass

No API calls. Deterministic: running it twice gives the same file.

Usage:
  python3 harness/benchmark/summarize.py            # markdown to stdout
  python3 harness/benchmark/summarize.py --json     # machine-readable
"""

from __future__ import annotations

import json
import statistics
import sys
from datetime import datetime
from pathlib import Path

ROOT = Path(__file__).resolve().parents[2]
JOBS = ROOT / "jobs" / "official"

TASKS = [
    "nesquena__hermes-webui-330_interface",
    "pyinfra-dev__pyinfra-1679_interface",
    "copier-org__copier-2646",
    "olofk__fusesoc-776_interface",
    "sigma67__ytmusicapi-909_interface",
]
CONFIGS = ["A", "B", "Best"]


def parse_ts(value: str) -> datetime:
    return datetime.fromisoformat(value.replace("Z", "+00:00"))


def read_jsonl(path: Path) -> list[dict]:
    if not path.exists():
        return []
    out = []
    for line in path.read_text(encoding="utf-8", errors="replace").splitlines():
        line = line.strip()
        if not line:
            continue
        try:
            out.append(json.loads(line))
        except json.JSONDecodeError:
            continue
    return out


def find_trials(task: str, config: str) -> list[Path]:
    """Find trials for a config. `B2` is a rerun of config B."""
    task_dir = JOBS / task
    if not task_dir.is_dir():
        return []
    trials = []
    for cfg_dir in sorted(task_dir.iterdir()):
        if not cfg_dir.is_dir():
            continue
        if config == "Best" and cfg_dir.name != "Best":
            continue
        if config == "A" and cfg_dir.name != "A":
            continue
        if config == "B" and cfg_dir.name not in ("B", "B2"):
            continue
        for run_dir in sorted(cfg_dir.iterdir()):
            if not run_dir.is_dir():
                continue
            for result in sorted(run_dir.glob("*/result.json")):
                trials.append(result.parent)
    return trials


def percentile(values: list[float], p: float) -> float | None:
    """Nearest-rank percentile. No numpy dependency."""
    if not values:
        return None
    ordered = sorted(values)
    k = max(1, min(len(ordered), int(round(p / 100.0 * len(ordered)))))
    return ordered[k - 1]


def summarize_trial(trial_dir: Path) -> dict:
    result = json.loads((trial_dir / "result.json").read_text(encoding="utf-8"))
    decisions = read_jsonl(trial_dir / "agent" / "decisions.jsonl")
    report_path = trial_dir / "verifier" / "report.json"
    report = json.loads(report_path.read_text(encoding="utf-8")) if report_path.exists() else {}

    agent = result.get("agent_result") or {}
    n_input = agent.get("n_input_tokens") or 0
    n_cache = agent.get("n_cache_tokens") or 0
    n_output = agent.get("n_output_tokens") or 0
    cost = agent.get("cost_usd")

    # Token split as recorded by the router receipt (uncached / read / write).
    uncached = read_tokens = write_tokens = 0
    for line in read_jsonl(trial_dir / "agent" / "pi.txt"):
        pass  # pi.txt is a log, not JSONL; the receipt is parsed below instead
    pi_log = trial_dir / "agent" / "pi.txt"
    if pi_log.exists():
        for raw in pi_log.read_text(encoding="utf-8", errors="replace").splitlines():
            marker = "[router] receipt: "
            if marker in raw:
                try:
                    receipt = json.loads(raw.split(marker, 1)[1])
                except json.JSONDecodeError:
                    continue
                uncached = receipt.get("input", 0)
                read_tokens = receipt.get("cacheRead", 0)
                write_tokens = receipt.get("cacheWrite", 0)
                n_output = receipt.get("output", n_output)
                cost = receipt.get("cost", cost)

    prompt_total = uncached + read_tokens + write_tokens
    cache_hit = read_tokens / prompt_total if prompt_total else None

    # Latency: gap between consecutive decision timestamps. This includes the
    # provider call and the tool work that follows it, so it is a per-call
    # period, not pure provider latency. Rate-limit waits are subtracted in
    # the "active" column.
    stamps = [parse_ts(d["ts"]) for d in decisions if d.get("ts")]
    gaps = [round((b - a).total_seconds(), 3) for a, b in zip(stamps, stamps[1:])]
    waits = [d.get("rateLimitWaitMs", 0) or 0 for d in decisions[:-1]]
    active = [max(0.0, round(g - w / 1000.0, 3)) for g, w in zip(gaps, waits)]

    switches = sum(1 for d in decisions if d.get("changed"))
    models = sorted({d.get("final") for d in decisions if d.get("final")})

    f2p = report.get("fail_to_pass") or {}
    p2p = report.get("pass_to_pass") or {}
    f2p_pass = sum(1 for v in f2p.values() if str(v).upper() == "PASSED")
    p2p_pass = sum(1 for v in p2p.values() if str(v).upper() == "PASSED")

    start = parse_ts(result["started_at"]) if result.get("started_at") else None
    end = parse_ts(result["finished_at"]) if result.get("finished_at") else None
    exec_start = parse_ts(result["agent_execution"]["started_at"]) if result.get("agent_execution") else None
    exec_end = parse_ts(result["agent_execution"]["finished_at"]) if result.get("agent_execution") else None

    cfg_dir = trial_dir.parents[1].name
    config = "B" if cfg_dir == "B2" else cfg_dir
    return {
        "task": result.get("task_id", {}).get("name", trial_dir.parents[2].name),
        "config": config,
        "config_dir": cfg_dir,
        "run": trial_dir.parent.name,
        "trial": trial_dir.name,
        "models": models,
        "requests": len(decisions),
        "switches": switches,
        "reward": (result.get("verifier_result") or {}).get("rewards", {}).get("reward"),
        "valid": bool(result.get("reward_valid")),
        "exception": (result.get("exception_info") or {}).get("exception_type")
        if result.get("exception_info")
        else None,
        "cost_usd": cost,
        "tokens": {
            "prompt": prompt_total,
            "uncached": uncached,
            "cache_read": read_tokens,
            "cache_write": write_tokens,
            "output": n_output,
            "harbor_input": n_input,
            "harbor_cache": n_cache,
        },
        "cache_hit_rate": cache_hit,
        "wall_clock_s": round((end - start).total_seconds(), 1) if start and end else None,
        "agent_s": round((exec_end - exec_start).total_seconds(), 1) if exec_start and exec_end else None,
        "call_period_s": {
            "p50": percentile(gaps, 50),
            "p95": percentile(gaps, 95),
            "max": max(gaps) if gaps else None,
        },
        "active_call_period_s": {
            "p50": percentile(active, 50),
            "p95": percentile(active, 95),
            "mean": round(statistics.fmean(active), 3) if active else None,
        },
        "rate_wait_s": round(sum(waits) / 1000.0, 1),
        "f2p": {"passed": f2p_pass, "total": len(f2p)},
        "p2p": {"passed": p2p_pass, "total": len(p2p)},
        "failed_tests": sorted(k for k, v in {**f2p, **p2p}.items() if str(v).upper() != "PASSED"),
    }


def collect() -> dict:
    rows = []
    for task in TASKS:
        for config in CONFIGS:
            for trial in find_trials(task, config):
                rows.append(summarize_trial(trial))
    return {"tasks": TASKS, "configs": CONFIGS, "trials": rows}


def fmt(value, digits=3) -> str:
    if value is None:
        return "n/a"
    return f"{value:.{digits}f}"


def pct(value) -> str:
    return "n/a" if value is None else f"{value * 100:.1f}%"


def to_markdown(data: dict) -> str:
    rows = data["trials"]
    valid = [r for r in rows if r["valid"] and r["reward"] is not None]
    attempted = [r for r in rows if r["reward"] is not None or r["exception"]]
    by_config = {(r["task"], r["config"]) for r in valid}
    total_cost = sum(r["cost_usd"] or 0 for r in valid)
    passes = [r for r in valid if r["reward"] == 1.0]
    p2p_fail = [r for r in valid if r["p2p"]["passed"] < r["p2p"]["total"]]

    lines: list[str] = []
    lines.append("# RESULTS")
    lines.append("")
    lines.append("Generated by `harness/benchmark/summarize.py` from trial-level artifacts.")
    lines.append("Do not edit the tables by hand; rerun the script.")
    lines.append("")
    lines.append("Official held-out benchmark: 5 tasks x 3 configs = 15 planned configurations.")
    lines.append("Costs are local price-table estimates from Pi session logs, not provider")
    lines.append("invoices. `result.json` under each trial directory is the source of truth.")
    lines.append("")
    lines.append("Column notes:")
    lines.append("")
    lines.append("- `requests` / `switches`: number of routed calls and number of calls whose")
    lines.append("  final model differed from the previous model (`changed` in the trace).")
    lines.append("- `cache hit`: cache-read tokens / (uncached + cache read + cache write).")
    lines.append("- `call p50/p95`: seconds between consecutive routing decisions. This is a")
    lines.append("  per-call period (provider call plus tool work), not pure provider latency.")
    lines.append("- `wall`: trial start to finish, including setup and verifier.")
    lines.append("- `f2p` / `p2p`: tests passed / tests required, from `verifier/report.json`.")
    lines.append("")
    lines.append("## Trial-level results")
    lines.append("")
    header = (
        "| Task | Config | Run | Model(s) | Req | Switch | Reward | f2p | p2p | "
        "Cache hit | Cached READ | Cost (USD) | Call p50/p95 (s) | Wall (s) |"
    )
    lines.append(header)
    lines.append("|---|---|---|---|---:|---:|---:|---:|---:|---:|---:|---:|---|---:|")
    for r in rows:
        model_text = ", ".join(m.split("/")[-1] for m in r["models"]) or "n/a"
        reward = fmt(r["reward"], 1) if r["reward"] is not None else "n/a"
        lines.append(
            f"| {r['task']} | {r['config'] + (' (rerun)' if r['config_dir'] == 'B2' else '')} | {r['run']} | {model_text} | {r['requests']} | "
            f"{r['switches']} | {reward} | {r['f2p']['passed']}/{r['f2p']['total']} | "
            f"{r['p2p']['passed']}/{r['p2p']['total']} | {pct(r['cache_hit_rate'])} | "
            f"{r['tokens']['cache_read']} | {fmt(r['cost_usd'], 9)} | "
            f"{fmt(r['call_period_s']['p50'], 2)}/{fmt(r['call_period_s']['p95'], 2)} | "
            f"{fmt(r['wall_clock_s'], 0)} |"
        )
    lines.append("")
    failed = [r for r in rows if r not in valid]
    if failed:
        lines.append("## Trials without a valid result")
        lines.append("")
        lines.append("| Task | Config | Run | Exception | Requests | Wall (s) |")
        lines.append("|---|---|---|---|---:|---:|")
        for r in failed:
            lines.append(
                f"| {r['task']} | {r['config_dir']} | {r['run']} | "
                f"{r['exception'] or 'no usable reward'} | {r['requests']} | "
                f"{fmt(r['wall_clock_s'], 0)} |"
            )
        lines.append("")
    lines.append("## Per-task breakdown")
    lines.append("")
    lines.append("| Task | A reward | A p2p | B reward | B p2p | Best reward | Best p2p | Best switches |")
    lines.append("|---|---:|---:|---:|---:|---:|---:|---:|")
    for task in data["tasks"]:
        def cell(config: str, field: str) -> str:
            matches = [r for r in valid if r["task"] == task and r["config"] == config]
            if not matches:
                return "missing"
            best = matches[-1]
            if field == "reward":
                return fmt(best["reward"], 1)
            if field == "p2p":
                return f"{best['p2p']['passed']}/{best['p2p']['total']}"
            if field == "switch":
                return str(best["switches"])
            return "n/a"

        lines.append(
            f"| {task} | {cell('A', 'reward')} | {cell('A', 'p2p')} | {cell('B', 'reward')} | "
            f"{cell('B', 'p2p')} | {cell('Best', 'reward')} | {cell('Best', 'p2p')} | "
            f"{cell('Best', 'switch')} |"
        )
    lines.append("")
    lines.append("## Failed tests")
    lines.append("")
    if p2p_fail:
        for r in p2p_fail:
            lines.append(
                f"- {r['task']} {r['config']} {r['run']}: pass-to-pass regression, "
                f"{r['p2p']['passed']}/{r['p2p']['total']} passed."
            )
    else:
        lines.append("- No pass-to-pass regression in any valid run.")
    for r in valid:
        if r["failed_tests"]:
            shown = ", ".join(f"`{t.split('::')[-1]}`" for t in r["failed_tests"][:6])
            lines.append(f"- {r['task']} {r['config']} {r['run']}: {shown}")
    lines.append("")
    lines.append("## Totals")
    lines.append("")
    lines.append(f"- Valid trial-level runs: {len(valid)} of {len(attempted)} attempted trials.")
    lines.append(f"- Configurations with at least one valid result: {len(by_config)} of 15.")
    lines.append(f"- Total estimated cost (valid runs): {total_cost:.6f} USD.")
    lines.append(f"- Runs with reward 1.0: {len(passes)}.")
    if passes:
        lines.append(
            "- Passing runs: "
            + "; ".join(f"{r['task']} {r['config']} ({r['run']})" for r in passes)
            + "."
        )
    missing = [
        f"{task} {config}"
        for task in data["tasks"]
        for config in data["configs"]
        if (task, config) not in by_config
    ]
    lines.append(
        "- Configurations still missing a valid result: "
        + (", ".join(missing) if missing else "none")
        + "."
    )
    lines.append(
        "- Benchmark complete: " + ("yes" if not missing else f"no ({len(missing)} missing)") + "."
    )
    lines.append("")
    return "\n".join(lines)


if __name__ == "__main__":
    data = collect()
    if "--json" in sys.argv:
        print(json.dumps(data, indent=2))
    else:
        print(to_markdown(data))
