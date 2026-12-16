# MaxiCrew

MaxiCrew is a proposed toolkit for coordinating AI development agents across Git repositories, starting with OpenCode.

**Status: design phase.** No installable package is available yet.

## What should travel between projects?

Teams often repeat the same setup for every repository: define who writes code, decide who reviews it, isolate parallel work, and track usage. MaxiCrew aims to package that workflow once while keeping build commands, domain rules, and merge policies in each project.

## Example workflow

1. A coordinator gives an implementer a task, a base commit, and an isolated Git worktree.
2. The implementer runs the project's checks and reports the resulting commit.
3. An independent reviewer checks the diff against the task and reports findings.
4. The coordinator records test results, review outcomes, and usage. The project decides whether to open a pull request or keep the result local.

## Design goals

- **Work with plain Git.** Local development and review should work without a remote, issue tracker, or hosted CI.
- **Keep integrations optional.** An OpenCode plugin is the first planned integration. Hosting services such as GitHub and Gitea should plug in separately.
- **Separate roles from models.** Projects describe the work; users configure the providers and models available to them.
- **Report usage honestly.** Distinguish session tokens from shared subscription quotas. Mark missing or overlapping measurements rather than attributing them to one agent.

## First milestone

Demonstrate the same implementation and review workflow in a local-only Git repository and a hosted repository, without copying agent definitions between them.

Design feedback is welcome in [Issues](https://github.com/Maxwellwr/MaxiCrew/issues).
