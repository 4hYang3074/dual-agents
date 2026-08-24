# Changelog

## 0.1.1 - 2026-08-24

- Scope every explicit `$dual-agents` invocation to one task.
- Automatically deactivate the workflow after Stage 2 review, corrections, final checks, and delivery.
- Require a new explicit invocation before dual-agent rules can apply to a later task.
- Clarify that retained recovery and approval records never keep the workflow active.

## 0.1.0 - 2026-08-24

- Initial explicit-only `$dual-agents` Skill and Codex Plugin package.
- User-selected Claude model at activation with natural-language switching for later calls.
- Two-stage planning and execution approval gate.
- Read-only Claude runner with identity-bound recovery metadata.
- Codex-owned review finding ledger and deterministic test fixtures.
