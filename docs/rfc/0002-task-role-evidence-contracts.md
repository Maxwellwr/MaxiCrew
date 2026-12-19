# RFC 0002: Task, role and review evidence contracts

**Status:** Draft

**Scope:** Runtime-independent core contracts and the initial in-memory workflow

**Issue:** #3, Define task, role and review evidence contracts

## Problem

A CLI and runtime adapters must not independently invent review eligibility, evidence freshness or acceptance rules. Without shared contracts, a stale approval or an unavailable reviewer could be interpreted differently by each integration.

## Decision proposed

Define the runtime-independent core needed to execute one implementation and independent review against an in-memory runtime. The core, rather than a future CLI or OpenCode adapter, owns review eligibility, evidence freshness and acceptance decisions.

## Example

An executor finishes `head-1` and an independent reviewer approves that exact revision. When `head-2` is recorded with explicit implementation attribution, the approval remains in history but no longer accepts the task. If no eligible reviewer exists for a new review, the coordinator pauses the task and does not call the runtime.

## Goals

- Define TypeScript contracts for tasks, role definitions, resolved role assignments, runs, check evidence and review evidence.
- Define a narrow asynchronous `RuntimePort` that starts runs and returns handles without importing an SDK.
- Implement a `TaskCoordinator` that uses the port and owns the initial workflow state.
- Supply an in-memory runtime test double that records start requests and returns deterministic synthetic handles.
- Prove the issue #3 acceptance criteria: a task runs through the in-memory runtime, a new head invalidates earlier review evidence, and a missing required reviewer pauses execution.
- Cover related invariants from RFC 0001: immutable task base, independent review, exact revisions, stale checks and `unavailable` never meaning `passed`.
- Export only deliberate core contracts and coordinator behavior. Keep the in-memory runtime in test support.

## Non-goals

- OpenCode, provider SDKs, model names, credentials, Git operations, worktrees, forges and remote writes.
- Durable storage, recovery, event replay, background event subscription, cancellation, retries and concurrency control beyond rejecting invalid duplicate transitions.
- Usage accounting, quota data, effort selection, fallback selection and automatic escalation.
- CLI initialization, diagnostics, publication and cleanup.
- A general-purpose workflow engine or every role used by later milestones.

## Anti-goals

- Treating a type-only test or a mocked coordinator as an in-memory runtime test.
- Deleting or rewriting old evidence when a head changes.
- Accepting a review made by the implementation actor, for another head, or for another task.
- Silently weakening a project's distinct-model-family review requirement.
- Turning an absent reviewer or unavailable check into a pass.

## Constraints

- Use the existing npm workspace, TypeScript, Vitest, Node.js 24 and 26. Add no dependencies.
- Keep packages private and do not publish.
- Use synthetic identifiers and revisions only.
- Keep `Role` as a responsibility and `RoleAssignment` as resolved actor/model-family metadata; do not bind a role definition to a model name.
- Run all behavior through the real coordinator and in-memory `RuntimePort` implementation.
- Report actual local and hosted checks separately. Independent review is still required.

## Approaches

### Selected: contracts, coordinator and runtime port

Implement the data contracts and a small coordinator that starts executor and reviewer runs through `RuntimePort`. The in-memory runtime lives in test support and records every request. This makes the acceptance criteria production-core behavior and gives later adapters one boundary to implement.

The trade-off is a small amount of orchestration now. Invalid transitions and run ownership must be defined rather than left to adapters.

### Alternative: types and guard functions only

Define contracts plus predicates for reviewer eligibility and evidence freshness. This is smaller but leaves run orchestration and pause behavior in test scaffolding, allowing future adapters to diverge. It does not satisfy the intent as directly.

### Alternative: event-sourced workflow and durable store

Model every transition as an event and add persistence/replay interfaces. This would address later recovery work but is too large for issue #3 and would make the initial contracts harder to evaluate.

## Contracts

### Task and policy

A `Task` contains:

- `id` and non-empty `acceptanceCriteria`;
- immutable non-empty `baseRevision`;
- `requiredChecks`, a list of synthetic check identifiers, empty by default;
- `reviewPolicy.requireDistinctModelFamily`, false by default. Review is always required in this increment.

The coordinator stores the mutable `currentHead`, initially equal to `baseRevision`, separately from the task definition.

### Roles and assignments

A `Role` has an `id` and responsibility `implementation` or `review`. Other responsibilities can be added when their workflows arrive.

A `RoleAssignment` resolves a role to an `actorId` and `modelFamily`. These are opaque, non-empty identifiers. Actor independence is always required between review and every implementation or repair actor recorded for the task, not merely the latest one. If `requireDistinctModelFamily` is true, a family equal to any recorded implementation family also makes a reviewer ineligible. This conservative rule may exclude more reviewers than necessary, but it never treats a known contributor as independent.

An externally recorded head requires an explicit implementation `RoleAssignment` so its author participates in the same independence checks. The coordinator does not infer authorship from a revision string.

### Runs and runtime

A run records its deterministic `id`, task, role assignment, stage (`implementation`, `repair` or `review`), immutable task base, `startRevision` and lifecycle state. Only running and completed states are needed in this increment.

