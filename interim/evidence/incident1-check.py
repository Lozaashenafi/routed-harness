#!/usr/bin/env python3
"""Incident 1 cost re-check: all-in (cached input + uncached input + output).

Prices: Anthropic model pricing page, read 2026-12-08.
  https://platform.claude.com/docs/en/about-claude/pricing
    Claude Sonnet 5.5 : base $2.00, 5m write $2.50, 1h write $4.00, hit $0.10, output $10.00
    Claude Opus 5.5   : base $4.00, 5m write $5.00, 1h write $8.00, hit $0.20, output $20.00
  (Opus 5.5 cache hit 0.05x of base = $0.20, per footnote 2 on that page.)

Shape of task T-4471: 23 calls, 78,000-token warm prefix, 1,200 fresh input
tokens and 900 output tokens on every call.
"""

MTOK = 1_000_000

PRICES = {
    "sonnet-5-5": dict(base=2.00, write_5m=2.50, write_1h=4.00, read=0.10, out=10.00),
    "opus-5-5":   dict(base=4.00, write_5m=5.00, write_1h=8.00, read=0.20, out=20.00),
}

PREFIX = 78_000
FRESH = 1_200
OUT = 900


def call_cost(model, mode, ttl="5m"):
    """All-in cost of one call. mode: 'read' (cache hit) or 'write' (rebuild)."""
    p = PRICES[model]
    if mode == "read":
        cache = PREFIX * p["read"] / MTOK
    else:
        rate = p["write_5m"] if ttl == "5m" else p["write_1h"]
        cache = PREFIX * rate / MTOK
    uncached = FRESH * p["base"] / MTOK
    out = OUT * p["out"] / MTOK
    return cache + uncached + out


# The examiner's reading of the trace: which model, and whether the prefix was
# a hit or a rebuild. 4 Sonnet hits, then five up/down flips.
PLAN = (
    [("sonnet-5-5", "read")] * 4
    + [
        ("opus-5-5", "write"), ("opus-5-5", "read"),
        ("sonnet-5-5", "write"), ("sonnet-5-5", "read"),
        ("opus-5-5", "write"), ("opus-5-5", "read"),
        ("sonnet-5-5", "write"), ("sonnet-5-5", "read"),
        ("opus-5-5", "write"), ("opus-5-5", "read"),
        ("sonnet-5-5", "write"), ("sonnet-5-5", "read"),
        ("opus-5-5", "write"), ("opus-5-5", "read"),
        ("sonnet-5-5", "write"), ("sonnet-5-5", "read"),
        ("opus-5-5", "write"), ("opus-5-5", "read"),
        ("sonnet-5-5", "write"),
    ]
)


def total(plan, ttl="5m"):
    return sum(call_cost(m, mode, ttl) for m, mode in plan)


def main():
    assert len(PLAN) == 23, len(PLAN)

    print("per-call cost, all-in (USD)")
    print(f"  {'call type':<22}{'cache':>9}{'uncached':>10}{'output':>9}{'total':>9}")
    for model in PRICES:
        for mode in ("read", "write"):
            p = PRICES[model]
            cache_rate = p["read"] if mode == "read" else p["write_5m"]
            cache = PREFIX * cache_rate / MTOK
            uncached = FRESH * p["base"] / MTOK
            out = OUT * p["out"] / MTOK
            label = f"{model} {mode}"
            print(f"  {label:<22}{cache:>9.4f}{uncached:>10.4f}{out:>9.4f}{cache + uncached + out:>9.4f}")

    actual = total(PLAN)
    baseline_plan = [("sonnet-5-5", "read")] * 23
    baseline = total(baseline_plan)
    estimate_plan = [(m, "read") for m, _ in PLAN]  # buggy estimator: no rewrites
    estimate = total(estimate_plan)

    writes = [c for c in PLAN if c[1] == "write"]
    write_cost = sum(call_cost(m, "write") for m, _ in writes)
    reads_cost = actual - write_cost

    print(f"\n  calls                {len(PLAN)}")
    print(f"  cache writes         {len(writes)}")
    print(f"  actual, all-in       ${actual:.4f}")
    print(f"  write-call cost      ${write_cost:.4f}")

    # Line-item view, as the receipt shows it.
    cache_w = sum(PREFIX * PRICES[m]["write_5m"] / MTOK for m, _ in writes)
    cache_r = sum(PREFIX * PRICES[m]["read"] / MTOK for m, mode in PLAN if mode == "read")
    fresh = sum(FRESH * PRICES[m]["base"] / MTOK for m, _ in PLAN)
    output = sum(OUT * PRICES[m]["out"] / MTOK for m, _ in PLAN)
    for label, val in (("cache writes", cache_w), ("cache reads", cache_r),
                       ("uncached input", fresh), ("output", output)):
        print(f"  {label:<21}${val:.4f}")
    assert abs(cache_w + cache_r + fresh + output - actual) < 1e-9
    print(f"  cache-write share of all-in {cache_w / actual:.1%}")
    print(f"  flat Sonnet baseline ${baseline:.4f}  (23 warm calls)")
    print(f"  buggy estimate       ${estimate:.4f}  (all 23 calls priced as reads)")
    print(f"\n  alert ratio actual/baseline   {actual / baseline:.1f}x")
    print(f"  estimate gap                  {actual / estimate:.1f}x")
    print(f"  step-up vs call it replaces   {call_cost('opus-5-5','write') / call_cost('sonnet-5-5','read'):.1f}x")

    one_hour = total(PLAN, ttl="1h")
    print(f"\n  same task on a 1h TTL         ${one_hour:.4f}  (writes at 2x base)")

    # Input-only, for the record: this is what the first draft quoted.
    input_only = actual - OUT * (PRICES["sonnet-5-5"]["out"] / MTOK * 13
                                 + PRICES["opus-5-5"]["out"] / MTOK * 10)
    input_baseline = baseline - 23 * OUT * PRICES["sonnet-5-5"]["out"] / MTOK
    print(f"  input-only (first draft)      ${input_only:.4f} vs ${input_baseline:.4f}"
          f" = {input_only / input_baseline:.1f}x")

    assert abs(actual - 3.4416) < 0.0002, actual
    assert len(writes) == 10
    print("\n  ASSERTIONS OK: 23 calls, 10 writes, all-in total $3.4416")
    print(f"  VERDICT: the 13.4x alert ratio does NOT hold all-in; it is {actual / baseline:.1f}x.")


if __name__ == "__main__":
    main()
