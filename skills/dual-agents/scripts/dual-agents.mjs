#!/usr/bin/env node
import { readFile } from "node:fs/promises";
import process from "node:process";
import { parseArgs, integerOption, optionalStrings, requireString } from "./lib/args.mjs";
import { recordApproval, consumeApproval } from "./lib/approval-ledger.mjs";
import { invokeClaude, runPreflight } from "./lib/claude-runner.mjs";
import { computePlanBase } from "./lib/plan-base.mjs";
import { classifyRecovery } from "./lib/recovery-classifier.mjs";
import { assertSafeInput } from "./lib/sanitizer.mjs";
import { sha256 } from "./lib/state-dir.mjs";

function output(value) {
  process.stdout.write(`${JSON.stringify(value, null, 2)}\n`);
}

async function readStdin() {
  const chunks = [];
  for await (const chunk of process.stdin) chunks.push(chunk);
  return Buffer.concat(chunks).toString("utf8");
}

function approvalIdentity(args) {
  return {
    workspace: requireString(args, "workspace"),
    taskId: requireString(args, "task-id"),
    planId: requireString(args, "plan-id"),
    planVersion: requireString(args, "plan-version"),
    planBase: requireString(args, "plan-base")
  };
}

async function main() {
  const [command, ...rest] = process.argv.slice(2);
  const args = parseArgs(rest);

  switch (command) {
    case "preflight": {
      output(await runPreflight({ workspace: requireString(args, "workspace") }));
      return;
    }
    case "plan-base": {
      output(await computePlanBase(requireString(args, "workspace"), optionalStrings(args, "scope")));
      return;
    }
    case "sanitize": {
      const prompt = args["prompt-file"]
        ? await readFile(requireString(args, "prompt-file"), "utf8")
        : await readStdin();
      assertSafeInput(prompt, optionalStrings(args, "context-path"));
      output({ safe: true, promptHash: sha256(prompt) });
      return;
    }
    case "invoke": {
      const prompt = await readStdin();
      if (!prompt.trim()) throw new Error("Claude prompt must be provided on standard input");
      const result = await invokeClaude({
        workspace: requireString(args, "workspace"),
        taskId: requireString(args, "task-id"),
        stage: requireString(args, "stage"),
        attempt: integerOption(args, "attempt", 1, { min: 1, max: 2 }),
        planBase: requireString(args, "plan-base"),
        model: typeof args.model === "string" ? args.model : null,
        prompt,
        contextPaths: optionalStrings(args, "context-path"),
        timeoutMs: integerOption(args, "timeout-ms", 30 * 60 * 1000, { min: 1000, max: 2 * 60 * 60 * 1000 }),
        maxOutputBytes: integerOption(args, "max-output-bytes", 1024 * 1024, { min: 1024, max: 10 * 1024 * 1024 })
      });
      output(result);
      if (!result.ok) process.exitCode = 2;
      return;
    }
    case "classify": {
      output(await classifyRecovery({
        workspace: requireString(args, "workspace"),
        taskId: requireString(args, "task-id"),
        stage: requireString(args, "stage"),
        attempt: integerOption(args, "attempt", 1, { min: 1, max: 2 }),
        promptHash: requireString(args, "prompt-hash"),
        currentPlanBase: requireString(args, "current-plan-base")
      }));
      return;
    }
    case "record-approval": {
      output(await recordApproval(approvalIdentity(args)));
      return;
    }
    case "consume-approval": {
      output(await consumeApproval(approvalIdentity(args)));
      return;
    }
    default:
      throw new Error("Usage: dual-agents.mjs <preflight|plan-base|sanitize|invoke|classify|record-approval|consume-approval> [options]");
  }
}

main().catch((error) => {
  process.stderr.write(`${JSON.stringify({ error: error.message, code: error.code || "ERROR", findings: error.findings || [] })}\n`);
  process.exitCode = 1;
});
