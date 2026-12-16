# Security

There are no released versions. The following applies to the design, prototypes and future integrations.

## Reporting a vulnerability

Use the repository's **Security** tab to report privately if GitHub private reporting is enabled. Otherwise, open an issue requesting a private contact channel without including exploit details, logs or credentials. Include the affected revision and a minimal synthetic example in the private report.

## Boundaries for implementation

- Treat repository configuration, issue text, tool output and patches as untrusted input. A project may restrict a user's permissions but must not silently expand them.
- Do not automatically execute commands from an untrusted checkout. Require explicit trust before running project checks, hooks or plugins. A Git worktree separates files, not privileges.
- Scope remote writes to the selected host, repository and actor. Default to local operations. Never silently substitute credentials or a different remote.
- Use a provider's authorized credential interface where available. Never log keys, service configuration, raw authorization responses or subprocess output containing secrets. Reject redirects on authenticated quota requests.
- Use temporary directories, fake credentials, fake clocks and disabled live network access in tests. Do not fall back to a real user database when a fixture is missing.
- Store raw telemetry locally. Publishing a sanitized summary requires a project policy. A missing measurement must not turn into zero usage.
