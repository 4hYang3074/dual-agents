import test from "node:test";
import assert from "node:assert/strict";
import { mkdtemp, readFile, stat } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { ensureDirectory, workspaceStateDir } from "../skills/dual-agents/scripts/lib/state-dir.mjs";

test("skill is explicit-only, task-scoped, and keeps workflow rules out of project instruction files", async () => {
  const root = process.cwd();
  const metadata = await readFile(path.join(root, "skills", "dual-agents", "agents", "openai.yaml"), "utf8");
  const skill = await readFile(path.join(root, "skills", "dual-agents", "SKILL.md"), "utf8");
  assert.match(metadata, /allow_implicit_invocation:\s*false/);
  assert.match(skill, /Use this workflow only after explicit `\$dual-agents` invocation/);
  assert.match(skill, /do not treat installation as activation/);
  assert.match(skill, /each explicit invocation as one bounded workflow instance for one task/i);
  assert.match(skill, /After Codex issues the final delivery for that task, immediately treat the workflow instance as inactive/);
  assert.match(skill, /unless the user explicitly invokes `\$dual-agents` again/);
  assert.match(skill, /records retained for bounded recovery or audit are evidence only and never keep the workflow active/);
});

test("repository does not install always-on AGENTS or CLAUDE rules", async () => {
  const root = process.cwd();
  for (const name of ["AGENTS.md", "CLAUDE.md"]) {
    await assert.rejects(() => readFile(path.join(root, name), "utf8"), { code: "ENOENT" });
  }
});

test("runtime state cannot be configured inside the target repository", () => {
  const workspace = process.cwd();
  assert.throws(
    () => workspaceStateDir(workspace, { ...process.env, DUAL_AGENTS_STATE_DIR: path.join(workspace, ".dual-agents") }),
    /must be outside/
  );
});

test("runtime state directory is private on POSIX", { skip: process.platform === "win32" }, async () => {
  const root = await mkdtemp(path.join(os.tmpdir(), "dual-agents-mode-"));
  const directory = path.join(root, "private-state");
  await ensureDirectory(directory);
  const mode = (await stat(directory)).mode & 0o777;
  assert.equal(mode, 0o700);
});
