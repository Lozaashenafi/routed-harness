#!/usr/bin/env bash
# Run ONE official trial for one configuration and one task.
#
#   ./harness/benchmark/run_config.sh A    <task-id> <output-dir>
#   ./harness/benchmark/run_config.sh B    <task-id> <output-dir>
#   ./harness/benchmark/run_config.sh Best <task-id> <output-dir>
#
# The 15-run matrix is 5 tasks x (A, B, Best). Run trials one at a time; the
# shared rate-limit state file is not safe for concurrent runs.
#
# A and B run the plugin in pinned mode. This keeps the rate limiter and the
# usage accounting the same as Best. Only the model choice differs.
#
# Held-out tasks need COPPERLINE_ALLOW_HELDOUT=1. This is a deliberate guard:
# do not set it for development runs.
set -euo pipefail

ROOT=$(cd "$(dirname "${BASH_SOURCE[0]}")/../.." && pwd)
cd "$ROOT"

CONFIG=${1:-}
TASK=${2:-}
OUT=${3:-}
if [[ -z "$CONFIG" || -z "$TASK" || -z "$OUT" ]]; then
  echo "usage: $0 A|B|Best <task-id> <output-dir>" >&2
  exit 2
fi

TASK_ID=${TASK#swe-rebench/}
if grep -q "$TASK_ID" HELDOUT.md && [[ "${COPPERLINE_ALLOW_HELDOUT:-0}" != "1" ]]; then
  echo "refusing to run a held-out task without COPPERLINE_ALLOW_HELDOUT=1" >&2
  exit 3
fi

case "$CONFIG" in
  A)
    PIN="anthropic/claude-sonnet-5-5"
    ;;
  B)
    PIN="google/gemini-3.1-flash-lite"
    ;;
  Best)
    PIN=""
    ;;
  *)
    echo "unknown config: $CONFIG (use A, B or Best)" >&2
    exit 2
    ;;
esac

if [[ ! -f .env ]]; then
  echo ".env not found; export ANTHROPIC_API_KEY and GEMINI_API_KEY first" >&2
  exit 4
fi
set -a
# shellcheck disable=SC1091
. ./.env
set +a
if [[ -z "${ANTHROPIC_API_KEY:-}" || -z "${GEMINI_API_KEY:-}" ]]; then
  echo "one or both API keys are empty" >&2
  exit 4
fi

export COPPERLINE_POLICY_REL=policy/route-policy.yaml
export COPPERLINE_RATE_STATE=runs/ratelimit/gemini.json

# Router settings travel in the environment only. routed_pi.py forwards this
# allowlist to the plugin, so no value reaches a command line.
export ROUTE_RATE_LIMIT_RPM=12
export ROUTE_RATE_WINDOW_MS=60000
# Gemini free tier allows 250,000 input tokens per minute; use 80% of it.
export ROUTE_RATE_TOKEN_BUDGET=200000
export ROUTE_RATE_TOKEN_WINDOW_MS=60000
if [[ "$CONFIG" != "Best" ]]; then
  export ROUTE_DISABLED=1
  export ROUTE_PIN_MODEL="$PIN"
else
  unset ROUTE_DISABLED ROUTE_PIN_MODEL 2>/dev/null || true
fi

echo "config=$CONFIG task=$TASK_ID model=$( [[ "$CONFIG" == "Best" ]] && echo routed/auto || echo "$PIN" )"
echo "rate limit: 12 requests/minute and 200000 input tokens/minute (free tier: 15 and 250000)"
echo "rate state: $COPPERLINE_RATE_STATE (shared between runs)"
echo "output: $OUT"
echo "run trials one at a time; do not run two of these concurrently"

PYTHONPATH="$ROOT:/home/loza/.local/share/uv/tools/harbor/lib/python3.12/site-packages" \
COPPERLINE_REPO_ROOT="$ROOT" \
harbor run \
  -d swe-rebench/swe-rebench-leaderboard \
  -t "swe-rebench/$TASK_ID" \
  -a routed_pi:RoutedPi \
  -m routed/auto \
  --ak version=1.8.0 \
  --skip-credential-checks \
  --env-file .env \
  --agent-setup-timeout-multiplier 4 \
  --mounts '[{"type":"image","source":"copperline-pi:1.8.0","target":"/opt/copperline-pi","image":{"subpath":"usr/local"},"read_only":true}]' \
  -o "$OUT"
