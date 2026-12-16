# Development workflow: initial policy

**Status:** proposed pilot. These are defaults to evaluate, not hard-coded provider requirements.

## Roles

| Role | Responsibility | Evidence |
| --- | --- | --- |
| Coordinator | Scope work, choose eligible agents, resolve dependencies and stop for decisions | Task, policy and run records |
| Writer | Draft specifications, plans and documentation | Reviewable document and unresolved questions |
| Executor | Implement the accepted scope in an isolated worktree | Diff, commit and check results |
| Reviewer | Look for regressions independently of the author | Revision-bound verdict, severity and reproduction steps |
| Forge operator | Perform explicitly authorized remote actions | Destination, result and remote identifier |
| Cleanup | Remove completed, owned resources only | Preserved work and cleanup summary |

## Choosing effort

Start with a lower-effort executor when interfaces and acceptance tests are specified. Use a stronger reasoning profile for architecture, ambiguous invariants, state machines, concurrency and critical calculations. Route ordinary review to a different model family when available. If project policy requires an independent family and none is available, surface that constraint.

The [benchmark](../research/model-benchmarks.md) motivates these choices. It did not compare every role. Example mappings for a pilot, subject to availability:

| Task | Candidate |
| --- | --- |
| Coordination, plans, documentation | Kimi K3.1 Pro, high for detailed plans |
| Design and difficult implementation | GLM-5.4 high |
| Implementation from a detailed plan | GLM-5.4 low |
| Ordinary review | Kimi for GLM output; GLM for Kimi output |
| Critical review | GPT-6.3 Astra high |
| Mechanical forge operations | GLM-5.3 Flash low |

## Escalation experiment

Keep the first implementation and each repair separately measurable. Give the first actionable findings to the author. If the same defect class recurs or a second substantive review fails, ask a fresh, higher-effort executor to explain the invariant and propose a failing example before changing code. After a third unsuccessful round, pause for a design decision. These thresholds are hypotheses.

For five planned tasks, record first-pass quality, review rounds, corrections, elapsed time, test time, tokens and comparable quota changes through acceptance. A critical regression missed by tests calls for immediate review of the affected task class. Never infer approval from silence.
