import test from "node:test";
import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import path from "node:path";
import { workspaceStateDir } from "../skills/dual-agents/scripts/lib/state-dir.mjs";

test("skill is explicit-only and keeps workflow rules out of project instruction files", async () => {
  const root = process.cwd();
  const metadata = await readFile(path.join(root, "skills", "dual-agents", "agents", "openai.yaml"), "utf8");
  const skill = await readFile(path.join(root, "skills", "dual-agents", "SKILL.md"), "utf8");
  assert.match(metadata, /allow_implicit_invocation:\s*false/);
  assert.match(skill, /Use this workflow only after explicit `\$dual-agents` invocation/);
  assert.match(skill, /do not treat installation as activation/);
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
