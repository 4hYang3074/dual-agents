import path from "node:path";
import { deriveJobId, listJobManifests } from "./job-state.mjs";
import { workspaceKey } from "./state-dir.mjs";

const DEFAULT_RETENTION_MS = 24 * 60 * 60 * 1000;

export async function classifyRecovery({ workspace, taskId, stage, attempt, promptHash, currentPlanBase, now = Date.now(), retentionMs = DEFAULT_RETENTION_MS, env = process.env }) {
  if (!promptHash) throw new Error("Recovery classification requires the exact sanitized prompt hash");
  const expectedJobId = deriveJobId({ workspace, taskId, stage, attempt, planBase: currentPlanBase, promptHash });
  const expectedWorkspaceKey = workspaceKey(workspace);
  const manifests = await listJobManifests(workspace, env);

  const corruptExpected = manifests.find((entry) => entry.invalid && path.basename(entry.directory) === expectedJobId);
  if (corruptExpected) return { classification: "UNSAFE", reason: "invalid-current-manifest", jobId: expectedJobId };

  const identityMatches = manifests.filter(({ manifest, invalid }) =>
    !invalid &&
    manifest.taskId === taskId &&
    manifest.stage === stage &&
    manifest.attempt === attempt &&
    manifest.promptHash === promptHash
  );
  if (identityMatches.length === 0) return { classification: "ABSENT", reason: "no-exact-identity" };
  if (identityMatches.some(({ manifest }) => manifest.workspaceKey !== expectedWorkspaceKey)) {
    return { classification: "UNSAFE", reason: "workspace-mismatch" };
  }

  const currentMatches = identityMatches.filter(({ manifest }) => manifest.planBase === currentPlanBase);
  if (currentMatches.length > 1) return { classification: "UNSAFE", reason: "ambiguous-identity" };
  if (currentMatches.length === 0) {
    const stale = identityMatches.find(({ publicOutput }) => publicOutput.trim().length > 0);
    return stale
      ? { classification: "STALE", reason: "plan-base-mismatch", jobId: stale.manifest.jobId }
      : { classification: "ABSENT", reason: "no-current-output" };
  }

  const entry = currentMatches[0];
  if (entry.manifest.jobId !== expectedJobId || path.basename(entry.directory) !== expectedJobId) {
    return { classification: "UNSAFE", reason: "job-id-mismatch", jobId: entry.manifest.jobId };
  }
  const age = now - Date.parse(entry.manifest.updatedAt);
  if (!Number.isFinite(age) || age > retentionMs) {
    return { classification: "STALE", reason: "expired", jobId: entry.manifest.jobId };
  }
  if (entry.manifest.status === "unsafe") {
    return { classification: "UNSAFE", reason: entry.manifest.failureCode || "unsafe", jobId: entry.manifest.jobId };
  }

  const substantive = entry.publicOutput.trim().length > 0;
  if (entry.manifest.status === "succeeded" && entry.manifest.resultSeen && entry.manifest.sessionVerified && substantive) {
    return { classification: "COMPLETE", reason: "successful-result", jobId: entry.manifest.jobId, actualModel: entry.manifest.actualModel };
  }
  if (substantive) {
    return { classification: "PARTIAL", reason: entry.manifest.failureCode || entry.manifest.status, jobId: entry.manifest.jobId, actualModel: entry.manifest.actualModel };
  }
  return { classification: "ABSENT", reason: entry.manifest.failureCode || entry.manifest.status, jobId: entry.manifest.jobId };
}
