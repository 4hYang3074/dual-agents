# Collaboration contract

## Authority

- Codex is the orchestrator, sole repository writer and executor, verifier, and final delivery agent.
- Claude Code is a read-only independent analyst and reviewer.
- Never run both Agents as writers or let Claude silently fix what it reviews.
- User approval controls execution; Claude or Codex confidence never replaces evidence.

Project instructions and current repository evidence outrank this generic workflow. If project rules materially conflict, stop the conflicting action and explain the conflict.

## Independent reasoning

For material work, both Agents independently inspect requirements, repository reality, architecture, risks, edge cases, and test adequacy before detailed comparison. Do not ask Claude merely to validate Codex's conclusion. Give Claude the requirement and sanitized evidence without Codex's preferred verdict.

Classify planning conclusions as `AGREED`, `PARTIALLY_AGREED`, `DISAGREED`, `CLAUDE_ONLY`, or `CODEX_ONLY`. Single-Agent findings require investigation rather than automatic acceptance or dismissal.

Use this evidence order:

1. Repository behavior
2. Executable tests
3. Observed runtime behavior
4. Static types and contracts
5. Existing architecture
6. Documented requirements
7. Agent reasoning
8. Agent confidence

## Claude handoffs

Planning output should include goal, constraints, unknowns, recommended design, alternatives, risks, acceptance criteria, validation, and likely files.

Review output must use stable IDs and severity:

- `P0`: critical security, privacy, data-loss, or system-wide correctness failure
- `P1`: high-impact bug, broken contract, authorization gap, or likely production failure
- `P2`: meaningful maintainability, performance, test, or edge-case problem
- `P3`: optional improvement

Every finding needs evidence, impact, required outcome, suggested direction, and required validation. Claude's result is advisory; Codex verifies it against the frozen scope.

## Stop conditions

Use at most one normal retry after a transient timeout, rate limit, empty response, or unavailable reviewer. Do not retry a privacy failure, identity ambiguity, or explicit exhausted-quota window immediately. Do not repeat speculative fix loops without new evidence.
