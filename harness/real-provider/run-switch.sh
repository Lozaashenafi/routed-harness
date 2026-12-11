#!/bin/sh
# Run the real cross-provider switch test. Inside pi-dev:
#   sh /work/harness/real-provider/run-switch.sh
#
# Needs ANTHROPIC_API_KEY and GEMINI_API_KEY in /work/.env (git-ignored).
# The prompt forces two bash calls, so one turn makes three model requests:
# A (tool call), B (tool call), B (final answer).
set -eu

set -a
. /work/.env
set +a

out=/work/harness/real-provider/out
stamp=$(date -u +%Y%m%dT%H%M%SZ)
mkdir -p "$out"

pi --print --mode json --session-dir "$out/sessions-$stamp" \
  -e /work/harness/real-provider/switch-extension.ts \
  --model switch/auto \
  'Use the bash tool twice: first run `date -u`, then run `pwd`. Then answer with both outputs in one line.' \
  >"$out/switch-$stamp.jsonl" 2>"$out/switch-$stamp.stderr"

echo "wrote $out/switch-$stamp.jsonl"
