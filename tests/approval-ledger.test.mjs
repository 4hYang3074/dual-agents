import test from "node:test";
import assert from "node:assert/strict";
import { execFile } from "node:child_process";
import { mkdir, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { promisify } from "node:util";
import { consumeApproval, recordApproval } from "../skills/dual-agents/scripts/lib/approval-ledger.mjs";

const execFileAsync = promisify(execFile);

test("approval is exact and single-use", async () => {
  const state = await mkdtemp(path.join(os.tmpdir(), "dual-agents-approval-"));
  const workspace = path.join(state, "workspace");
  await mkdir(workspace);
  const env = { ...process.env, DUAL_AGENTS_STATE_DIR: state };
  const identity = {
    workspace,
    taskId: "task-1",
    planId: "plan-1",
    planVersion: "1.0",
    planBase: "base-1",
    env
  };
  const recorded = await recordApproval(identity);
  const duplicate = await recordApproval(identity);
  assert.equal(duplicate.approvalId, recorded.approvalId);
  const consumed = await consumeApproval(identity);
  assert.equal(consumed.approval.approvalId, recorded.approvalId);
  await assert.rejects(() => consumeApproval(identity), { code: "NO_APPROVAL" });
  await assert.rejects(() => consumeApproval({ ...identity, planBase: "base-2" }), { code: "NO_APPROVAL" });
});

test("concurrent consumers cannot reuse one approval", async () => {
  const state = await mkdtemp(path.join(os.tmpdir(), "dual-agents-concurrent-approval-"));
  const workspace = path.join(state, "workspace");
  await mkdir(workspace);
  const env = { ...process.env, DUAL_AGENTS_STATE_DIR: state };
  const identity = { workspace, taskId: "task-2", planId: "plan-2", planVersion: "1.0", planBase: "base", env };
  await recordApproval(identity);
  const results = await Promise.allSettled([consumeApproval(identity), consumeApproval(identity)]);
  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  assert.equal(results.filter((result) => result.status === "rejected").length, 1);
});

test("separate processes cannot reuse one approval", async () => {
  const state = await mkdtemp(path.join(os.tmpdir(), "dual-agents-process-approval-"));
  const workspace = path.join(state, "workspace");
  await mkdir(workspace);
  const env = { ...process.env, DUAL_AGENTS_STATE_DIR: state };
  const identity = { workspace, taskId: "task-3", planId: "plan-3", planVersion: "1.0", planBase: "base", env };
  await recordApproval(identity);

  const cli = path.resolve("skills", "dual-agents", "scripts", "dual-agents.mjs");
  const args = [
    cli,
    "consume-approval",
    "--workspace", workspace,
    "--task-id", identity.taskId,
    "--plan-id", identity.planId,
    "--plan-version", identity.planVersion,
    "--plan-base", identity.planBase
  ];
  const results = await Promise.allSettled([
    execFileAsync(process.execPath, args, { env }),
    execFileAsync(process.execPath, args, { env })
  ]);

  assert.equal(results.filter((result) => result.status === "fulfilled").length, 1);
  const rejected = results.find((result) => result.status === "rejected");
  assert.ok(rejected);
  assert.match(rejected.reason.stderr, /"code":"NO_APPROVAL"/);
});
