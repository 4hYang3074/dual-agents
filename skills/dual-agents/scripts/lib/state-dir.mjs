import { createHash, randomUUID } from "node:crypto";
import { mkdir, readFile, rename, rm, stat, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";

export function sha256(value) {
  return createHash("sha256").update(value).digest("hex");
}

export function resolveStateRoot(env = process.env) {
  if (env.DUAL_AGENTS_STATE_DIR) return path.resolve(env.DUAL_AGENTS_STATE_DIR);
  if (process.platform === "win32" && env.LOCALAPPDATA) {
    return path.join(env.LOCALAPPDATA, "DualAgents");
  }
  if (env.XDG_STATE_HOME) return path.join(env.XDG_STATE_HOME, "dual-agents");
  return path.join(os.homedir(), ".local", "state", "dual-agents");
}

export function workspaceKey(workspace) {
  const normalized = path.resolve(workspace);
  return sha256(process.platform === "win32" ? normalized.toLowerCase() : normalized).slice(0, 24);
}

export function workspaceStateDir(workspace, env = process.env) {
  const stateRoot = path.resolve(resolveStateRoot(env));
  const workspaceRoot = path.resolve(workspace);
  if (stateRoot === workspaceRoot || stateRoot.startsWith(`${workspaceRoot}${path.sep}`)) {
    throw new Error("Dual-agents state directory must be outside the target workspace");
  }
  return path.join(stateRoot, "workspaces", workspaceKey(workspace));
}

export function safeJoin(root, ...parts) {
  const resolvedRoot = path.resolve(root);
  const candidate = path.resolve(resolvedRoot, ...parts);
  if (candidate !== resolvedRoot && !candidate.startsWith(`${resolvedRoot}${path.sep}`)) {
    throw new Error("Resolved path escapes the dual-agents state directory");
  }
  return candidate;
}

export async function ensureDirectory(directory) {
  await mkdir(directory, { recursive: true, mode: 0o700 });
  return directory;
}

export async function writeJsonAtomic(filePath, value) {
  const directory = path.dirname(filePath);
  await ensureDirectory(directory);
  const temporary = safeJoin(directory, `.${path.basename(filePath)}.${process.pid}.${randomUUID()}.tmp`);
  await writeFile(temporary, `${JSON.stringify(value, null, 2)}\n`, { encoding: "utf8", mode: 0o600 });
  await rename(temporary, filePath);
}

export async function readJson(filePath) {
  return JSON.parse(await readFile(filePath, "utf8"));
}

export async function exists(filePath) {
  try {
    await stat(filePath);
    return true;
  } catch (error) {
    if (error.code === "ENOENT") return false;
    throw error;
  }
}

export async function removeInside(root, target) {
  const safeTarget = safeJoin(root, path.relative(path.resolve(root), path.resolve(target)));
  if (safeTarget === path.resolve(root)) throw new Error("Refusing to remove the state root");
  await rm(safeTarget, { recursive: true, force: true });
}
