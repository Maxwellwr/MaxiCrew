# TypeScript workspace and offline CI design

**Issue:** #2, Bootstrap the TypeScript workspace and offline CI  
**Base:** `origin/main` at `04312e2ecd78fa7457bbfc85945d417830c3a505`  
**Status:** Proposed for maintainer approval

## Intent

Establish the smallest useful development foundation that later task, role and evidence contracts can build on. A clean checkout must install from a committed lockfile, type-check and run tests without provider credentials or network access during the test phase.

## Goals

- Establish npm workspaces with an initial private `packages/core` workspace.
- Support the maintained Node.js LTS lines: 22, 24 and 26. Node.js 20 is end-of-life and is not supported.
- Use TypeScript for source and static checks.
- Use Vitest as the test runner, as selected by the maintainer.
- Commit the npm lockfile and provide root scripts for installation consumers, type-checking and tests.
- Add continuous integration that runs the checks on every supported Node.js line without provider credentials.
- Include a meaningful offline test with synthetic input and an observable expected result, proving that the workspace and test runner work without an SDK, remote repository, credentials or production service. A trivially true assertion does not satisfy this goal.
- Document the supported runtime versions and local development commands in `README.md`, and update design-only statements in `AGENTS.md` when real scripts exist.
- Keep all packages private and make no release or npm namespace decision.

## Non-goals

- Implementing task, role, review evidence or runtime contracts from issue #3.
- Adding an OpenCode SDK, Git adapter, CLI behavior or network integration.
- Adding linting, formatting, coverage thresholds or release automation.
- Publishing packages or selecting an npm namespace.
- Promising that `npm ci` works on a machine whose npm cache has never been populated.

## Anti-goals

- A green check that requires a hosted service, account, token or private repository.
- Treating a smoke test as proof of runtime behavior or independent review.
- Introducing production APIs merely to give the test runner something to test.
- Mixing unrelated documentation or licensing changes into this task.

## Constraints

- Follow the package boundaries proposed in RFC 0001 while keeping core independent of runtime, Git host, credentials, model names and project domain.
- Use only synthetic fixtures and do not record local paths, credentials or session identifiers.
- Keep the change on branch `task/2-typescript-workspace` in its own worktree.
- Report the checks that actually ran. A later runtime review must be independent of the author.
- Do not merge or publish without maintainer approval.

## Approaches

### Selected: npm workspaces, TypeScript and Vitest

Use npm workspaces and the committed npm lockfile. Add Vitest with TypeScript support and Node type declarations as development dependencies. Keep the initial core package private and limit source code to a replaceable smoke fixture. Run Vitest in non-watch mode locally and in CI.

This provides the requested full test toolchain and useful future test capabilities. Its cost is a larger dependency tree than Node's built-in test runner and the need to maintain those dependencies.

### Alternative: Node's built-in test runner

Use `node:test` with TypeScript and no Vitest dependency. This would minimize the dependency tree and offline installation requirements, but the maintainer selected Vitest instead.

### Alternative: bootstrap all development tools at once

Add linting, formatting, coverage and release tooling together with the workspace. This was rejected because issue #2 does not define policies for those tools and the additional configuration would obscure the acceptance criteria.

## Proposed structure

- Root `package.json`: private workspace root, supported Node engines, development dependencies and root scripts.
- Root `package-lock.json`: reproducible dependency resolution.
- Root TypeScript configuration and Vitest configuration, with workspace-specific configuration only where needed.
- `packages/core/package.json`: private working package name, explicitly not a publication decision.
- `packages/core/src` and `packages/core/test`: a minimal synthetic smoke fixture; no task or runtime contract.
- `.github/workflows/ci.yml`: checkout, Node setup, `npm ci`, type-check and offline test for Node 22, 24 and 26.
- `.gitignore`: generated output, dependency directories and test artifacts.
- `README.md`: development prerequisites and commands, while retaining the design-phase status.
- `AGENTS.md`: replace the statement that no install, build or test scripts exist with accurate current guidance; do not commit or refer to the local handoff note.

## Verification

For the local Node.js 24 environment, record the results of:

1. A clean installation using `npm ci` and the committed lockfile.
2. Type-checking through the root script.
3. A non-watch Vitest run with npm offline mode enabled and no provider credentials supplied.
4. A repeated test run to confirm that no generated files or credentials are required.

CI must run the same lockfile installation, type-check and offline test steps on Node.js 22, 24 and 26. Installation may use the package registry; the test phase must not require network access. No test may assert that a developer's local environment lacks credentials.

The change is complete only when the resulting base and head revisions, exact commands and outcomes are reported. CI configuration is not evidence that hosted CI ran unless its actual result is available.

## Builder discretion

The builder may choose compatible locked dependency versions, ordinary TypeScript compiler settings and the smallest meaningful synthetic fixture that avoids establishing a production API. The test must exercise an actual transformation or module boundary rather than only assert a constant. Any additional workspace, public API, network requirement or development tool requires a design change.
