import { listJobManifests } from "./job-state.mjs";

const DEFAULT_RETENTION_MS = 24 * 60 * 60 * 1000;

export async function classifyRecovery({ workspace, taskId, stage, attempt, currentPlanBase, now = Date.now(), retentionMs = DEFAULT_RETENTION_MS, env = process.env }) {
  const manifests = await listJobManifests(workspace, env);
  if (manifests.some((entry) => entry.invalid)) {
    return { classification: "UNSAFE", reason: "invalid-manifest" };
  }

  const identityMatches = manifests.filter(({ manifest }) =>
    manifest.taskId === taskId && manifest.stage === stage && manifest.attempt === attempt
  );
  if (identityMatches.length === 0) return { classification: "ABSENT", reason: "no-exact-identity" };

  const currentMatches = identityMatches.filter(({ manifest }) => manifest.planBase === currentPlanBase);
  if (currentMatches.length > 1) return { classification: "UNSAFE", reason: "ambiguous-identity" };

  if (currentMatches.length === 0) {
    const stale = identityMatches.find(({ publicOutput }) => publicOutput.trim().length > 0);
    return stale
      ? { classification: "STALE", reason: "plan-base-mismatch", jobId: stale.manifest.jobId }
      : { classification: "ABSENT", reason: "no-current-output" };
  }

  const entry = currentMatches[0];
  const age = now - Date.parse(entry.manifest.updatedAt);
  if (!Number.isFinite(age) || age > retentionMs) {
    return { classification: "STALE", reason: "expired", jobId: entry.manifest.jobId };
  }
  if (entry.manifest.status === "unsafe") {
    return { classification: "UNSAFE", reason: entry.manifest.failureCode || "unsafe", jobId: entry.manifest.jobId };
  }

  const substantive = entry.publicOutput.trim().length > 0;
  if (entry.manifest.status === "succeeded" && entry.manifest.resultSeen && substantive) {
    return { classification: "COMPLETE", reason: "successful-result", jobId: entry.manifest.jobId, actualModel: entry.manifest.actualModel };
  }
  if (substantive) {
    return { classification: "PARTIAL", reason: entry.manifest.failureCode || entry.manifest.status, jobId: entry.manifest.jobId, actualModel: entry.manifest.actualModel };
  }
  return { classification: "ABSENT", reason: entry.manifest.failureCode || entry.manifest.status, jobId: entry.manifest.jobId };
}
