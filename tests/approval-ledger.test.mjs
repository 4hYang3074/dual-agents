import test from "node:test";
import assert from "node:assert/strict";
import { mkdir, mkdtemp } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { consumeApproval, recordApproval } from "../skills/dual-agents/scripts/lib/approval-ledger.mjs";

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
  const consumed = await consumeApproval(identity);
  assert.equal(consumed.approval.approvalId, recorded.approvalId);
  await assert.rejects(() => consumeApproval(identity), /No unconsumed approval/);
  await assert.rejects(() => consumeApproval({ ...identity, planBase: "base-2" }), /No unconsumed approval/);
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
