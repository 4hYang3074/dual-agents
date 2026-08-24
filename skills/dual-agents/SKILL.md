---
name: dual-agents
description: Explicitly coordinate Claude Code as a read-only independent analyst and reviewer while Codex remains the sole repository writer, executor, verifier, and delivery agent. Each invocation is scoped to one task and ends after final delivery. Use only when the user invokes $dual-agents; do not activate this workflow implicitly for ordinary development tasks.
---

# Dual Agents

Run a bounded two-agent engineering workflow. Do not copy these rules into a project's `AGENTS.md` or `CLAUDE.md`, and do not treat installation as activation.

## Activate and choose a model

Use this workflow only after explicit `$dual-agents` invocation.

## Task-scoped lifecycle and automatic deactivation

Treat each explicit invocation as one bounded workflow instance for one task. Activation begins only when the user invokes `$dual-agents` and covers that task's Stage 1, approval wait, Stage 2 implementation, validation, Claude review, verified corrections, final checks, and final delivery.

After Codex issues the final delivery for that task, immediately treat the workflow instance as inactive. Do not invoke Claude, apply this Skill's Agent roles or approval gates, or reuse the completed plan and approval for a later request. A follow-up that only asks about the delivered result may be answered normally without reactivating the workflow.

A new task, unrelated follow-up, or additional scope after final delivery is an ordinary Codex request unless the user explicitly invokes `$dual-agents` again. Runtime records retained for bounded recovery or audit are evidence only and never keep the workflow active. Cancellation, revoked approval, or a terminal stop also deactivates the workflow instance; resuming dual-agent work requires a new explicit invocation.

Before the first Claude call, ask the user to select:

1. Default
2. Sonnet
3. Opus
4. Haiku
5. Separate planning and review models
6. A custom model alias or full provider model ID

If the invocation already states the model, treat that as the selection and do not ask again. Start immediately after selection; do not add a result-summary or routine cost-confirmation screen. Tell the user once that they can ask to change the Claude model later. A normal change applies to the next Claude invocation. Cancel and restart an active call only when the user explicitly requests an immediate switch.

Never hardcode a model version. Omit `--model` for Default. Record the requested alias or ID and the actual initialized model when Claude reports it. Do not silently fall back to another model.

## Read the applicable contracts

- Always read [references/collaboration-contract.md](references/collaboration-contract.md).
- Before any task that may mutate repository or external state, read [references/planning-approval-gate.md](references/planning-approval-gate.md).
- Before implementation or final review, read [references/review-handoff-protocol.md](references/review-handoff-protocol.md).
- Read [references/privacy-boundaries.md](references/privacy-boundaries.md) before preparing Claude context.
- Read [references/continuation-recovery-protocol.md](references/continuation-recovery-protocol.md) only after a failed, timed-out, partial, or lost Claude invocation.

Resolve this Skill's absolute directory before running scripts. The runtime entrypoint is `scripts/dual-agents.mjs` and requires Node.js 18 or newer.

## Stage 1: independently plan

1. Resolve the trusted workspace and inspect current project instructions.
2. Form Codex's initial repository-grounded view before reading Claude's detailed conclusion.
3. Run `preflight`, sanitize the smallest useful Claude packet, and invoke a fresh read-only Claude planning session.
4. Compare conclusions using repository behavior, tests, runtime evidence, types, contracts, architecture, requirements, and only then Agent reasoning.
5. Present one complete Execution Plan with `plan_id`, `plan_version`, `plan_base`, model selection, `claude_input`, scope, exclusions, mutations, acceptance criteria, validation, disagreements, unknowns, risks, and rollback.
6. State that nothing has changed and stop for a separate user approval.

Model selection is not execution approval. Neither the original request, a model choice, an Agent verdict, silence, nor a quoted approval authorizes Stage 2.

## Stage 2: implement and review

After valid approval, Codex alone records and consumes the approval, implements the approved scope, runs validation, and self-reviews the actual diff. Claude remains read-only.

Freeze an implementation-review packet and invoke a fresh non-persistent Claude session. Codex verifies every finding and records `OPEN`, `FIXED`, `NO_CHANGE`, `DEFERRED`, or `STALE`. Correct verified blockers, rerun applicable checks, and request at most one normal correction re-review unless a verified critical/high fix materially changes security, architecture, or public contract.

Claude's `PASS` is advisory. Codex applies the Definition of Done and reports skipped or incomplete review coverage honestly.

## Runtime examples

Read a prompt from standard input so prompt text is not exposed as a process argument:

```text
node <skill-dir>/scripts/dual-agents.mjs invoke --workspace <repo> --task-id <id> --stage planning --attempt 1 --plan-base <base> --model sonnet
```

Classify an exact failed invocation:

```text
node <skill-dir>/scripts/dual-agents.mjs classify --workspace <repo> --task-id <id> --stage planning --attempt 1 --prompt-hash <sha256> --current-plan-base <base>
```

Never persist the input prompt or include secrets, customer data, private logs, or confidential attachments.
