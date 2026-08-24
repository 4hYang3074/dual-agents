# Privacy boundaries

Claude Code is an external model-assisted development tool. Before every call, minimize and sanitize context.

Never provide:

- `.env` contents, credentials, API keys, tokens, cookies, private keys, certificates, or secret-manager exports;
- customer data, resumes, production database rows, confidential attachments, or private prompts;
- unredacted production logs, browser sessions, or unrelated proprietary files.

Prefer source code, contracts, synthetic examples, test fixtures, redacted errors, and the smallest relevant diff.

The runtime scanner rejects high-confidence secret patterns and restricted file names. It is defense in depth, not a guarantee that arbitrary content is safe. Codex remains responsible for context selection.

Run Claude with `--permission-mode plan`, a bounded read-only tool list, `--no-session-persistence`, and no Chrome integration. Claude must not edit repository files, commit, push, deploy, publish, send messages, or make product decisions.

If useful review would require restricted data, skip Claude and record `SKIPPED(privacy)` rather than weakening the boundary.
