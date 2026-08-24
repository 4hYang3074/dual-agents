# Contributing

Keep changes focused on the explicit Claude Code and Codex collaboration workflow.

Before submitting a change:

```bash
npm run validate
```

Tests must use the fake Claude fixture by default. Do not add real credentials, captured prompts, account identifiers, customer data, or live paid Claude calls to CI.

Protocol changes must update the canonical reference and its behavioral tests together. A passing test suite is evidence, not proof of correctness; describe important risks and unverified provider behavior in the pull request.
