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
export ROUTE_RATE_LIMIT_RPM=12

AE_ARGS=(
  --ae ANTHROPIC_API_KEY="$ANTHROPIC_API_KEY"
  --ae GEMINI_API_KEY="$GEMINI_API_KEY"
  --ae ROUTE_RATE_LIMIT_RPM=12
)
if [[ "$CONFIG" != "Best" ]]; then
  AE_ARGS+=(
    --ae ROUTE_DISABLED=1
    --ae ROUTE_PIN_MODEL="$PIN"
  )
fi

echo "config=$CONFIG task=$TASK_ID model=$( [[ "$CONFIG" == "Best" ]] && echo routed/auto || echo "$PIN" )"
echo "rate limit: 12 requests/minute (free tier is 15)"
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
  "${AE_ARGS[@]}" \
  --agent-setup-timeout-multiplier 4 \
  -o "$OUT"
