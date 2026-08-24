import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp, readdir, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { invokeClaude, runPreflight } from "../skills/dual-agents/scripts/lib/claude-runner.mjs";
import { cleanupJobs, createJob, jobsRoot, releaseJobLock } from "../skills/dual-agents/scripts/lib/job-state.mjs";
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

function classification(identity, result, currentPlanBase = identity.planBase) {
  return classifyRecovery({ ...identity, promptHash: result.promptHash, currentPlanBase });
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

test("preflight fails closed when a required CLI flag is absent", async () => {
  const { root, env } = await testEnvironment("missing-flag");
  const result = await runPreflight({ workspace: root, env });
  assert.equal(result.ok, false);
  assert.equal(result.failureCode, "UNSUPPORTED_CLI");
  assert.deepEqual(result.missingFlags, ["--no-chrome"]);
});

test("successful stream becomes COMPLETE and records initialized primary model", async () => {
  const { root, env } = await testEnvironment();
  const identity = { workspace: root, taskId: "task", stage: "planning", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, model: "sonnet", prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, true);
  assert.equal(result.actualModel, "sonnet");
  assert.equal(result.sessionVerified, true);
  assert.equal(result.modelMismatch, false);
  assert.equal((await classification(identity, result)).classification, "COMPLETE");
});

test("failed stream with public text becomes PARTIAL", async () => {
  const { root, env } = await testEnvironment("partial");
  const identity = { workspace: root, taskId: "task", stage: "review", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, model: "opus", prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal((await classification(identity, result)).classification, "PARTIAL");
});

test("partial recovery preserves ordered assistant segments", async () => {
  const { root, env } = await testEnvironment("multi-partial");
  const identity = { workspace: root, taskId: "multi", stage: "review", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.match(result.output, /Independent advisory result[\s\S]*Second advisory segment/);
  assert.equal((await classification(identity, result)).classification, "PARTIAL");
});

test("corrected prompt at the same attempt is classified by exact prompt hash", async () => {
  const { root, env } = await testEnvironment();
  const identity = { workspace: root, taskId: "corrected", stage: "planning", attempt: 1, planBase: "base", env };
  const unsafe = await invokeClaude({ ...identity, prompt: "-----BEGIN PRIVATE KEY-----" });
  assert.equal(unsafe.classification, "UNSAFE");
  const corrected = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.equal(corrected.ok, true);
  assert.equal((await classification(identity, corrected)).classification, "COMPLETE");
});

test("sensitive Claude output is not returned or persisted", async () => {
  const { root, env } = await testEnvironment("secret");
  const identity = { workspace: root, taskId: "secret", stage: "review", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.failureCode, "UNSAFE_OUTPUT");
  assert.equal(result.output, "");
  assert.equal((await classification(identity, result)).classification, "UNSAFE");
});

test("retention cleanup removes expired completed jobs", async () => {
  const { root, env } = await testEnvironment();
  const identity = { workspace: root, taskId: "old-task", stage: "planning", attempt: 1, planBase: "base", env };
  const invocation = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  const result = await cleanupJobs(root, { env, now: Date.now() + 48 * 60 * 60 * 1000 });
  assert.equal(result.removed, 1);
  assert.equal((await classification(identity, invocation)).classification, "ABSENT");
});

test("cleanup bounds manifest-less and corrupt job directories", async () => {
  const { root, env } = await testEnvironment();
  const directory = jobsRoot(root, env);
  await mkdir(directory, { recursive: true });
  for (let index = 0; index < 5; index += 1) {
    const child = path.join(directory, `stray-${index}`);
    await mkdir(child);
    if (index % 2 === 0) await writeFile(path.join(child, "manifest.json"), "not-json");
  }
  const result = await cleanupJobs(root, { env, jobCap: 2 });
  assert.equal(result.removed, 3);
  assert.equal((await readdir(directory)).length, 2);
});

test("concurrent cleanup tolerates directories removed after enumeration", async () => {
  const { root, env } = await testEnvironment();
  const directory = jobsRoot(root, env);
  await mkdir(directory, { recursive: true });
  for (let index = 0; index < 8; index += 1) await mkdir(path.join(directory, `race-${index}`));
  await Promise.all([
    cleanupJobs(root, { env, jobCap: 0 }),
    cleanupJobs(root, { env, jobCap: 0 })
  ]);
  assert.deepEqual(await readdir(directory), []);
});

test("unrelated corrupt state does not wedge a healthy identity", async () => {
  const { root, env } = await testEnvironment();
  const identity = { workspace: root, taskId: "healthy", stage: "planning", attempt: 1, planBase: "base", env };
  const invocation = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  const corrupt = path.join(jobsRoot(root, env), "unrelated-corrupt");
  await mkdir(corrupt);
  await writeFile(path.join(corrupt, "manifest.json"), "{");
  assert.equal((await classification(identity, invocation)).classification, "COMPLETE");
});

test("known model errors are classified without exposing stderr", async () => {
  const { root, env } = await testEnvironment("model-error");
  const result = await invokeClaude({ workspace: root, taskId: "model", stage: "planning", attempt: 1, planBase: "base", env, model: "missing", prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.failureCode, "MODEL_UNAVAILABLE");
  assert.equal(result.stderrPresent, true);
  assert.equal(Object.hasOwn(result, "stderr"), false);
});

test("pre-init transient failures preserve their actionable classification", async () => {
  const { root, env } = await testEnvironment("preinit-rate-limit");
  const identity = { workspace: root, taskId: "rate-limit", stage: "planning", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.status, "failed");
  assert.equal(result.failureCode, "RATE_LIMIT");
  assert.equal((await classification(identity, result)).classification, "ABSENT");
});

test("re-running an exact identity clears artifacts from the prior run", async () => {
  const { root, env } = await testEnvironment();
  const identity = { workspace: root, taskId: "rerun", stage: "planning", attempt: 1, planBase: "base", env };
  const first = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.equal((await classification(identity, first)).classification, "COMPLETE");

  env.FAKE_CLAUDE_MODE = "preinit-rate-limit";
  const second = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.equal(second.failureCode, "RATE_LIMIT");
  assert.equal((await classification(identity, second)).classification, "ABSENT");
});

test("identical job identities cannot run concurrently", async () => {
  const { root, env } = await testEnvironment();
  const identity = {
    workspace: root,
    taskId: "locked",
    stage: "review",
    attempt: 1,
    planBase: "base",
    promptHash: "prompt-hash",
    requestedModel: "default",
    env
  };
  const first = await createJob(identity);
  await assert.rejects(() => createJob(identity), { code: "JOB_ALREADY_RUNNING" });
  await releaseJobLock(first.directory, first.lockOwner);
});

test("invalid command configuration fails before creating job state", async () => {
  const { root, env } = await testEnvironment();
  env.DUAL_AGENTS_CLAUDE_PREFIX_ARGS = "not-json";
  await assert.rejects(
    () => invokeClaude({ workspace: root, taskId: "bad-config", stage: "planning", attempt: 1, planBase: "base", env, prompt: "Review the synthetic fixture." }),
    { code: "INVALID_CLAUDE_COMMAND_CONFIG" }
  );
  await assert.rejects(() => readdir(jobsRoot(root, env)), { code: "ENOENT" });
});

test("successful exit without a final result is ABSENT, not COMPLETE", async () => {
  const { root, env } = await testEnvironment("empty");
  const identity = { workspace: root, taskId: "empty", stage: "planning", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.failureCode, "EMPTY_RESULT");
  assert.equal((await classification(identity, result)).classification, "ABSENT");
});

test("unverified session restrictions fail closed", async () => {
  const { root, env } = await testEnvironment("unrestricted");
  const result = await invokeClaude({ workspace: root, taskId: "unsafe-session", stage: "review", attempt: 1, planBase: "base", env, prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.failureCode, "UNVERIFIED_SESSION_RESTRICTIONS");
});

test("requested model mismatch is surfaced programmatically", async () => {
  const { root, env } = await testEnvironment("mismatch");
  const result = await invokeClaude({ workspace: root, taskId: "mismatch", stage: "planning", attempt: 1, planBase: "base", env, model: "opus", prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.actualModel, "claude-sonnet-fake");
  assert.equal(result.modelMismatch, true);
  assert.equal(result.failureCode, "MODEL_MISMATCH");
});

test("oversize stream terminates deterministically without accepting a later result", async () => {
  const { root, env } = await testEnvironment("oversize");
  const identity = { workspace: root, taskId: "oversize", stage: "review", attempt: 1, planBase: "base", env };
  const result = await invokeClaude({ ...identity, maxOutputBytes: 1024, prompt: "Review the synthetic fixture." });
  assert.equal(result.ok, false);
  assert.equal(result.failureCode, "OUTPUT_LIMIT");
  assert.doesNotMatch(result.output, /small result/);
  assert.equal((await classification(identity, result)).classification, "PARTIAL");
});

test("current prompt on a changed base is STALE", async () => {
  const { root, env } = await testEnvironment();
  const identity = { workspace: root, taskId: "stale", stage: "planning", attempt: 1, planBase: "old-base", env };
  const result = await invokeClaude({ ...identity, prompt: "Review the synthetic fixture." });
  assert.equal((await classification(identity, result, "new-base")).classification, "STALE");
});
