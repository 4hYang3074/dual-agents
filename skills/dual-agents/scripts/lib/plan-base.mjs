import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import { createReadStream } from "node:fs";
import { readFile, stat } from "node:fs/promises";
import path from "node:path";
import { sha256 } from "./state-dir.mjs";

function git(workspace, args) {
  return execFileSync("git", ["-C", workspace, ...args], {
    encoding: "utf8",
    maxBuffer: 128 * 1024 * 1024,
    stdio: ["ignore", "pipe", "ignore"]
  });
}

async function hashFile(filePath) {
  return await new Promise((resolve, reject) => {
    const hash = createHash("sha256");
    const stream = createReadStream(filePath);
    stream.on("data", (chunk) => hash.update(chunk));
    stream.on("error", reject);
    stream.on("end", () => resolve(hash.digest("hex")));
  });
}

function resolveInside(workspace, candidate) {
  const root = path.resolve(workspace);
  const resolved = path.resolve(root, candidate);
  if (resolved !== root && !resolved.startsWith(`${root}${path.sep}`)) {
    throw new Error(`Scope path escapes workspace: ${candidate}`);
  }
  return resolved;
}

export async function computePlanBase(workspace, scopes = []) {
  const root = path.resolve(workspace);
  let head = "NO_GIT";
  let statusText = "";
  let stagedDiff = "";
  let worktreeDiff = "";
  const untrackedRecords = [];
  let isGit = false;
  try {
    git(root, ["rev-parse", "--is-inside-work-tree"]);
    isGit = true;
  } catch {
    isGit = false;
  }

  if (isGit) {
    try {
      try {
        head = git(root, ["rev-parse", "HEAD"]).trim();
      } catch {
        head = "EMPTY_GIT_REPOSITORY";
      }
      statusText = git(root, ["status", "--porcelain=v1", "-z", "--untracked-files=all"]);
      stagedDiff = git(root, ["diff", "--no-ext-diff", "--binary", "--cached"]);
      worktreeDiff = git(root, ["diff", "--no-ext-diff", "--binary"]);
      const untracked = git(root, ["ls-files", "--others", "--exclude-standard", "-z"]).split("\0").filter(Boolean).sort();
      for (const relative of untracked) {
        const resolved = resolveInside(root, relative);
        try {
          const info = await stat(resolved);
          if (info.isFile()) untrackedRecords.push({ pathHash: sha256(relative), contentHash: await hashFile(resolved) });
        } catch (error) {
          if (error.code !== "ENOENT") throw error;
          untrackedRecords.push({ pathHash: sha256(relative), contentHash: "MISSING" });
        }
      }
    } catch (error) {
      const wrapped = new Error("Unable to compute a repository-grounded plan base");
      wrapped.code = "PLAN_BASE_UNAVAILABLE";
      wrapped.cause = error;
      throw wrapped;
    }
  } else {
    if (scopes.length === 0) {
      throw new Error("A non-Git workspace requires at least one --scope path");
    }
  }

  const scopeRecords = [];
  for (const scope of [...new Set(scopes)].sort()) {
    const resolved = resolveInside(root, scope);
    try {
      const info = await stat(resolved);
      if (!info.isFile()) throw new Error(`Scope must be a file: ${scope}`);
      scopeRecords.push({ pathHash: sha256(path.relative(root, resolved)), contentHash: sha256(await readFile(resolved)) });
    } catch (error) {
      if (error.code === "ENOENT") {
        scopeRecords.push({ pathHash: sha256(path.relative(root, resolved)), contentHash: "MISSING" });
      } else {
        throw error;
      }
    }
  }

  const statusHash = sha256(`${statusText}\0${stagedDiff}\0${worktreeDiff}\0${JSON.stringify(untrackedRecords)}`);
  const scopeHash = sha256(JSON.stringify(scopeRecords));
  const planBase = sha256(JSON.stringify({ head, statusHash, scopeHash }));
  return { planBase, head, statusHash, scopeHash, scopeCount: scopeRecords.length };
}
