# MEMO

**To:** VP Engineering
**Date:** 2026-12-13
**Subject:** Recommendation on the Copperline router pilot

## Recommendation

**Do not ship the router as a cost-saving feature yet. Keep it as an opt-in
instrumentation layer, and fund one more benchmark round before any product
decision.**

The reason is short. The router works mechanically: it routes every call, it
enforces policy, and its receipts match provider cost. But the benchmark does
not yet show a win. Of 17 valid trials, 6 passed, and **every passing run
stayed on Claude Sonnet 5.5**. The routed configuration never switched models,
so no Gemini saving was measured. Two held-out configurations have no result at
all. A feature whose claimed benefit is unmeasured should not ship as a
default.

## What the evidence shows

- **Routing runs in production-shaped conditions.** 5 held-out tasks, 18
  attempted trials, same plugin in all three configurations. Pinned mode writes
  a trace line for every request. Secrets load from a 0600 file and never appear
  in process arguments.
- **Quality is flat between strong-pinned and routed.** Both scored 6 passes
  overall; per task they match (copier 1.0, fusesoc 1.0, others 0.0). Routed
  equals strong-pinned here, and costs $0.0325 against $0.0401 on copier and
  $0.0281 against $0.0316 on fusesoc. The gap is small.
- **Cheap is not automatically cheaper per task.** Gemini passed fusesoc at
  $0.0071 and $0.0175, but on the hard task it made 67 calls and cost $0.1211,
  about 1.8x Sonnet, and regressed a pass-to-pass test.
- **The router never switched in Best mode.** All Best runs recorded
  `step_down_not_earned`: a single-user-turn task never reaches the required 2
  clean turns. That is a policy/workload mismatch, not a bug, and it means the
  benchmark cannot yet measure the intended saving.
- **Setup is fixed.** The prebuilt image (`copperline-pi:1.8.0`) removes the npm
  download that failed earlier trials. The two missing configurations
  (`sigma67__ytmusicapi-909_interface` B and Best) are now a run-away task, not
  an environment blocker.
- **Cost figures are estimates** from Pi session logs and local price rows, not
  provider invoices. The numbers reproduce to six decimals from the price rows,
  but they are still estimates.

## What I will do next

1. Run the two missing configurations, one at a time, on the prebuilt image.
2. Change the step-down trigger so a single-turn task can earn it, or state
   clearly that routing targets multi-turn sessions only.
3. Report cost per **solved** task, not cost per attempt.
4. Keep the latency target (p50 12 s / p95 35 s) marked PROPOSED. It is
   documented, not enforced, and measured call p50 is 1.7-4.6 s in every config.

## What would change this recommendation

- Routed mode passing a task that strong-pinned fails, at lower cost.
- A measured saving on a task set that triggers a switch.
- Either of those, reproduced over more than one trial per configuration.
