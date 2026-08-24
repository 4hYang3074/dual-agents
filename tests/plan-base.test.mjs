import test from "node:test";
import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { mkdtemp, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { computePlanBase } from "../skills/dual-agents/scripts/lib/plan-base.mjs";

test("plan base supports an empty Git repository", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "dual-agents-empty-base-"));
  execFileSync("git", ["init", workspace]);
  await writeFile(path.join(workspace, "untracked.txt"), "content\n");
  const first = await computePlanBase(workspace);
  await writeFile(path.join(workspace, "untracked.txt"), "changed\n");
  const second = await computePlanBase(workspace);
  assert.equal(first.head, "EMPTY_GIT_REPOSITORY");
  assert.match(first.planBase, /^[a-f0-9]{64}$/);
  assert.notEqual(first.planBase, second.planBase);
  execFileSync("git", ["-C", workspace, "add", "untracked.txt"]);
  const firstStaged = await computePlanBase(workspace);
  await writeFile(path.join(workspace, "untracked.txt"), "staged-change\n");
  execFileSync("git", ["-C", workspace, "add", "untracked.txt"]);
  const secondStaged = await computePlanBase(workspace);
  assert.notEqual(firstStaged.planBase, secondStaged.planBase);
});

test("plan base changes with reviewed file content", async () => {
  const workspace = await mkdtemp(path.join(os.tmpdir(), "dual-agents-base-"));
  execFileSync("git", ["init", workspace]);
  execFileSync("git", ["-C", workspace, "config", "user.email", "tests@example.invalid"]);
  execFileSync("git", ["-C", workspace, "config", "user.name", "Dual Agents Tests"]);
  await writeFile(path.join(workspace, "file.txt"), "one\n");
  execFileSync("git", ["-C", workspace, "add", "file.txt"]);
  execFileSync("git", ["-C", workspace, "commit", "-m", "fixture"]);
  const first = await computePlanBase(workspace, ["file.txt"]);
  const firstWithoutScope = await computePlanBase(workspace);
  await writeFile(path.join(workspace, "file.txt"), "two\n");
  const second = await computePlanBase(workspace, ["file.txt"]);
  const secondWithoutScope = await computePlanBase(workspace);
  assert.notEqual(first.planBase, second.planBase);
  assert.notEqual(firstWithoutScope.planBase, secondWithoutScope.planBase);
  assert.equal(first.scopeCount, 1);
});
