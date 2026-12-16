# Architecture overview

**Design target, not an installed API.** [RFC 0001](rfc/0001-architecture.md) explains the choices and alternatives.

```text
                  CLI             OpenCode plugin
                   |                     |
                   +------ task core ----+
                              |
        +----------+----------+----------+-----------+
        |          |          |          |           |
     Git port   runtime    review     usage       local
                 port      / checks   sources     state
        |          |          |          |
     Git CLI    OpenCode   optional   session events,
                           adapters   quota snapshots
```

The core owns decisions. Adapters perform operations and return evidence. The CLI and plugin use the same decisions. Dependencies point toward core contracts, never from core into an SDK.

## Planned npm workspace boundaries

| Workspace | Responsibility | Must work without |
| --- | --- | --- |
| `packages/core` | Task state, role selection, policy, evidence and capability checks | OpenCode, network, provider SDKs |
| `packages/git` | Repository identity, base resolution, worktrees, diff and cleanup | A remote or account |
| `packages/opencode` | Register roles and tools, start runs, translate lifecycle events | A specific Git host |
| `packages/cli` | Initialization, diagnostics and local reporting | A running hosted service |
| `packages/accounting` | Normalize usage, assess measurement quality and render summaries | A quota API or issue tracker |
| `packages/adapters/*` | Optional code review, issues, checks and publication integrations | Any other adapter |

These are proposed directories, not reserved npm names. Split a workspace only when a consumer needs the boundary.

## One task, two destinations

1. Resolve the project and pinned base from the selected working directory. Load project policy and runtime capabilities. Show missing requirements before starting work.
2. Allocate an isolated worktree. Give the implementer the acceptance criteria and permitted checks. Record the resolved model and effort, not just the requested profile.
3. Collect the head, diff, test outcomes and failed checks. Ask an independent reviewer for findings against that exact revision.
4. On changes, invalidate stale review evidence. On acceptance, produce a local report. If authorized and supported, publish the same report to the selected destination.
5. Remove only owned, clean worktrees with no unpreserved work. Keep recoverable state after interruption.

An adapter that cannot report required checks returns `unavailable`, never `passed`. Missing publication support leaves a local result. Neither condition grants permission to merge.

## Data boundaries

Keep project settings versioned, user credentials outside Git, and run state local and partitioned by repository and worktree. Do not locate a project's configuration relative to an installed npm package. Account-wide quota data is not a per-agent invoice. See [accounting](research/subscription-accounting.md).
