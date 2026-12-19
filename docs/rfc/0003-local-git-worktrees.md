# RFC 0003: Local Git worktree ownership and diff collection

**Status:** Draft

**Scope:** Plain Git adapter for isolated worktrees, revision-bound diffs and safe cleanup

**Issue:** #4, Implement local Git worktree ownership and diff collection

## Problem

Coordinated agents need isolated checkouts without assuming a remote or trusting every registered worktree. Deleting the wrong or a dirty checkout can lose user work. A base/head patch must also reveal whether uncommitted files make the review input incomplete.

## Decision proposed

Add a private `packages/git` workspace containing a small `LocalGitWorktreeManager`. Use the installed Git CLI through Node's process APIs without a shell or additional dependencies. Exercise the adapter against real temporary repositories with no remotes.

## Example

Given a repository with no remotes and pinned commit `B`, two calls for the same logical task create distinct branches and directories at `B`. A commit in one produces a binary-capable patch from `B` to its exact head. Cleanup removes an owned clean worktree but retains its branch. Dirty and pre-existing worktrees remain untouched.

## Goals

- Resolve the selected repository root and a pinned base to a full commit SHA.
- Create unique branches and paths for concurrent worktrees without a remote.
- Record ownership only for worktrees successfully created by the current manager instance.
- Collect exact base/head revisions, a binary-capable patch and a cleanliness indicator.
- Refuse cleanup for dirty, missing, externally modified, unrelated or previously unknown worktrees.
- Remove owned clean worktrees without force and preserve their branches and commits.
- Use real offline integration tests with synthetic identities and isolated Git configuration.

## Non-goals

- Remote hosting, credentials, pull requests, merge, branch deletion or publication.
- Durable ownership, automatic adoption after restart, recovery, garbage collection and `git worktree prune`.
- TaskCoordinator integration, runtime lifecycle, test execution or review decisions.
- A general Git porcelain API, custom merge strategy or automatic handling of dirty files.
- Atomic exclusion of arbitrary external processes writing during an operation.

## Anti-goals

- Shell interpolation of repository paths, revisions or task identifiers.
- Treating a branch prefix or an existing directory as proof of ownership.
- Using `git worktree remove --force`, deleting a branch during cleanup or hiding a dirty state.
- Reading real user Git configuration, credentials or agent state in tests.
- Claiming that an uncommitted or untracked file appears in a committed base/head patch.

## Constraints

- Use existing TypeScript, Vitest and Node.js 24/26. Add no dependencies.
- Keep root and all packages private; do not publish.
- Support Linux in this increment and keep the existing `ubuntu-latest` CI. macOS and Windows remain unverified rather than silently supported.
- Require the literal `trust: "trusted"` before any repository Git command. The caller explicitly trusts repository-controlled checkout content; this is not permission to run project checks or plugins.
- Use `spawn` with argument arrays and `shell: false`. Remove inherited `GIT_*` environment variables, disable system/global Git configuration, set `GIT_TERMINAL_PROMPT=0`, and suppress hooks, fsmonitor, external diff and textconv helpers. Local repository configuration is otherwise read only for explicitly trusted repositories.
- Tests use temporary directories, synthetic local user configuration and no remote.
- Do not add `docs/superpowers` files. The implementation plan and ledger remain local.
- Report local and hosted verification separately; independent review remains required.

## Approaches

### Selected: dedicated Git CLI adapter

`packages/git` owns repository discovery and Git subprocesses while core remains runtime and process independent. Real integration tests cover actual Git safety checks. The cost is reliance on an installed Git executable and platform-specific process behavior that CI must exercise.

### Alternative: Git operations in core

This avoids one workspace but violates the RFC 0001 dependency direction and mixes workflow decisions with process execution. Rejected.

### Alternative: a Git library dependency

A library could avoid subprocess parsing but adds supply-chain cost and would still need to prove equivalent worktree and cleanup behavior. No library is needed for this narrow increment.

## Public contracts

```ts
interface CreateWorktreeInput {
  repositoryPath: string;
  worktreesRoot: string;
  taskId: string;
  baseRevision: string;
  trust: "trusted";
}

interface OwnedWorktree {
  path: string;
  repositoryRoot: string;
  branch: string;
  baseRevision: string;
}

interface DiffResult {
  worktreePath: string;
  baseRevision: string;
  headRevision: string;
  patch: Buffer;
  clean: boolean;
}

interface CleanupResult {
  worktreePath: string;
  branch: string;
  headRevision: string;
}
```

`LocalGitWorktreeManager` exposes asynchronous `createWorktree(input)`, `collectDiff(worktreePath)` and `removeWorktree(worktreePath)`. Results and error messages contain no credentials. Stable adapter errors expose a code such as `invalid_input`, `invalid_trust`, `invalid_base`, `not_owned`, `worktree_missing`, `worktree_dirty`, `worktree_changed` or `git_failed`.

## Repository trust and subprocess behavior

