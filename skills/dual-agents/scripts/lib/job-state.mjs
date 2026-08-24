import { appendFile, readdir, readFile, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { ensureDirectory, exists, readJson, removeInside, safeJoin, sha256, workspaceStateDir, writeJsonAtomic } from "./state-dir.mjs";

const DEFAULT_RETENTION_MS = 24 * 60 * 60 * 1000;
const DEFAULT_JOB_CAP = 200;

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
  await writeJsonAtomic(path.join(directory, "manifest.json"), manifest);
  return { jobId, directory, manifest };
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
    const directoryInfo = await stat(directory);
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
