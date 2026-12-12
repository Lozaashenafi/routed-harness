import os
import sys
import tempfile
import unittest
from pathlib import Path

sys.path.insert(0, str(Path(__file__).resolve().parents[1]))
import routed_pi as rp


SECRET_VALUE = "sk-ant-super-secret-value"
GEMINI_VALUE = "AIza-gemini-super-secret"


class RoutedPiEnvTests(unittest.TestCase):
    def test_plugin_env_forwards_router_settings_from_host(self):
        environ = {
            "ROUTE_RATE_LIMIT_RPM": "12",
            "ROUTE_RATE_TOKEN_BUDGET": "200000",
            "ROUTE_DISABLED": "1",
            "ROUTE_PIN_MODEL": "google/gemini-3.1-flash-lite",
            "ANTHROPIC_API_KEY": SECRET_VALUE,
            "GEMINI_API_KEY": GEMINI_VALUE,
        }
        env = rp.plugin_env(environ, "/tmp/copperline/policy/route-policy.yaml")
        self.assertEqual(env["ROUTE_RATE_LIMIT_RPM"], "12")
        self.assertEqual(env["ROUTE_RATE_TOKEN_BUDGET"], "200000")
        self.assertEqual(env["ROUTE_DISABLED"], "1")
        self.assertEqual(env["ROUTE_PIN_MODEL"], "google/gemini-3.1-flash-lite")
        self.assertEqual(env["ROUTE_SECRETS_PATH"], rp.CONTAINER_SECRETS_PATH)
        # Secrets must never travel in the process environment.
        self.assertNotIn("ANTHROPIC_API_KEY", env)
        self.assertNotIn("GEMINI_API_KEY", env)

    def test_plugin_env_uses_defaults_when_missing(self):
        env = rp.plugin_env({}, "/tmp/copperline/policy/route-policy.yaml")
        self.assertEqual(env["ROUTE_ENGINE"], "rule")
        self.assertEqual(env["ROUTE_RATE_LIMIT_RPM"], "12")
        self.assertEqual(env["ROUTE_RATE_TOKEN_BUDGET"], "200000")
        self.assertNotIn("ANTHROPIC_API_KEY", env)
        self.assertNotIn("ROUTE_DISABLED", env)

    def test_secrets_file_content_contains_keys_but_never_empty_ones(self):
        content = rp.secrets_file_content(
            {"ANTHROPIC_API_KEY": SECRET_VALUE, "GEMINI_API_KEY": GEMINI_VALUE, "OTHER": "x"}
        )
        self.assertIn(f"ANTHROPIC_API_KEY={SECRET_VALUE}", content)
        self.assertIn(f"GEMINI_API_KEY={GEMINI_VALUE}", content)
        self.assertNotIn("OTHER", content)

    def test_secrets_file_content_is_empty_without_keys(self):
        self.assertEqual(rp.secrets_file_content({}), "")

    def test_host_rate_state_path_resolves_relative_to_repo(self):
        path = rp.host_rate_state_path("/tmp/repo", "runs/ratelimit/gemini.json")
        self.assertEqual(path, Path("/tmp/repo/runs/ratelimit/gemini.json"))

    def test_setup_failure_snapshot_does_not_contain_secret_values(self):
        cmd = rp.setup_failure_snapshot_command()
        self.assertNotIn(SECRET_VALUE, cmd)
        self.assertNotIn(GEMINI_VALUE, cmd)
        self.assertIn("/root/.npm/_logs", cmd)

    def test_no_secret_value_appears_in_plugin_env_or_commands(self):
        environ = {"ANTHROPIC_API_KEY": SECRET_VALUE, "GEMINI_API_KEY": GEMINI_VALUE}
        env = rp.plugin_env(environ, "/tmp/copperline/policy/route-policy.yaml")
        joined = " ".join(f"{k}={v}" for k, v in env.items())
        self.assertNotIn(SECRET_VALUE, joined)
        self.assertNotIn(GEMINI_VALUE, joined)


if __name__ == "__main__":
    unittest.main()
