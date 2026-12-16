# MaxiCrew

MaxiCrew is a proposed toolkit for coordinating AI development agents across Git repositories, starting with OpenCode.

**Status: design phase.** There is no installable package yet. The first target is a TypeScript monorepo distributed through npm, with a runtime-independent core and an OpenCode plugin.

## Start here

| If you want to... | Read |
| --- | --- |
| Understand the intended workflow | [Vision](docs/vision.md) and [glossary](docs/glossary.md) |
| Evaluate the design | [Architecture](docs/architecture.md) and [RFC 0001](docs/rfc/0001-architecture.md) |
| Try the first milestone when it lands | [Roadmap and acceptance criteria](docs/roadmap.md) |
| Choose a model for a task | [Benchmark results](docs/research/model-benchmarks.md) |
| Understand costs and context | [Subscription accounting](docs/research/subscription-accounting.md) and [instruction loading](docs/research/instruction-loading.md) |
| Help shape the project | [Contributing](CONTRIBUTING.md) and [development workflow](docs/decisions/development-workflow.md) |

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

## Development

The repository contains private TypeScript workspace scaffolding for development. It is not a published package or production build. Use Node.js 22, 24 or 26.

```bash
npm ci
npm run typecheck
npm test
npm run test:offline
```

Installation may access the npm registry. `test:offline` runs Vitest with npm offline mode enabled. The tests use synthetic data and require no provider credentials, Git remote or running AI service.

Design feedback is welcome in [Issues](https://github.com/Maxwellwr/MaxiCrew/issues).

## Licensing proposal

The proposed **source-available** model would permit internal business use and building commercial products with MaxiCrew. Selling MaxiCrew itself or offering its functionality as a commercial service would require a separate agreement. See the [community license draft](LICENSE), [commercial examples](COMMERCIAL.md) and [brand policy draft](TRADEMARK.md). These drafts do not grant rights or announce a release.
