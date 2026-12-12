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

# Paths inside the task container. The plugin reads these through the
# environment, which Harbor applies with `scoped_exec_env` (see run()).
CONTAINER_ROOT = "/tmp/copperline"
CONTAINER_POLICY_REL = "policy/route-policy.yaml"
CONTAINER_TRACE_PATH = f"{CONTAINER_ROOT}/traces/decisions.jsonl"
CONTAINER_RATE_STATE_PATH = f"{CONTAINER_ROOT}/runs/ratelimit/gemini.json"
CONTAINER_SECRETS_PATH = f"{CONTAINER_ROOT}/secrets/agent.env"

# Host environment variables that the router needs inside the container.
# Secrets are inherited from the host environment. They are never written into
# a command line, so they do not appear in `ps` output for `harbor run`.
ROUTER_ENV_KEYS = (
    "ROUTE_ENGINE",
    "ROUTE_DISABLED",
    "ROUTE_PIN_MODEL",
    "ROUTE_RATE_LIMIT_RPM",
    "ROUTE_RATE_WINDOW_MS",
    "ROUTE_RATE_TOKEN_BUDGET",
    "ROUTE_RATE_TOKEN_WINDOW_MS",
)
SECRET_ENV_KEYS = ("ANTHROPIC_API_KEY", "GEMINI_API_KEY")

# Defaults keep a hand-run trial safe when the shell does not set them.
ROUTER_ENV_DEFAULTS = {
    "ROUTE_ENGINE": "rule",
    "ROUTE_RATE_LIMIT_RPM": "12",
    "ROUTE_RATE_WINDOW_MS": "60000",
    # 80% of the Gemini free-tier limit of 250,000 input tokens per minute.
    "ROUTE_RATE_TOKEN_BUDGET": "200000",
    "ROUTE_RATE_TOKEN_WINDOW_MS": "60000",
}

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


def policy_path_in_container(policy_rel: str) -> str:
    """Absolute container path for the policy file used by this run."""
    return f"{CONTAINER_ROOT}/{policy_rel.lstrip('/')}"


def plugin_env(
    environ: dict[str, str],
    policy_in_container: str,
    *,
    rate_state_in_container: str = CONTAINER_RATE_STATE_PATH,
) -> dict[str, str]:
    """Build the container environment for the router plugin.

    Values come from the host environment (Harbor inherits them) or from the
    defaults above. Nothing here is passed as a command-line argument.
    """
    env: dict[str, str] = {
        "ROUTE_POLICY_PATH": policy_in_container,
        "ROUTE_TRACE_PATH": CONTAINER_TRACE_PATH,
        "ROUTE_RATE_STATE_PATH": rate_state_in_container,
        "ROUTE_SECRETS_PATH": CONTAINER_SECRETS_PATH,
    }
    for key in ROUTER_ENV_KEYS:
        value = environ.get(key)
        if value is None or value == "":
            value = ROUTER_ENV_DEFAULTS.get(key)
        if value is not None and value != "":
            env[key] = value
    # Secrets never travel in the environment: they are uploaded as a 0600 file.
    return env


def host_rate_state_path(repo_root: str | Path, rate_state_rel: str) -> Path:
    """Resolve the shared host rate-state file that survives between runs."""
    path = Path(rate_state_rel)
    if not path.is_absolute():
        path = Path(repo_root) / path
    return path


def secrets_file_content(environ: dict[str, str]) -> str:
    """Build the 0600 secrets file body from the host environment.

    Only the two provider keys are written, and only when they are present.
    The body never appears in a command line or a process listing.
    """
    lines = []
    for key in SECRET_ENV_KEYS:
        value = environ.get(key)
        if value:
            lines.append(f"{key}={value}")
    return "\n".join(lines) + ("\n" if lines else "")


