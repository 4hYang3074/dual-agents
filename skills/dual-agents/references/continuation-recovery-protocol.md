# Continuation and recovery

Use this only after a Claude invocation times out, is rate-limited, exhausts quota, becomes unavailable, returns partial work, or loses its normal result.

## Identity

Every invocation is identified by exact `task_id + stage + attempt + plan_base`. A deterministic `job_id` also binds the workspace and SHA-256 of the sanitized prompt. Never choose output because it is the newest file.

Runtime manifests live outside the repository and contain hashes rather than prompt text. Public assistant output may be retained for bounded recovery; hidden reasoning and tool inputs must not be stored.

## Classes

- `COMPLETE`: exact identity, current base, successful terminal result, and substantive final output
- `PARTIAL`: exact identity and substantive public output, but no complete success
- `STALE`: usable output is expired or bound to another current plan base
- `ABSENT`: no exact manifest or substantive output
- `UNSAFE`: identity ambiguity, invalid prompt hash, workspace mismatch, or unsafe input/path

`PARTIAL` is advisory hypothesis input only. `STALE` requires current re-verification. Never use `UNSAFE`. None of these classes grants approval, write authority, a finding, `FIXED`, or `PASS`.

## Retry

Retry at most once with `attempt=2` and a fresh session when a transient failure may plausibly change the outcome. Preserve valid partial output, and let Codex finish independently when safe.

During Stage 1, Codex verifies recovered claims and still presents a complete current plan for separate approval. During Stage 2, partial observations become Codex-owned review candidates and cannot manufacture Claude review coverage.

## Retention

The default retention window is 24 hours. Cleanup runs at invocation boundaries, skips active jobs, and removes only files resolving inside the configured state directory. It never removes repository files or Claude configuration.
