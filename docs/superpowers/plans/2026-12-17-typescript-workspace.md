# TypeScript Workspace and Offline CI Implementation Plan

> **For agentic workers:** REQUIRED SUB-SKILL: Use superpowers:subagent-driven-development or superpowers:executing-plans to implement this plan task-by-task. Steps use checkbox (`- [ ]`) syntax for tracking.

**Goal:** Establish a private TypeScript npm workspace with a committed lockfile, meaningful Vitest offline coverage and least-privilege CI for issue #2.

**Architecture:** One root npm workspace contains only the initial `packages/core` package. TypeScript performs static checks without emitting build artifacts; Vitest runs a small internal transformation over synthetic data. GitHub Actions repeats lockfile installation, type-checking and offline tests on every supported Node.js LTS line.

**Tech Stack:** npm workspaces, TypeScript, Vitest, Node.js 24/26, GitHub Actions

**Spec:** `docs/superpowers/specs/2026-12-17-typescript-workspace-design.md`

## Global Constraints

- Support Node.js `^24.0.0 || ^26.0.0`; Node.js 22 support was withdrawn by maintainer decision during implementation.
- Set `private: true` on the root and initial core package. Do not publish or add release automation.
- Keep core independent of runtime, Git host, credentials, model names and project domain.
- Use only synthetic fixtures. Tests must not require network, a running AI service, a Git remote or provider credentials.
- Installation may access the package registry; the test phase must work with npm offline mode enabled.
- Do not implement issue #3 contracts or add linting, formatting, coverage thresholds or additional workspaces.
- Update `README.md` and `AGENTS.md` to describe only commands and capabilities that actually exist.
- Record the base, final head, exact commands and actual outcomes. Do not claim hosted CI ran without its result.

## Review Focus

- Empty synthetic input must produce a defined empty summary rather than `NaN` or an exception; pinned by Task 1's empty-input test.
- Unsupported Node.js release lines must not be silently included; pinned by Task 1's exact `engines` range and `.npmrc`, and exercised by Task 2's supported-version matrix.
- CI must not acquire write permission or provider credentials; pinned by Task 2's explicit workflow permissions and environment-free steps.
- Non-interactive test commands must terminate instead of entering watch mode; pinned by Task 1's `vitest run` script and Task 2's CI invocation.
- A clean checkout must not read real user agent state or an existing npm cache; pinned by Task 3's temporary `HOME` and cache verification.

---

### Task 1: Workspace and Meaningful Offline Test

**Files:**
- Create: `package.json`
- Create: `.npmrc`
- Create: `tsconfig.json`
- Create: `vitest.config.ts`
- Create: `packages/core/package.json`
- Create: `packages/core/src/testing/offline-smoke.ts`
- Create: `packages/core/test/offline-smoke.test.ts`
- Create: `.gitignore`
- Create: `package-lock.json`

**Interfaces:**
- Consumes: no existing code or runtime SDK.
- Produces: internal, non-public `summarizeFixtureValues(values: readonly number[]): { count: number; total: number }`; root commands `npm run typecheck`, `npm test` and `npm run test:offline`.

- [ ] **Step 1: Create the workspace configuration and failing test**

Configure root package `maxicrew-workspace` with `private: true`, `workspaces: ["packages/*"]`, `type: "module"`, the exact Node engine range from Global Constraints and scripts:
- `typecheck`: `tsc --project tsconfig.json`
- `test`: `vitest run`
- `test:offline`: `npm --offline test`

Set `.npmrc` to `engine-strict=true`. Configure strict, no-emit TypeScript with an ES2022 target, ESNext modules, bundler module resolution and Node 24 types. Include `packages/**/*.ts` and `vitest.config.ts`. Configure Vitest to include `packages/*/test/**/*.test.ts` and disable watch mode. Create private, version `0.0.0`, type-module package `@maxicrew/core` as a working name only.

Write `offline-smoke.test.ts` with two tests before creating its source import:
- `summarizeFixtureValues([2, 3, 5])` deeply equals `{ count: 3, total: 10 }`.
- `summarizeFixtureValues([])` deeply equals `{ count: 0, total: 0 }`.

Ignore `node_modules/`, `dist/`, `coverage/` and `.vitest/`.

- [ ] **Step 2: Install and lock the selected development dependencies**

Run: `npm install --save-dev typescript vitest @types/node@^24`

Expected: root `package-lock.json` is generated; all packages remain private and no publish configuration or credential is added.

- [ ] **Step 3: Run the test to verify it fails**

Run: `npm test`

Expected: FAIL because `packages/core/src/testing/offline-smoke.ts` does not exist; the empty-input and aggregation tests do not pass spuriously.

