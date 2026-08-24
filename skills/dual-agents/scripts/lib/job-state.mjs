import { randomUUID } from "node:crypto";
import { appendFile, open, readdir, readFile, stat, unlink, writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureDirectory, exists, readJson, removeInside, safeJoin, sha256, workspaceStateDir, writeJsonAtomic } from "./state-dir.mjs";

const DEFAULT_RETENTION_MS = 24 * 60 * 60 * 1000;
const DEFAULT_JOB_CAP = 200;
const JOB_LOCK_STALE_MS = 3 * 60 * 60 * 1000;

function jobError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function removeFileIfPresent(filePath) {
  try {
    await unlink(filePath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

async function acquireJobLock(directory) {
  const lockPath = path.join(directory, ".invoke.lock");
  const owner = randomUUID();
  let handle;
  try {
    handle = await open(lockPath, "wx", 0o600);
    try {
      await handle.writeFile(owner, "utf8");
    } finally {
      await handle.close();
      handle = null;
    }
    return owner;
  } catch (error) {
    if (handle) await handle.close().catch(() => null);
    if (error.code === "EEXIST") {
      throw jobError("JOB_ALREADY_RUNNING", "An invocation with the same exact identity is already running");
    }
    await removeFileIfPresent(lockPath).catch(() => null);
    throw error;
  }
}

export function deriveJobId({ workspace, taskId, stage, attempt, planBase, promptHash }) {
  const resolvedWorkspace = path.resolve(workspace);
  return sha256(JSON.stringify({
    workspace: process.platform === "win32" ? resolvedWorkspace.toLowerCase() : resolvedWorkspace,
    taskId,
    stage,
    attempt,
    planBase,
    promptHash
  })).slice(0, 32);
}

export function jobsRoot(workspace, env = process.env) {
  return path.join(workspaceStateDir(workspace, env), "jobs");
}

export function jobDirectory(workspace, jobId, env = process.env) {
  return safeJoin(jobsRoot(workspace, env), jobId);
}

export async function createJob({ workspace, taskId, stage, attempt, planBase, promptHash, requestedModel, env = process.env }) {
  await cleanupJobs(workspace, { env });
  const jobId = deriveJobId({ workspace, taskId, stage, attempt, planBase, promptHash });
  const directory = jobDirectory(workspace, jobId, env);
  await ensureDirectory(directory);
  const lockOwner = await acquireJobLock(directory);
  try {
    await Promise.all([
      removeFileIfPresent(path.join(directory, "public-output.txt")),
      removeFileIfPresent(path.join(directory, "events.jsonl"))
    ]);
  } catch (error) {
    await releaseJobLock(directory, lockOwner);
    throw error;
  }
  const now = new Date().toISOString();
  const manifest = {
    schemaVersion: 1,
    jobId,
    workspaceKey: path.basename(workspaceStateDir(workspace, env)),
    taskId,
    stage,
    attempt,
    planBase,
    promptHash,
    requestedModel: requestedModel || "default",
    actualModel: null,
    status: "running",
    resultSeen: false,
    startedAt: now,
    updatedAt: now,
    completedAt: null,
    failureCode: null
  };
  try {
    await writeJsonAtomic(path.join(directory, "manifest.json"), manifest);
    return { jobId, directory, manifest, lockOwner };
  } catch (error) {
    await releaseJobLock(directory, lockOwner);
    throw error;
  }
}

export async function releaseJobLock(directory, owner) {
  const lockPath = path.join(directory, ".invoke.lock");
  try {
    if ((await readFile(lockPath, "utf8")) === owner) await unlink(lockPath);
  } catch (error) {
    if (error.code !== "ENOENT") throw error;
  }
}

export async function cleanupJobs(workspace, { env = process.env, now = Date.now(), retentionMs = DEFAULT_RETENTION_MS, jobCap = DEFAULT_JOB_CAP } = {}) {
  const root = jobsRoot(workspace, env);
  if (!(await exists(root))) return { removed: 0 };
  const entries = await readdir(root, { withFileTypes: true });
  const removable = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const directory = safeJoin(root, entry.name);
    const manifestPath = path.join(directory, "manifest.json");
    let directoryInfo;
    try {
      directoryInfo = await stat(directory);
    } catch (error) {
      if (error.code === "ENOENT") continue;
      throw error;
    }
    const invocationLock = path.join(directory, ".invoke.lock");
    if (await exists(invocationLock)) {
      try {
        const lockInfo = await stat(invocationLock);
        if (now - lockInfo.mtimeMs <= JOB_LOCK_STALE_MS) continue;
      } catch (error) {
        if (error.code !== "ENOENT") throw error;
      }
    }
    if (!(await exists(manifestPath))) {
      removable.push({ directory, updated: directoryInfo.mtimeMs });
      continue;
    }
    try {
      const manifest = await readJson(manifestPath);
      const updated = Date.parse(manifest.updatedAt);
      if (manifest.status === "running" && Number.isFinite(updated) && now - updated <= retentionMs) continue;
      removable.push({ directory, updated: Number.isFinite(updated) ? updated : 0 });
    } catch {
      removable.push({ directory, updated: directoryInfo.mtimeMs });
    }
  }

  removable.sort((a, b) => a.updated - b.updated);
  const expired = removable.filter((entry) => now - entry.updated > retentionMs);
  const expiredDirectories = new Set(expired.map((entry) => entry.directory));
  const totalDirectories = entries.filter((entry) => entry.isDirectory()).length;
  const overflowCount = Math.max(0, totalDirectories - expired.length - jobCap);
  const overflow = removable.filter((entry) => !expiredDirectories.has(entry.directory)).slice(0, overflowCount);
  const targets = [...new Set([...expired, ...overflow].map((entry) => entry.directory))];
  for (const target of targets) await removeInside(root, target);
  return { removed: targets.length };
}

export async function updateJob(directory, patch) {
  const manifestPath = path.join(directory, "manifest.json");
  const current = await readJson(manifestPath);
  const next = { ...current, ...patch, updatedAt: new Date().toISOString() };
  await writeJsonAtomic(manifestPath, next);
  return next;
}

export async function writePublicOutput(directory, text) {
  await writeFile(path.join(directory, "public-output.txt"), text, { encoding: "utf8", mode: 0o600 });
}

export async function appendEvent(directory, event) {
  await appendFile(path.join(directory, "events.jsonl"), `${JSON.stringify(event)}\n`, { encoding: "utf8", mode: 0o600 });
}

export async function listJobManifests(workspace, env = process.env) {
  const root = jobsRoot(workspace, env);
  if (!(await exists(root))) return [];
  const entries = await readdir(root, { withFileTypes: true });
  const results = [];
  for (const entry of entries) {
    if (!entry.isDirectory()) continue;
    const directory = safeJoin(root, entry.name);
    const manifestPath = path.join(directory, "manifest.json");
    if (!(await exists(manifestPath))) continue;
    try {
      const manifest = await readJson(manifestPath);
      let publicOutput = "";
      const outputPath = path.join(directory, "public-output.txt");
      if (await exists(outputPath)) publicOutput = await readFile(outputPath, "utf8");
      results.push({ directory, manifest, publicOutput });
    } catch {
      results.push({ directory, manifest: null, publicOutput: "", invalid: true });
    }
  }
  return results;
}