Missing or different trust is rejected with `invalid_trust` before spawning Git. Trusted checkout creation suppresses known checkout hooks with an empty `core.hooksPath`, but repository-defined checkout filters remain the caller's explicit trust responsibility. Status and diff commands disable fsmonitor and external diff/textconv execution.

Every subprocess receives a copied environment without inherited `GIT_*` variables, plus `GIT_CONFIG_NOSYSTEM=1`, `GIT_CONFIG_GLOBAL=os.devNull` and `GIT_TERMINAL_PROMPT=0`. Direct built-in command names, absolute paths and `--end-of-options` where supported prevent aliases and option injection. No command is interpolated through a shell.

## Repository and creation behavior

1. Require trust, then resolve `repositoryPath` through `git rev-parse --show-toplevel` and canonicalize the repository root. A missing or non-repository path is rejected.
2. Resolve `baseRevision` once with `git rev-parse --verify --end-of-options <revision>^{commit}`. Store the returned full SHA, not a movable ref, as the base.
3. Require non-empty task and root identifiers. Sanitize the task only for branch/path readability; uniqueness comes from `crypto.randomUUID`, not from sanitization.
4. Require `worktreesRoot` to be absolute. Resolve symlinks through the nearest existing ancestor before creating directories. The root must not equal or nest inside the selected repository or any of its registered worktrees, and its nearest existing ancestor must not belong to another Git worktree. This prevents creation from dirtying or nesting inside a checkout. Relative paths are rejected rather than resolved against ambient `process.cwd()`.
5. Create the canonical root hierarchy, reject an already existing destination, and generate both branch and path with the same UUID. Absolute generated paths cannot be mistaken for Git options.
6. Run `git worktree add -b <branch> <path> <full-base-sha>`. Only a successful call records ownership. A failed call leaves any partial branch or path untouched for diagnosis; it is not automatically force-cleaned or adopted.

A new manager has an empty ownership registry. Existing or previously created worktrees are therefore preserved unless the same live manager created them.

## Diff behavior

`collectDiff` requires current ownership and a still-registered worktree at the expected canonical path. It resolves the worktree's current head, checks status before and after `git diff --binary --full-index <base> <head>`, and resolves the head again.

The result uses the stored full base and exact captured head. Collect stdout as `Buffer` chunks and concatenate them without UTF-8 decoding; binary patches and non-UTF-8 bytes therefore remain byte-for-byte intact. Consumers must choose an explicit encoding when converting to text. `clean` is true only when both status checks are empty and the head did not change. If the head changes during collection, reject with `worktree_changed` rather than returning a mismatched patch. Uncommitted and untracked non-ignored changes produce `clean: false`; they are not represented as committed patch content.

The adapter does not label a dirty diff review-ready or execute project checks.

## Cleanup behavior

`removeWorktree` requires current ownership and an exact registered repository/path match. Missing paths and worktrees whose registration or branch changed are rejected without mutation.

Both a pre-check and Git itself must find the worktree clean. The adapter calls `git worktree remove <path>` without `--force`; a failure preserves the ownership record and worktree. Dirty or untracked non-ignored files therefore block removal even if a race occurs after the pre-check.

On success, return the branch and final head. Do not delete the branch, so committed work remains recoverable through normal Git. Only then remove the ownership record. A later cleanup attempt is unrelated/unknown and cannot affect another checkout.

## Verification

Use real temporary repositories with no remotes:

1. Resolve a pinned ref to its full base SHA and create two worktrees for the same task with distinct branches/paths at the same base.
2. Commit different synthetic files concurrently and prove their patches and heads remain independent and contain exact full-index changes.
3. Show that an owned clean worktree can be removed while its branch and commit remain available.
4. Prove tracked modifications and untracked files each produce `clean: false` and block cleanup.
5. Prove the main checkout, a manually created worktree, a missing worktree and a worktree known only to a new manager remain untouched.
6. Prove invalid base input, existing destinations, changed registration and Git failures do not cause forced deletion or ownership adoption.
7. Prove missing trust fails before subprocess execution; inherited Git environment cannot redirect commands; repository hooks and external diff/textconv helpers are not executed.
8. Reject relative or nested worktree roots before creating directories, and round-trip a binary/non-UTF-8 patch as `Buffer` without corruption.
9. Run all existing core tests plus Git integration tests, strict type-check and offline tests locally and on the Linux Node 24/26 CI matrix. Other operating systems remain unverified.

## Open questions

None block this increment. Durable ownership/adoption, active-process interruption and recovery belong to later workflow work.

## Implementation discretion

Split subprocess execution, porcelain parsing and the manager into focused modules where useful. Inject a UUID source in tests if needed. Exact private helpers and error subclasses are flexible; the public shapes and safety invariants above are binding.

See [RFC 0001](0001-architecture.md) for package boundaries and [RFC 0002](0002-task-role-evidence-contracts.md) for revision-bound evidence consumed by later integration.