- [ ] **Step 4: Implement the minimal internal transformation**

Create `summarizeFixtureValues(values: readonly number[]): { count: number; total: number }` in `packages/core/src/testing/offline-smoke.ts`. Return the input length and the sum using zero as the empty-sum identity. Do not export it from a package entry point or add a package `exports` map.

- [ ] **Step 5: Run the tests to verify they pass**

Run: `npm test`

Expected: PASS, 2 tests, 0 failures, and the process exits without watch mode.

- [ ] **Step 6: Verify static types and explicit offline execution**

Run: `npm run typecheck`

Expected: PASS with no TypeScript errors.

Run: `npm run test:offline`

Expected: PASS, the same 2 tests, with npm offline mode enabled and no provider credentials supplied.

- [ ] **Step 7: Commit the tested workspace**

```bash
git add .gitignore .npmrc package.json package-lock.json tsconfig.json vitest.config.ts packages/core
git commit -m "Bootstrap the TypeScript workspace and offline tests"
```

### Task 2: Least-Privilege CI Matrix

**Files:**
- Create: `.github/workflows/ci.yml`

**Interfaces:**
- Consumes: root `npm ci`, `npm run typecheck` and `npm run test:offline` commands from Task 1.
- Produces: a CI workflow named `CI` that runs on pushes to `main` and on pull requests.

- [ ] **Step 1: Add the CI workflow**

Use `actions/checkout@v4` and `actions/setup-node@v4` on `ubuntu-latest`. Set top-level `permissions: contents: read`, disable credential persistence in checkout, and use a fail-fast Node.js matrix containing exactly `24` and `26`. For every matrix entry, run in order:
1. `npm ci`
2. `npm run typecheck`
3. `npm run test:offline`

Enable setup-node's npm dependency cache using `package-lock.json`. Add no secrets, environment credentials, publication, merge or write steps.

- [ ] **Step 2: Check workflow structure and local equivalents**

Run: `git diff --check`

Expected: PASS with no whitespace errors.

Inspect the rendered workflow diff and confirm all three commands are inside the matrix job, `persist-credentials: false` is present and the only permission is `contents: read`.

Run locally on the available Node.js 24 environment: `npm ci && npm run typecheck && npm run test:offline`

Expected: PASS; record this as local verification only, not as hosted CI evidence.

- [ ] **Step 3: Commit CI separately**

```bash
git add .github/workflows/ci.yml
git commit -m "Add offline CI across supported Node versions"
```

### Task 3: Accurate Contributor Guidance and Clean-Checkout Verification

**Files:**
- Modify: `README.md`
- Modify: `AGENTS.md`

**Interfaces:**
- Consumes: the implemented commands and Node.js support policy from Tasks 1 and 2.
- Produces: reproducible contributor instructions and a final verification record for review.

- [ ] **Step 1: Update development documentation**

In `README.md`, retain the design-phase and no-released-package statements. Add a Development section documenting Node.js 24 or 26 and:
```bash
npm ci
npm run typecheck
npm test
npm run test:offline
```
Explain that installation may use the registry, while `test:offline` enables npm offline mode and needs no provider credentials. Do not claim a build, CLI, plugin or published API exists.

In `AGENTS.md`, replace the blanket statement that no install, build or test scripts exist with the actual type-check and test commands. State that no production build or release is available. Keep all other project constraints intact and do not mention the local handoff file.

- [ ] **Step 2: Check documentation consistency and formatting**

Run: `git diff --check && git diff -- README.md AGENTS.md`

Expected: no whitespace errors; documented commands exactly match root scripts; Node versions match `package.json`; design-only statements are not presented as released functionality.

- [ ] **Step 3: Commit the documentation**

```bash
git add README.md AGENTS.md
git commit -m "Document workspace development and offline checks"
```

- [ ] **Step 4: Verify the committed result from a clean temporary checkout**

Create a fresh temporary directory under `/tmp/opencode`, clone the current branch there without hardlinks, and create fresh temporary `HOME` and npm-cache directories inside it. From the clean checkout, with those variables set for every command, run:
```bash
npm ci
npm run typecheck
npm run test:offline
npm run test:offline
```

Expected: all commands PASS from the committed lockfile; both offline runs execute 2 tests with 0 failures; no real user agent state, existing npm cache, Git remote operation or provider credential is used.

- [ ] **Step 5: Record review boundaries**

Run in the task worktree: `git status --short --branch && git log --oneline --decorate origin/main..HEAD`

Expected: clean worktree; base remains `04312e2ecd78fa7457bbfc85945d417830c3a505`; only issue #2 commits are present. Record the final head and exact local results. State explicitly that hosted CI and independent review remain unverified until observed.
