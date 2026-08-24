# Review handoff protocol

## Freeze the scope

Before Claude implementation review, record:

- `task_id`, objective, and acceptance criteria;
- authoritative project instructions;
- `review_base`: commit, diff hash, or explicit working-tree snapshot;
- files included and relevant exclusions;
- validation commands and results;
- known unknowns and requested risk focus.

Claude repeats the inspected scope and evidence actually considered. If reviewed files change afterward, affected findings become `STALE` until rechecked.

Use a fresh non-persistent Claude session. Supply the requirement, frozen source/diff, tests, and validation, but not Codex's preferred verdict or implementation self-justification.

## Finding ledger

Claude assigns IDs such as `CR-001`. Codex owns disposition:

- `OPEN`: unresolved
- `FIXED`: correction and validation verified
- `NO_CHANGE`: invalid, not reproducible, already satisfied, disputed with evidence, or accepted trade-off
- `DEFERRED`: valid non-blocking work postponed with owner, reason, and risk
- `STALE`: reviewed snapshot changed

Each entry records severity, Claude evidence, Codex verification, decision, reviewed base, changes, and validation. Never infer `FIXED` from a changed file or `PASS` from silence, timeout, reviewer unavailability, or one successful command.

Resolve verified `P0` and `P1` before delivery. Resolve `P2` by default unless explicitly accepted or deferred with evidence. `P3` is optional.

## Completion

Codex self-reviews the actual final diff for requirement coverage, unintended changes, temporary code, architecture drift, error handling, type safety, tests, and validation status. Return `PASS` or `FAIL`; correct a `FAIL` before delivery.

Claude's final assessment is advisory. Material unresolved disagreement blocks completion; Claude unavailability alone does not, but incomplete coverage must be disclosed.
