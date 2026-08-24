# Privacy

## Data flow

When explicitly invoked, `dual-agents` may send sanitized repository context to the locally authenticated Claude Code CLI. The provider, gateway, account, retention, billing, and regional settings configured for that CLI govern the Claude request.

Codex must minimize context and must not provide Claude with:

- `.env` contents, secrets, credentials, tokens, cookies, private keys, or certificates;
- customer or personal data, production database rows, resumes, or confidential attachments;
- private prompts, unredacted production logs, or unrelated proprietary files.

Use source code, contracts, synthetic fixtures, redacted errors, test evidence, and the smallest relevant diff instead.

## Local state

Runtime metadata is stored outside the target repository:

- Windows: `%LOCALAPPDATA%\DualAgents`
- macOS/Linux: `$XDG_STATE_HOME/dual-agents` or `~/.local/state/dual-agents`

Manifests contain invocation identity, hashes, status, timestamps, and public assistant output needed for bounded recovery. Input prompt text and hidden reasoning are not persisted. The default retention window is 24 hours.

On POSIX systems, the runtime creates state directories with mode `0700` and files with mode `0600`. On Windows, Node.js mode bits do not replace filesystem ACLs; confidentiality depends on the ACL inherited from the user's `%LOCALAPPDATA%` directory.

## No hidden fallback

The workflow does not silently switch providers, models, or cloud services when Claude is unavailable. Partial Claude output remains advisory and cannot become an approval or review verdict.