`RuntimePort` has one operation:

```ts
startRun(request: StartRunRequest): Promise<RunHandle>;
```

`StartRunRequest` contains the task definition, role assignment, stage, base and start revisions. `RunHandle` contains the runtime-issued run ID. The coordinator rejects a duplicate handle and records the returned run. The in-memory runtime returns `run-1`, `run-2`, and so on, and exposes its recorded requests to tests.

### Evidence

`CheckEvidence` binds a check ID, source run ID, task ID, base and head to `passed`, `failed` or `unavailable`. A source run ID may identify an external check run; check evidence supplied later is validated against the task and current head but is not required to belong to a coordinator-managed run.

`ReviewEvidence` binds a review run ID, task ID, base and head to `approved` or `changes_requested`, plus a findings list. Findings may be empty for approval. Evidence is immutable historical data; freshness is derived by comparing task, base and current head. No verdict is edited to `stale`.

## Coordinator behavior

The initial public operations are:

- `createTask(input)`: validate and store a task; no runtime call.
- `replaceRoleAssignments(assignments)`: replace the available role assignments so paused work can be retried; no runtime call.
- `startImplementation(taskId)`: select the implementation assignment and start an implementation or repair run.
- `completeImplementation(taskId, runId, headRevision, checks)`: validate a running implementation run, set the new head and store its check evidence.
- `requestReview(taskId)`: select an eligible reviewer or pause; otherwise start a review run through the port.
- `completeReview(taskId, runId, verdict, findings)`: validate a running review run and store evidence bound to the current head.
- `reportChecks(taskId, checks)`: add or replace same-check external evidence for the current head and recompute the decision without deleting history.
- `recordHeadRevision(taskId, headRevision, authorAssignment)`: record an externally observed head and its implementation attribution, then invalidate current acceptance without deleting evidence.
- `getTask(taskId)`: return a snapshot containing status, current head, runs, evidence history, current evidence IDs and blockers.

Task statuses are `implementation_required`, `implementation_running`, `review_required`, `review_running`, `paused` and `accepted`.

After implementation completion the task is `review_required`. A changes-requested review returns it to `implementation_required`. An approved review accepts only when every required check has current `passed` evidence.

A current `failed` check takes precedence over missing or `unavailable` checks: the task becomes `implementation_required` with `check_failed`, because the head needs repair rather than an indefinite wait. If no required check failed, each missing or `unavailable` required check produces `paused` with `check_unavailable` or `check_missing`. Blockers identify every affected check. Reporting replacement evidence through `reportChecks` recomputes these decisions and can accept the task if a current approval and all required passes exist.

When no reviewer is eligible, `requestReview` sets `paused`, adds `reviewer_unavailable` and makes no runtime call. After `replaceRoleAssignments`, a later `requestReview` clears that blocker and either starts an eligible review or recomputes the pause.

`recordHeadRevision` is valid only from stable states without an active run: `implementation_required`, `review_required`, `paused` or `accepted`. It requires a different non-empty head and explicit author assignment. Calls during `implementation_running` or `review_running` are rejected without changing state; interruption and cancellation of active runs are deferred. A valid changed head produces `review_required`, records the implementation attribution, clears derived current-evidence references and preserves all history. Old approval cannot accept the new head.

Unknown tasks or runs, duplicate task IDs or handles, empty required fields, wrong run ownership, completion of a non-running run, review completion at a different head, and operations invalid for the current state are rejected without changing state. A runtime start failure propagates while the coordinator remains in the prior stable state.

## Verification

Use Vitest with synthetic tasks and revisions such as `base-1`, `head-1` and `head-2`:

1. Run implementation and independent review through the in-memory runtime and accept at `head-1` with no required checks.
2. Approve at `head-1`, record `head-2` with explicit author attribution, and prove old evidence remains historical but cannot accept the new head.
3. Attempt review with no eligible assignment and prove `paused`, `reviewer_unavailable` and zero review start calls; replace assignments and prove review can then start.
4. Reject the same actor and every known implementation actor; apply the distinct-family rule only when policy requires it.
5. Prove old check evidence is not current after a head change.
6. Prove `unavailable` and missing checks pause, replacement evidence can resume them, and failed checks take precedence and require implementation.
7. Reject wrong-task, wrong-head, duplicate, unattributed-head, active-run-head and invalid-state transitions without mutating evidence.
8. Run the complete existing suite, strict type-check and offline test command locally; CI runs Node 24 and 26.

The smoke fixture from issue #2 may be removed once these real core tests replace its purpose. Do not retain a meaningless test solely to preserve the file.

## Open questions

None block this increment. Durable recovery, active-run interruption, runtime completion events and real adapter behavior remain later integration questions rather than hidden assumptions in these contracts.

## Implementation discretion

The implementer may split contracts, coordinator and test support into small focused files and choose ordinary error subclasses or a shared error code. Exact helper names, snapshot cloning mechanics and test organization are flexible provided the public operations and invariants above remain explicit. No additional runtime methods, persistence interface, role kind or production dependency should be introduced.

See [RFC 0001](0001-architecture.md) for the overall integration boundaries.
