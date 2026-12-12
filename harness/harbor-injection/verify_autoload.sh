#!/usr/bin/env bash
# Reproduce the Harbor injection path: symlink the router into Pi's
# auto-loaded extensions directory, then route a real request through
# the virtual model. Requires the repo mounted at /work in pi-dev.
set -euo pipefail

docker exec pi-dev bash -c '
  set -euo pipefail
  cd /work
  set -a; . /work/.env; set +a
  mkdir -p /root/.pi/agent/extensions
  ln -sf /work/plugin/router.ts /root/.pi/agent/extensions/copperline.ts
  rm -f /work/traces/decisions.jsonl
  pi --provider routed --model auto --print "Reply with the single word: ok" 2>&1
  echo "--- trace ---"
  test -s /work/traces/decisions.jsonl
  wc -l < /work/traces/decisions.jsonl
'
