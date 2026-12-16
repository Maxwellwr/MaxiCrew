# Subscription accounting: measurements and failure cases

Runtime tokens describe model activity. A subscription counter describes an account over a time window. The two measurements answer different questions. Neither establishes the price of an individual call.

## Observed provider behavior

An authenticated read of the Z.AI quota endpoint returned separate five-hour and weekly `CREDIT_LIMIT` windows. The [provider's usage plugin](https://github.com/zai-org/zai-coding-plugins/blob/main/plugins/glm-plan-usage/skills/usage-query-skill/scripts/query-usage.mjs) also uses `GET /api/monitor/usage/quota/limit`. Treat this as a version-sensitive integration, not a published stability guarantee.

The response exposed `unit`, `number`, `usage`, `currentValue`, `remaining`, `percentage` and `nextResetTime`. Rounded percentages hid small changes. In one observation, usage and remaining summed to one credit less than the limit. Preserve fields independently. Never infer a precise starting counter from a rounded display.

## Proposed measurement protocol

1. Capture the start counter before work when possible. Record both the lifecycle event time and the time the reading arrived. A background handle is not completion.
2. Capture the end counter on completion. Group by provider, account scope, window type, unit, length, limit and reset boundary. Keep account identity local.
3. For comparable snapshots, subtract the earlier consumed counter from the later one. Do not add a five-hour delta to a weekly delta. Do not sum overlapping stages.
4. Use the actual observation interval when checking overlaps and gaps. If another run may contribute, describe the change as shared. Even a locally isolated interval may contain activity from a different machine.
5. Store only validated fields. Reject malformed responses and authentication redirects. Redact diagnostics. A missing credential must not interrupt implementation or ordinary token reporting.

## Regression cases for an adapter

| Synthetic sequence | Expected result |
| --- | --- |
| Five-hour counter resets, weekly counter rises by 5 | Five-hour unknown due to reset; weekly +5 |
| A nested run has only one initial window and its end read fails | No precise group total for any window |
| End event precedes the response to the initial read | Late measurement, not zero usage |
| A second run starts while the first end read is in flight | Shared interval, not a private charge |
| Stream disconnects during a run, then the session resumes | Preserve the gap and start a separate attempt |
| A report window cuts through a run | Partial, no fabricated prorated value |
| Storage fails and recovers without new events | Retry queued writes; report permanent loss on shutdown |
| Known quota is insufficient and another window is missing | Insufficient for the known requirement; do not silently proceed |

Distinguish a missing window from a failed run. Apply run-wide uncertainty before combining windows, then validate each window separately. Keep the same verdict for CLI output and published summaries.

## What remains unproven

The earlier experiments did not capture matched baseline and final credit counters for both effort settings. Their token reductions cannot be interpreted as proportional quota savings. A future pilot should capture paired readings without parallel provider activity and include repair costs through acceptance.
