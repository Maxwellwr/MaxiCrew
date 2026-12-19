# Working on MaxiCrew

MaxiCrew is in design. Start with `README.md`, `docs/roadmap.md` and the relevant RFC. Describe proposals as proposals. After `npm ci`, run `npm run typecheck` and `npm test`; use `npm run test:offline` to run the tests with npm offline mode enabled. There is no production build or release yet.

- Use English for project files, commits, issues and pull requests. Follow the user's language in conversation.
- Keep core contracts independent of the runtime, Git host, credentials, model names and project domain. Plain Git without a remote is a supported target.
- Before editing, check the branch, base, worktree and local instructions. For diff-only reviews, explicitly read applicable instructions for changed paths. Never assume that a child's working directory selects its instructions.
- Keep each task on its own branch. Preserve unrelated work. Record the base and head for review. Do not merge or publish packages without maintainer approval.
- Never copy private repository content, service credentials, local paths, session IDs or raw transcripts into public artifacts. Use synthetic fixtures. See `SECURITY.md`.
- For documentation, check links, numerical claims and consistency across the README, roadmap and RFCs. For future code, test behavior at the relevant adapter boundary and report what actually ran.
- A runtime reviewer must be independent of the author. Do not treat successful checks as proof of review.

For terminology and the initial task sequence see `docs/glossary.md` and `docs/decisions/development-workflow.md`.