def setup_failure_snapshot_command() -> str:
    """Shell script that prints everything needed to debug a failed install."""
    return (
        "echo '=== install environment ==='; "
        "id; uname -a; "
        "node --version 2>&1 || echo 'node: missing'; "
        "npm --version 2>&1 || echo 'npm: missing'; "
        "pi --version 2>&1 || echo 'pi: missing'; "
        "echo '=== npm logs ==='; "
        "ls -la /root/.npm/_logs 2>&1 || echo 'no /root/.npm/_logs'; "
        "for f in /root/.npm/_logs/*.log; do "
        '[ -f "$f" ] || continue; echo "--- $f ---"; '
        'tail -c 200000 "$f"; done; '
        "echo '=== nvm ==='; "
        "ls -la /root/.nvm/versions/node 2>&1 || echo 'no nvm node version'; "
        "echo '=== end of snapshot ==='"
    )


class RoutedPi(Pi):
    """Pi subclass that uploads the Copperline router plugin and auto-loads it."""

    async def install(self, environment) -> None:
        # Prefer the prebuilt Copperline image when it is mounted into the
        # task container. This removes the network-dependent nvm/npm install
        # that was failing during setup.
        try:
            probe = await self.exec_as_agent(
                environment,
                command=(
                    "if [ -x /opt/copperline-pi/bin/pi ]; then echo PREBUILT_OK; "
                    "else echo PREBUILT_NO; fi"
                ),
            )
        except Exception:  # noqa: BLE001 - fall back to the normal install
            probe = None
        if probe is not None and "PREBUILT_OK" in (probe.stdout or ""):
            await self.exec_as_agent(
                environment,
                command=(
                    "mkdir -p /root/.nvm && "
                    "cat > /root/.nvm/nvm.sh <<'EOF'\n"
                    "export PATH=\"/opt/copperline-pi/bin:$PATH\"\n"
                    "nvm() { :; }\n"
                    "EOF\n"
                    "chmod 755 /root/.nvm/nvm.sh && "
                    ". /root/.nvm/nvm.sh && node --version && npm --version && pi --version"
                ),
            )
            print("[routed_pi] using prebuilt Copperline Pi image")
            return

        last_error = None
        for attempt in range(1, INSTALL_ATTEMPTS + 1):
            try:
                await super().install(environment)
                return
            except Exception as exc:  # noqa: BLE001 - capture every failure's logs
                last_error = exc
                await self._save_setup_failure(environment, attempt, exc)
                if attempt == INSTALL_ATTEMPTS:
                    raise
                await asyncio.sleep(INSTALL_RETRY_SLEEP_SEC)
        if last_error is not None:
            raise last_error

    async def _save_setup_failure(self, environment, attempt: int, error: Exception) -> None:
        """Copy the container install logs to the host before the run ends.

        The container is deleted after a failed setup, so an unread npm log is
        lost evidence. Never raise from here: the install error is the real one.
        """
        try:
            logs_dir = Path(self.logs_dir)
            logs_dir.mkdir(parents=True, exist_ok=True)
            target = logs_dir / f"setup-failure-attempt-{attempt}.log"
            header = f"install attempt {attempt} failed: {type(error).__name__}: {error}\n"
            body = ""
            try:
                result = await self.exec_as_agent(
                    environment, command=setup_failure_snapshot_command()
                )
                body = result.stdout or ""
                if result.stderr:
                    body += "\n=== stderr ===\n" + result.stderr
            except Exception as snap_exc:  # noqa: BLE001 - evidence, never fatal
                body = f"could not collect container logs: {snap_exc}\n"
            target.write_text(header + body, encoding="utf-8")
            # Also write a copy next to the trial log so it survives even if
            # logs_dir is unavailable.
            try:
                alt = Path(self.logs_dir).parent / "setup-failure-attempt.txt"
                alt.write_text(header + body, encoding="utf-8")
            except Exception:  # noqa: BLE001
                pass
        except Exception as exc:  # noqa: BLE001 - never mask the install error
            print(f"[routed_pi] could not save setup failure log: {exc}")

    async def run(self, instruction, environment, context):
        repo_root = os.environ.get("COPPERLINE_REPO_ROOT")
        if not repo_root:
            raise RuntimeError("COPPERLINE_REPO_ROOT must point to the repo")
        repo_root = str(Path(repo_root).resolve())

        with tempfile.TemporaryDirectory(prefix="copperline-upload-") as staging:
            staged = Path(staging) / "copperline"
            shutil.copytree(repo_root, staged, ignore=UPLOAD_EXCLUDE)
            await environment.upload_dir(staged, CONTAINER_ROOT)

        # Production policy by default. A test run can point at a separate,
        # clearly named policy file (for example harness/harbor-injection/).
        policy_rel = os.environ.get("COPPERLINE_POLICY_REL", CONTAINER_POLICY_REL)
        policy_in_container = policy_path_in_container(policy_rel)
        patch_script = (
            "python3 - <<'PY'\n"
            "import pathlib\n"
            "p = pathlib.Path('/tmp/copperline/plugin/router.ts')\n"
            "s = p.read_text()\n"
            "s = s.replace('process.env.ROUTE_POLICY_PATH ?? \"policy/route-policy.yaml\"', "
            f"'process.env.ROUTE_POLICY_PATH ?? \"{policy_in_container}\"')\n"
            "s = s.replace('process.env.ROUTE_TRACE_PATH ?? join(\"traces\", \"decisions.jsonl\")', "
            f"'process.env.ROUTE_TRACE_PATH ?? \"{CONTAINER_TRACE_PATH}\"')\n"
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
        host_rate_state = host_rate_state_path(
            repo_root, os.environ.get("COPPERLINE_RATE_STATE", "runs/ratelimit/gemini.json")
        )
        await self.exec_as_agent(
            environment,
            command="mkdir -p /tmp/copperline/runs/ratelimit",
        )
        if host_rate_state.exists():
            try:
                await environment.upload_file(
                    host_rate_state, CONTAINER_RATE_STATE_PATH
                )
                print(f"[routed_pi] rate state uploaded from {host_rate_state}")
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

        # Upload provider keys as a 0600 file. They never appear in process
        # arguments, in `docker exec -e`, or in any command line.
        await self.exec_as_agent(
            environment,
            command="mkdir -p /tmp/copperline/secrets",
        )
        host_secret_file = None
        try:
            body = secrets_file_content(dict(os.environ))
            if not body.strip():
                print("[routed_pi] warning: no provider API key found in the host environment")
            import tempfile as _tempfile
            fd, host_secret_file = _tempfile.mkstemp(prefix="copperline-secrets-")
            os.close(fd)
            Path(host_secret_file).write_text(body, encoding="utf-8")
            os.chmod(host_secret_file, 0o600)
            await environment.upload_file(host_secret_file, CONTAINER_SECRETS_PATH)
            await self.exec_as_agent(
                environment,
                command=f"chmod 600 {CONTAINER_SECRETS_PATH} && test -r {CONTAINER_SECRETS_PATH}",
            )
            print("[routed_pi] secrets file uploaded (mode 0600)")
        finally:
            if host_secret_file:
                try:
                    Path(host_secret_file).unlink()
                except OSError:
                    pass

        # Harbor applies this environment to every agent exec in this task.
        # It contains paths and limits only, never secret values.
        env = plugin_env(dict(os.environ), policy_in_container)

        with environment.scoped_exec_env(env):
            await self.exec_as_agent(
                environment,
                command=(
                    'if [ -n "${ROUTE_RATE_STATE_PATH:-}" ]; then echo "RATE_STATE_PATH=$ROUTE_RATE_STATE_PATH"; '
                    'else echo RATE_STATE_PATH_MISSING; fi; '
                    'if [ -r "${ROUTE_SECRETS_PATH:-}" ]; then echo SECRETS_FILE_PRESENT; else echo SECRETS_FILE_MISSING; fi'
                ),
            )

            try:
                await super().run(instruction, environment, context)
            finally:
                try:
                    await environment.download_file(
                        CONTAINER_TRACE_PATH,
                        self.logs_dir / "decisions.jsonl",
                    )
                except Exception:
                    pass
                try:
                    host_rate_state.parent.mkdir(parents=True, exist_ok=True)
                    await environment.download_file(
                        CONTAINER_RATE_STATE_PATH, host_rate_state
                    )
                    print(f"[routed_pi] rate state saved to {host_rate_state}")
                except Exception as exc:
                    print(f"[routed_pi] rate state download failed: {exc}")
