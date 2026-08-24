# Security policy

## Reporting a vulnerability

Please open a private security advisory in the GitHub repository. Do not place secrets, customer data, exploit payloads against third-party systems, or private logs in a public issue.

## Security boundaries

- Claude Code is invoked read-only with `Read`, `Glob`, and `Grep` tools.
- Codex is the only repository writer and executor.
- Repository mutation requires a separate user approval after the current Execution Plan.
- Recovery artifacts are identity-bound and stored outside the repository.
- Sensitive-input scanning is defense in depth, not permission to provide restricted data.

Project rules and platform security controls take precedence over this Skill. Do not use `dual-agents` to bypass sandboxing, repository permissions, organization model allowlists, or provider policy.
