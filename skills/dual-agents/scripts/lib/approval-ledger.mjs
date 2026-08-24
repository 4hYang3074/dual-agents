import { randomUUID } from "node:crypto";
import { appendFile, open, readFile, stat, unlink } from "node:fs/promises";
import path from "node:path";
import { ensureDirectory, exists, workspaceStateDir } from "./state-dir.mjs";

function ledgerPath(workspace, env) {
  return path.join(workspaceStateDir(workspace, env), "approval-ledger.jsonl");
}

async function readLedger(workspace, env = process.env) {
  const filePath = ledgerPath(workspace, env);
  if (!(await exists(filePath))) return [];
  const text = await readFile(filePath, "utf8");
  return text.split(/\r?\n/).filter(Boolean).map((line) => JSON.parse(line));
}

async function appendLedger(workspace, entry, env = process.env) {
  const filePath = ledgerPath(workspace, env);
  await ensureDirectory(path.dirname(filePath));
  await appendFile(filePath, `${JSON.stringify(entry)}\n`, { encoding: "utf8", mode: 0o600 });
}

function ledgerError(code, message) {
  const error = new Error(message);
  error.code = code;
  return error;
}

async function withLedgerLock(workspace, env, action) {
  const filePath = ledgerPath(workspace, env);
  await ensureDirectory(path.dirname(filePath));
  const lockPath = `${filePath}.lock`;
  const owner = randomUUID();
  let handle;
  for (let attempt = 0; attempt < 20; attempt += 1) {
    try {
      handle = await open(lockPath, "wx", 0o600);
      await handle.writeFile(owner, "utf8");
      break;
    } catch (error) {
      if (error.code !== "EEXIST") throw error;
      try {
        const lockInfo = await stat(lockPath);
        if (Date.now() - lockInfo.mtimeMs > 30_000) {
          await unlink(lockPath);
          continue;
        }
      } catch (lockError) {
        if (lockError.code !== "ENOENT") throw lockError;
      }
      await new Promise((resolve) => setTimeout(resolve, 50));
    }
  }
  if (!handle) throw ledgerError("LEDGER_BUSY", "Approval ledger is busy");
  try {
    return await action();
  } finally {
    await handle.close();
    try {
      if ((await readFile(lockPath, "utf8")) === owner) await unlink(lockPath);
    } catch (error) {
      if (error.code !== "ENOENT") throw error;
    }
  }
}

export async function recordApproval({ workspace, planId, planVersion, planBase, taskId, env = process.env }) {
  return await withLedgerLock(workspace, env, async () => {
    const entries = await readLedger(workspace, env);
    const consumed = new Set(entries.filter((entry) => entry.type === "consumption").map((entry) => entry.approvalId));
    const existing = entries.filter((entry) =>
      entry.type === "approval" &&
      entry.taskId === taskId &&
      entry.planId === planId &&
      entry.planVersion === planVersion &&
      entry.planBase === planBase &&
      !consumed.has(entry.approvalId)
    );
    if (existing.length > 1) throw ledgerError("AMBIGUOUS_APPROVAL", "Multiple unconsumed approvals match; refuse ambiguous authorization");
    if (existing.length === 1) return existing[0];
    const entry = {
      type: "approval",
      approvalId: randomUUID(),
      taskId,
      planId,
      planVersion,
      planBase,
      recordedAt: new Date().toISOString()
    };
    await appendLedger(workspace, entry, env);
    return entry;
  });
}

export async function consumeApproval({ workspace, planId, planVersion, planBase, taskId, env = process.env }) {
  return await withLedgerLock(workspace, env, async () => {
    const entries = await readLedger(workspace, env);
    const consumed = new Set(entries.filter((entry) => entry.type === "consumption").map((entry) => entry.approvalId));
    const approvals = entries.filter((entry) =>
      entry.type === "approval" &&
      entry.taskId === taskId &&
      entry.planId === planId &&
      entry.planVersion === planVersion &&
      entry.planBase === planBase &&
      !consumed.has(entry.approvalId)
    );
    if (approvals.length === 0) throw ledgerError("NO_APPROVAL", "No unconsumed approval matches the current plan identity");
    if (approvals.length > 1) throw ledgerError("AMBIGUOUS_APPROVAL", "Multiple unconsumed approvals match; refuse ambiguous authorization");

    const consumption = {
      type: "consumption",
      approvalId: approvals[0].approvalId,
      consumedAt: new Date().toISOString()
    };
    await appendLedger(workspace, consumption, env);
    return { approval: approvals[0], consumption };
  });
}
