# RFC 0001: A portable crew for Git repositories

**Status:** Draft

**Scope:** Initial package boundaries and local workflow

## Problem

Copying a working agent setup to a second project can silently carry assumptions about credentials, default branches, issue boards, test commands and model subscriptions. Packaging the files alone preserves those assumptions. We need a workflow that makes them explicit.

## Decision proposed

Build a TypeScript monorepo with npm workspaces. Put workflow decisions in a runtime-independent library. Deliver an OpenCode server plugin and a CLI as the first entry points. Use plain Git as the baseline. Add hosting features through optional capabilities.

### Example

A local task asks for a parser change at commit `B`. The executor produces `H` and a test report. The reviewer finds an edge case at `H`. The executor returns `H2`. A verdict for `H` cannot authorize `H2`. After a fresh review the local user gets a report and a preserved branch. A hosted project may additionally open a PR at `H2`, subject to authorization. Neither workflow requires a board.

### Core contracts

| Input or event | Core decision | Adapter responsibility |
| --- | --- | --- |
| Task requested | Validate acceptance criteria, project trust and required capabilities | Resolve base and repository identity |
| Run requested | Select an eligible role, effort and fallback | Start or resume execution and return a run handle |
| Background handle received | Keep the run active | Deliver completion or an explicit interruption |
| Head changed | Invalidate checks and reviews tied to an earlier head | Supply exact revisions and collected evidence |
| Review required | Enforce independence and block if no eligible reviewer exists | Present the diff and relevant instructions |
| Usage incomplete | Preserve uncertainty; do not infer a zero | Supply time-stamped events or an error category |
| Publication requested | Check permission, destination and idempotency | Create or update one remote artifact |

Model assignments are policy data. A project's request must fit the user's allowed providers and limits. If no eligible model exists, pause and identify the missing capability. Do not silently downgrade critical review.

### Integration boundaries

Use the [OpenCode server plugin API](https://opencode.ai/docs/build/plugins/server/) for role registration and lifecycle integration where supported. Verify event ordering with a prototype before promising exact start and finish measurements. Keep version-sensitive storage readers behind replaceable adapters. The core must also run against a fake runtime in tests.

An installation can use GitHub for code, a different issue tracker, external CI or none of these. Discover each capability independently. A missing remote is a valid configuration. Do not require a bot account just to inspect a diff.

### Alternatives

| Alternative | Benefit | Reason to defer |
| --- | --- | --- |
| Copy a template into every repository | Fast initial setup | Fixes drift across copies |
| Git submodule | Pinned source revisions | Couples checkout and worktree setup to distribution |
| CLI only | Useful for CI | Cannot alone provide native runtime roles and lifecycle events |
| OpenCode-only implementation | Small initial surface | Ties Git policy, state and accounting to one runtime |

## Verification for the first milestone

- Start from a temporary repository with no remotes, tokens or global project settings. Complete the example using a fake runtime.
- Repeat with an OpenCode integration and a hosted checkout using the same role definitions. Run without enabling remote writes.
- Prove that a changed head invalidates prior acceptance, a missing reviewer pauses the task, and cleanup preserves user edits.
- Demonstrate that two worktrees with different instructions cannot silently share policy. Document any runtime limitation and require an explicit fallback.
- Confirm that disabling accounting and all forge adapters leaves local review functional.

## Questions for the prototype

1. Which OpenCode versions expose reliable completion events for resumed and nested sessions?
2. Can the runtime always select instructions from the intended worktree? If not, how should the CLI diagnose a mismatch?
3. What is the smallest durable state needed to recover an interrupted run without replaying a remote write?

See the [component map](../architecture.md) and [milestones](../roadmap.md).
