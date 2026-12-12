import asyncio
import os
import shutil
import tempfile
from pathlib import Path

from harbor.agents.installed.base import NetworkConnectionError
from harbor.agents.installed.pi import Pi

# The Pi install downloads Node 22 from nodejs.org inside the task container.
# Those downloads sometimes reset mid-transfer. Retry the install a few times
# so a flaky link does not end the trial.
INSTALL_ATTEMPTS = 3
INSTALL_RETRY_SLEEP_SEC = 20

# Never upload secrets or heavy build output into the task container.
# node_modules stays: the policy loader imports the `yaml` package at load time.
# traces is excluded so a run can never inherit decisions.jsonl from the host.
UPLOAD_EXCLUDE = shutil.ignore_patterns(
    ".env",
    ".git",
    "jobs",
    "runs",
    "traces",
    "__pycache__",
    ".venv",
)


class RoutedPi(Pi):
    """Pi subclass that uploads the Copperline router plugin and auto-loads it."""

    async def install(self, environment) -> None:
        last_error = None
        for attempt in range(1, INSTALL_ATTEMPTS + 1):
            try:
                await super().install(environment)
                return
            except NetworkConnectionError as exc:
                last_error = exc
                if attempt == INSTALL_ATTEMPTS:
                    raise
                await asyncio.sleep(INSTALL_RETRY_SLEEP_SEC)
        if last_error is not None:
            raise last_error

    async def run(self, instruction, environment, context):
        repo_root = os.environ.get("COPPERLINE_REPO_ROOT")
        if not repo_root:
            raise RuntimeError("COPPERLINE_REPO_ROOT must point to the repo")
        repo_root = str(Path(repo_root).resolve())

        with tempfile.TemporaryDirectory(prefix="copperline-upload-") as staging:
            staged = Path(staging) / "copperline"
            shutil.copytree(repo_root, staged, ignore=UPLOAD_EXCLUDE)
            await environment.upload_dir(staged, "/tmp/copperline")

        # Production policy by default. A test run can point at a separate,
        # clearly named policy file (for example harness/harbor-injection/).
        policy_rel = os.environ.get("COPPERLINE_POLICY_REL", "policy/route-policy.yaml")
        policy_in_container = f"/tmp/copperline/{policy_rel}"
        trace_in_container = "/tmp/copperline/traces/decisions.jsonl"
        patch_script = (
            "python3 - <<'PY'\n"
            "import pathlib\n"
            "p = pathlib.Path('/tmp/copperline/plugin/router.ts')\n"
            "s = p.read_text()\n"
            "s = s.replace('process.env.ROUTE_POLICY_PATH ?? \"policy/route-policy.yaml\"', "
            f"'process.env.ROUTE_POLICY_PATH ?? \"{policy_in_container}\"')\n"
            "s = s.replace('process.env.ROUTE_TRACE_PATH ?? join(\"traces\", \"decisions.jsonl\")', "
            f"'process.env.ROUTE_TRACE_PATH ?? \"{trace_in_container}\"')\n"
            "p.write_text(s)\n"
            "PY\n"
        )
        await self.exec_as_agent(environment, command=patch_script)

        # A run-specific trace file: remove any stale file before the agent runs.
        # The upload already excludes traces; this is a second guard.
        await self.exec_as_agent(
            environment,
            command=(
                "rm -f /tmp/copperline/traces/decisions.jsonl && "
                "test ! -e /tmp/copperline/traces/decisions.jsonl && echo TRACE_CLEAN"
            ),
        )

        # Provider rate-limit state is shared across consecutive Harbor runs.
        # The host file is copied in before the run and copied back afterwards.
        rate_state_rel = os.environ.get(
            "COPPERLINE_RATE_STATE", "runs/ratelimit/gemini.json"
        )
        host_rate_state = Path(rate_state_rel)
        if not host_rate_state.is_absolute():
            host_rate_state = Path(repo_root) / host_rate_state
        rate_state_in_container = "/tmp/copperline/runs/ratelimit/gemini.json"
        await self.exec_as_agent(
            environment,
            command="mkdir -p /tmp/copperline/runs/ratelimit",
        )
        if host_rate_state.exists():
            try:
                await environment.upload_file(
                    host_rate_state, rate_state_in_container
                )
            except Exception as exc:
                print(f"[routed_pi] rate state upload failed: {exc}")

        await self.exec_as_agent(
            environment,
            command=(
                "mkdir -p /root/.pi/agent/extensions "
                "/tmp/harbor-pi-agent/extensions 2>/dev/null; "
                "ln -sf /tmp/copperline/plugin/router.ts "
                "/root/.pi/agent/extensions/copperline.ts; "
                "ln -sf /tmp/copperline/plugin/router.ts "
                "/tmp/harbor-pi-agent/extensions/copperline.ts"
            ),
        )

        extra = dict(self._extra_env or {})
        extra.update(
            {
                "ROUTE_POLICY_PATH": policy_in_container,
                "ROUTE_TRACE_PATH": trace_in_container,
                "ROUTE_RATE_STATE_PATH": rate_state_in_container,
                "ROUTE_RATE_LIMIT_RPM": os.environ.get("ROUTE_RATE_LIMIT_RPM", "12"),
                "ROUTE_ENGINE": os.environ.get("ROUTE_ENGINE", "rule"),
            }
        )
        self._extra_env = extra

        await self.exec_as_agent(
            environment,
            command=(
                'if [ -n "${ANTHROPIC_API_KEY:-}" ]; then echo ANTHROPIC_KEY_PRESENT; else echo ANTHROPIC_KEY_MISSING; fi; '
                'if [ -n "${GEMINI_API_KEY:-}" ]; then echo GEMINI_KEY_PRESENT; else echo GEMINI_KEY_MISSING; fi'
            ),
        )

        try:
            await super().run(instruction, environment, context)
        finally:
            try:
                await environment.download_file(
                    "/tmp/copperline/traces/decisions.jsonl",
                    self.logs_dir / "decisions.jsonl",
                )
            except Exception:
                pass
            try:
                host_rate_state.parent.mkdir(parents=True, exist_ok=True)
                await environment.download_file(
                    rate_state_in_container, host_rate_state
                )
            except Exception as exc:
                print(f"[routed_pi] rate state download failed: {exc}")
