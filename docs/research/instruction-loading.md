# Instruction loading across worktrees

## Observation

In a multi-worktree setup a child received initial project instructions from the coordinator's checkout, although its task named another worktree. Merely changing the working directory of shell commands did not prove that the runtime selected the same instruction root. The exact behavior can depend on runtime version and session creation.

## Proposed hybrid

- Keep a short root `AGENTS.md` for project-wide invariants and a map of exceptions.
- Put directory-specific guidance near the files it governs. Keep cross-cutting policies in one canonical document and reference them explicitly.
- For a diff-only review, enumerate changed paths and read all applicable rules, including paths removed or renamed. A shell diff does not guarantee discovery of nested instructions.
- Resolve instructions against the actual task worktree. If the runtime cannot confirm the source, disclose the mismatch and explicitly load the intended policy. Never let a checkout expand permissions.
- If another client needs a fallback instruction file, test symlinks on supported platforms before relying on them. Prefer a short pointer over two maintained copies.

## Prototype acceptance test

Create two synthetic worktrees with distinct harmless markers in root and sibling directories. Start fresh coordinator and child sessions. Record which markers appear before any file access and after reading one nested file. Check directory listings, search, shell-only diffs, renames, branch changes and session resumption separately. A sibling marker appearing unexpectedly is evidence of leakage.

Repeat with the same model, prompts and cache conditions. Measure initial input and cache reads separately from the cost after the first directory access. Do not claim savings merely because the root file was renamed. Confirm behavior against the installed version and [OpenCode documentation](https://opencode.ai/docs/).
