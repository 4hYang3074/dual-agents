import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { invokeClaude, runPreflight } from "../skills/dual-agents/scripts/lib/claude-runner.mjs";
import { cleanupJobs } from "../skills/dual-agents/scripts/lib/job-state.mjs";
import { classifyRecovery } from "../skills/dual-agents/scripts/lib/recovery-classifier.mjs";

const fixture = fileURLToPath(new URL("./fixtures/fake-claude.mjs", import.meta.url));

async function testEnvironment(mode = "success") {
  const root = await mkdtemp(path.join(os.tmpdir(), "dual-agents-fake-"));
  const workspace = path.join(root, "workspace");
  await mkdir(workspace);
  return {
    root: workspace,
    env: {
      ...process.env,
      DUAL_AGENTS_STATE_DIR: path.join(root, "state"),
      DUAL_AGENTS_CLAUDE_BIN: process.execPath,
      DUAL_AGENTS_CLAUDE_PREFIX_ARGS: JSON.stringify([fixture]),
      FAKE_CLAUDE_MODE: mode
    }
  };
}

test("preflight reports installed and authenticated without identity data", async () => {
  const { root, env } = await testEnvironment();
  const result = await runPreflight({ workspace: root, env });
  assert.deepEqual(result, {
    ok: true,
    claudeInstalled: true,
    authenticated: true,
    version: "9.9.9 (Fake Claude Code)",
    failureCode: null
  });
});

test("successful stream becomes COMPLETE and records actual model", async () => {
  const { root, env } = await testEnvironment();
  const identity = { workspace: root, taskId: "task", stage: "planning", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, model: "sonnet", prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, true);
  assert.equal(result.actualModel, "sonnet");
  const classified = await classifyRecovery({ ...identity, currentPlanBase: "base" });
  assert.equal(classified.classification, "COMPLETE");
});

test("failed stream with public text becomes PARTIAL", async () => {
  const { root, env } = await testEnvironment("partial");
  const identity = { workspace: root, taskId: "task", stage: "review", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, model: "opus", prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  const classified = await classifyRecovery({ ...identity, currentPlanBase: "base" });
  assert.equal(classified.classification, "PARTIAL");
});

test("privacy rejection is UNSAFE and does not launch Claude", async () => {
  const { root, env } = await testEnvironment();
  const identity = { workspace: root, taskId: "task", stage: "planning", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, prompt: "-----BEGIN PRIVATE KEY-----" });
  assert.equal(result.classification, "UNSAFE");
  const classified = await classifyRecovery({ ...identity, currentPlanBase: "base" });
  assert.equal(classified.classification, "UNSAFE");
});

test("sensitive Claude output is not returned or persisted", async () => {
  const { root, env } = await testEnvironment("secret");
  const identity = { workspace: root, taskId: "task", stage: "review", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.failureCode, "UNSAFE_OUTPUT");
  assert.equal(result.output, "");
  const classified = await classifyRecovery({ ...identity, currentPlanBase: "base" });
  assert.equal(classified.classification, "UNSAFE");
});

test("retention cleanup removes only expired completed jobs", async () => {
  const { root, env } = await testEnvironment();
  const identity = { workspace: root, taskId: "old-task", stage: "planning", attempt: 1, planBase: "base", env };
  await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  const result = await cleanupJobs(root, { env, now: Date.now() + 48 * 60 * 60 * 1000 });
  assert.equal(result.removed, 1);
  const classified = await classifyRecovery({ ...identity, currentPlanBase: "base" });
  assert.equal(classified.classification, "ABSENT");
});

test("known model errors are classified without exposing stderr", async () => {
  const { root, env } = await testEnvironment("model-error");
  const result = await invokeClaude({ workspace: root, taskId: "model", stage: "planning", attempt: 1, planBase: "base", env, model: "missing", prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.failureCode, "MODEL_UNAVAILABLE");
  assert.equal(result.stderrPresent, true);
  assert.equal(Object.hasOwn(result, "stderr"), false);
});

test("successful exit without a final result is not COMPLETE", async () => {
  const { root, env } = await testEnvironment("empty");
  const identity = { workspace: root, taskId: "empty", stage: "planning", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.failureCode, "EMPTY_RESULT");
  const classified = await classifyRecovery({ ...identity, currentPlanBase: "base" });
  assert.equal(classified.classification, "ABSENT");
});
