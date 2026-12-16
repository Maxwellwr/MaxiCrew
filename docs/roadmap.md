# Roadmap

These are proposed milestones, not release dates. Each milestone ends with a demonstration that can fail.

| Target | Deliverable | Exit check |
| --- | --- | --- |
| v0.1 Foundation | TypeScript workspaces, CI, CLI diagnostics, core roles, local Git and first OpenCode plugin | Run one implementation and independent review in a local repository and a hosted checkout without copying roles or writing to a forge |
| v0.2 Development workflow | Parallel worktrees, GitHub and Gitea adapters, PRs and required checks | Repeat a task with both hosts; no duplicate PR on retry, no merge with missing evidence |
| v0.3 Accounting | Session tokens, provider quotas, review and repair costs, escalation signals | Replay synthetic overlapping runs and reset windows without false attribution |
| v0.4 Recovery and autonomy | Durable event handling, owner decisions and budget limits | Restart during a task, resume once, and stop at an approval or budget boundary |
| v0.5 Adoption | Use MaxiCrew to develop MaxiCrew and adopt it in two independent projects | Upgrade a pinned package without copying scripts, losing local policy or disclosing project data |

## First backlog

1. Establish npm workspaces, supported Node versions, a test runner and offline CI fixtures.
2. Define task, role and evidence contracts. Test them with an in-memory runtime before depending on an SDK.
3. Implement safe worktree ownership, plain Git diff collection and refusal to delete dirty worktrees.
4. Prototype OpenCode registration, child completion, worktree instruction discovery and replay after interruption.
5. Add CLI initialization and diagnostics. Verify that missing optional providers are reported without blocking local work.
6. Publish the two-repository walkthrough and record unresolved compatibility issues.

GitLab and additional runtimes should follow demonstrated demand. Before distributing packages, finalize the license, contribution rights, npm namespace and supported runtime versions.
