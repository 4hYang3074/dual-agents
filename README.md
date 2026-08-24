# dual-agents

`dual-agents` is an explicit-only Codex Skill that coordinates Claude Code and Codex as two independent engineering reviewers. Claude Code stays read-only. Codex remains the sole repository writer, executor, verifier, and delivery agent.

The workflow does not activate when it is merely installed. Start it explicitly:

```text
$dual-agents <your task>
```

## What happens

1. Codex asks which Claude Code model to use.
2. Claude and Codex independently analyze the task.
3. Codex presents one evidence-backed Execution Plan.
4. Nothing is changed until the user separately approves that exact plan.
5. Codex implements and validates the approved scope.
6. Claude reviews the frozen implementation read-only; Codex verifies and dispositions every finding.
7. After final delivery, the workflow automatically deactivates. A later task uses normal Codex unless the user invokes `$dual-agents` again.

Installing this repository does not install Claude Code, create a Claude account, provide model access, or grant usage quota.

Each invocation is bound to one task. Completing Stage 2, including Claude review, verified corrections, final checks, and delivery, closes that workflow instance. Saved approval and recovery records do not keep dual-agent mode active.

## Requirements

- Codex with Skill support
- Node.js 18 or newer
- Claude Code CLI installed and authenticated
- Git for repository-aware plan bases

On Windows, use the native Claude Code executable. Recent Node.js releases do not safely launch every npm-generated `.cmd`/`.bat` shim without a shell, and this runtime intentionally does not enable shell execution for user-controlled model arguments. If preflight returns `WINDOWS_SHIM_UNSUPPORTED`, install the native Claude Code build or configure `DUAL_AGENTS_CLAUDE_BIN` plus `DUAL_AGENTS_CLAUDE_PREFIX_ARGS` to point directly to a trusted executable and entrypoint.

Confirm the local tools:

```bash
node --version
claude --version
claude auth status
git --version
```

## Install

The simplest route is to ask Codex's built-in `$skill-installer` to install the `skills/dual-agents` folder from this repository. After installation, start a new Codex task so the new Skill is discovered.

For local development, clone this repository and validate it:

```bash
npm run validate
```

The repository is also packaged as a skills-only Codex Plugin through `.codex-plugin/plugin.json` for local marketplace testing and future plugin-directory distribution.

## Model selection

At activation, Codex asks the user to choose Default, Sonnet, Opus, Haiku, separate planning/review models, or a custom Claude model name. Selection starts the workflow immediately without a second confirmation screen.

The user can later say, for example, "change Claude to Sonnet" or "use Opus for review." A normal change applies to the next Claude call. "Switch immediately" cancels the active call and starts a fresh one with the requested model.

## Privacy boundary

Claude Code is an external development tool. This Skill sends only the context that Codex selects for Claude's read-only analysis or review. Do not send secrets, `.env` contents, credentials, customer data, private logs, or confidential attachments. See [PRIVACY.md](PRIVACY.md).

## Scope

This project supplies an engineering collaboration workflow. It does not modify a product's model, prove an implementation correct, or bypass project instructions, user approvals, provider restrictions, or repository permissions.

## License

MIT
