import { spawn } from "node:child_process";
import path from "node:path";
import { appendEvent, createJob, releaseJobLock, updateJob, writePublicOutput } from "./job-state.mjs";
import { assertSafeInput, scanPrompt } from "./sanitizer.mjs";
import { sha256 } from "./state-dir.mjs";

const ALLOWED_TOOLS = new Set(["Read", "Glob", "Grep"]);

function configuredCommand(env = process.env) {
  const executable = env.DUAL_AGENTS_CLAUDE_BIN || "claude";
  let prefixArgs = [];
  if (env.DUAL_AGENTS_CLAUDE_PREFIX_ARGS) {
    let parsed;
    try {
      parsed = JSON.parse(env.DUAL_AGENTS_CLAUDE_PREFIX_ARGS);
    } catch {
      const error = new Error("DUAL_AGENTS_CLAUDE_PREFIX_ARGS must be valid JSON containing an array of strings");
      error.code = "INVALID_CLAUDE_COMMAND_CONFIG";
      throw error;
    }
    if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === "string")) {
      const error = new Error("DUAL_AGENTS_CLAUDE_PREFIX_ARGS must be a JSON array of strings");
      error.code = "INVALID_CLAUDE_COMMAND_CONFIG";
      throw error;
    }
    prefixArgs = parsed;
  }
  return { executable, prefixArgs };
}

function extractAssistantText(event) {
  if (event.type !== "assistant" || !event.message || !Array.isArray(event.message.content)) return "";
  return event.message.content
    .filter((block) => block && block.type === "text" && typeof block.text === "string")
    .map((block) => block.text)
    .join("\n")
    .trim();
}

function modelsFrom(event) {
  const models = new Set();
  if (typeof event.model === "string") models.add(event.model);
  if (event.message && typeof event.message.model === "string") models.add(event.message.model);
  if (event.type === "result" && event.modelUsage && typeof event.modelUsage === "object") {
    for (const model of Object.keys(event.modelUsage)) models.add(model);
  }
  return [...models];
}

function toolNames(event) {
  if (!Array.isArray(event.tools)) return null;
  return event.tools
    .map((tool) => typeof tool === "string" ? tool : tool?.name)
    .filter((tool) => typeof tool === "string");
}

function verifyInitRestrictions(event) {
  const permissionMode = event.permissionMode || event.permission_mode;
  const tools = toolNames(event);
  return {
    permissionMode: permissionMode || null,
    tools,
    verified: permissionMode === "plan" && Array.isArray(tools) && tools.every((tool) => ALLOWED_TOOLS.has(tool))
  };
}

function modelMatches(requestedModel, initializedModel) {
  if (!requestedModel || requestedModel === "default" || requestedModel === "inherit") return true;
  if (!initializedModel) return false;
  const requested = requestedModel.toLowerCase();
  const actual = initializedModel.toLowerCase();
  if (requested === "best") return true;
  for (const family of ["sonnet", "opus", "haiku", "fable"]) {
    if (requested === family || requested.startsWith(`${family}[`)) return actual.includes(family);
  }
  return requested === actual;
}

function classifyStderr(stderr) {
  const value = stderr.toLowerCase();
  if (/not logged in|authentication required|please.*login/.test(value)) return "AUTH_REQUIRED";
  if (/rate.?limit|too many requests/.test(value)) return "RATE_LIMIT";
  if (/quota|usage limit|insufficient (?:balance|credits)/.test(value)) return "QUOTA_EXHAUSTED";
  if (/unrecognized model|not a recognized model|model .*not (?:available|found|recognized)|issue with the selected model/.test(value)) return "MODEL_UNAVAILABLE";
  if (/unknown option|requires --|invalid.*(?:option|argument)/.test(value)) return "CLI_ARGUMENT_ERROR";
  return null;
}

function claudeArgs({ model }, prefixArgs) {
  const args = [
    ...prefixArgs,
    "-p",
    "--permission-mode", "plan",
    "--output-format", "stream-json",
    "--verbose",
    "--no-session-persistence",
    "--no-chrome",
    "--tools", "Read,Glob,Grep"
  ];
  if (model && model !== "default" && model !== "inherit") args.push("--model", model);
  return args;
}

export async function invokeClaude({
  workspace,
  taskId,
  stage,
  attempt,
  planBase,
  model,
  prompt,
  contextPaths = [],
  timeoutMs = 30 * 60 * 1000,
  maxOutputBytes = 1024 * 1024,
  env = process.env
}) {
  const promptHash = sha256(prompt);
  const command = configuredCommand(env);
  const job = await createJob({ workspace, taskId, stage, attempt, planBase, promptHash, requestedModel: model, env });

  try {
    assertSafeInput(prompt, contextPaths);
  } catch (error) {
    await updateJob(job.directory, { status: "unsafe", failureCode: error.code || "UNSAFE_INPUT", completedAt: new Date().toISOString() });
    await releaseJobLock(job.directory, job.lockOwner);
    return { ok: false, jobId: job.jobId, promptHash, classification: "UNSAFE", failureCode: error.code || "UNSAFE_INPUT", findings: error.findings || [] };
  }

  const preflight = await runPreflight({ workspace, env });
  if (!preflight.ok) {
    await updateJob(job.directory, { status: "unavailable", failureCode: preflight.failureCode, completedAt: new Date().toISOString() });
    await releaseJobLock(job.directory, job.lockOwner);
    return { ok: false, jobId: job.jobId, promptHash, status: "unavailable", failureCode: preflight.failureCode, preflight };
  }

  const { executable, prefixArgs } = command;
  const args = claudeArgs({ model }, prefixArgs);
  const assistantSegments = [];
  const observedModels = new Set();
  let resultText = "";
  let initializedModel = null;
  let initSeen = false;
  let sessionVerified = false;
  let initPermissionMode = null;
  let initTools = null;
  let resultSeen = false;
  let resultIsError = false;
  let stderr = "";
  let settled = false;
  let outputLimitExceeded = false;
  let outputBytes = 0;
  let overflowPreview = "";
  const eventWrites = [];

  return await new Promise((resolve) => {
    const child = spawn(executable, args, {
      cwd: path.resolve(workspace),
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });

    const buildOutput = (preferFinal) => {
      if (preferFinal && resultText.trim()) return resultText.trim();
      const segments = [...assistantSegments];
      if (resultText.trim() && segments.at(-1) !== resultText.trim()) segments.push(resultText.trim());
      return segments.join("\n\n").trim() || overflowPreview.trim();
    };

    const complete = async ({ status, failureCode = null, exitCode = null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      await Promise.allSettled(eventWrites);

      const modelMismatch = initSeen && !modelMatches(model, initializedModel);
      if (outputLimitExceeded) {
        status = "failed";
        failureCode = "OUTPUT_LIMIT";
      } else if (initSeen && !sessionVerified) {
        status = "unsafe";
        failureCode = "UNVERIFIED_SESSION_RESTRICTIONS";
      } else if (status === "succeeded" && !initSeen) {
        status = "unsafe";
        failureCode = "UNVERIFIED_SESSION_RESTRICTIONS";
      } else if (modelMismatch) {
        status = "failed";
        failureCode = "MODEL_MISMATCH";
      } else if (resultIsError) {
        status = "failed";
        failureCode = failureCode || "CLAUDE_RESULT_ERROR";
      }

      let publicOutput = buildOutput(status === "succeeded" && resultSeen && !resultIsError);
      if (status === "succeeded" && (!resultSeen || publicOutput.length === 0)) {
        status = "failed";
        failureCode = failureCode || "EMPTY_RESULT";
      }

      const unsafeOutput = scanPrompt(publicOutput);
      if (unsafeOutput.length > 0) {
        publicOutput = "";
        status = "unsafe";
        failureCode = "UNSAFE_OUTPUT";
      }
      if (publicOutput) await writePublicOutput(job.directory, publicOutput);

      const succeeded = status === "succeeded" && resultSeen && !resultIsError && publicOutput.length > 0 && sessionVerified && !modelMismatch;
      const manifest = await updateJob(job.directory, {
        status: succeeded ? "succeeded" : status,
        actualModel: initializedModel,
        observedModels: [...observedModels],
        sessionVerified,
        modelMismatch,
        resultSeen,
        failureCode: succeeded ? null : failureCode,
        exitCode,
        completedAt: new Date().toISOString()
      });
      await releaseJobLock(job.directory, job.lockOwner);
      resolve({
        ok: succeeded,
        jobId: job.jobId,
        promptHash,
        requestedModel: model || "default",
        actualModel: initializedModel,
        observedModels: [...observedModels],
        sessionVerified,
        modelMismatch,
        output: publicOutput,
        status: manifest.status,
        failureCode: manifest.failureCode,
        stderrPresent: stderr.trim().length > 0,
        unsafeOutputFindings: unsafeOutput
      });
    };

    const stopChild = () => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2000).unref();
    };

    const stopForOutputLimit = () => {
      if (settled) return;
      outputLimitExceeded = true;
      stopChild();
      void complete({ status: "failed", failureCode: "OUTPUT_LIMIT" });
    };

    const acceptSegment = (text, isResult = false) => {
      if (settled || !text.trim()) return;
      const normalized = text.trim();
      if (!isResult && assistantSegments.at(-1) === normalized) return;
      const extraBytes = Buffer.byteLength(normalized, "utf8") + (outputBytes > 0 ? 2 : 0);
      if (outputBytes + extraBytes > maxOutputBytes) {
        const remaining = Math.max(0, maxOutputBytes - outputBytes);
        overflowPreview = Buffer.from(normalized, "utf8").subarray(0, remaining).toString("utf8");
        stopForOutputLimit();
        return;
      }
      outputBytes += extraBytes;
      if (isResult) resultText = normalized;
      else assistantSegments.push(normalized);
    };

    const timer = setTimeout(() => {
      stopChild();
      void complete({ status: "timed_out", failureCode: "TIMEOUT" });
    }, timeoutMs);

    const handleLine = (line) => {
      if (settled || !line.trim()) return;
      try {
        const event = JSON.parse(line);
        for (const observed of modelsFrom(event)) observedModels.add(observed);
        if (event.type === "system" && event.subtype === "init" && !initSeen) {
          initSeen = true;
          initializedModel = typeof event.model === "string" ? event.model : null;
          const restriction = verifyInitRestrictions(event);
          sessionVerified = restriction.verified;
          initPermissionMode = restriction.permissionMode;
          initTools = restriction.tools;
        }
        const assistantText = extractAssistantText(event);
        if (assistantText) acceptSegment(assistantText);
        if (event.type === "result") {
          resultSeen = true;
          resultIsError = Boolean(event.is_error) || event.subtype === "error";
          if (typeof event.result === "string") acceptSegment(event.result, true);
        }
        if (event.type === "system" || event.type === "result") {
          eventWrites.push(appendEvent(job.directory, {
            at: new Date().toISOString(),
            type: event.type,
            subtype: event.subtype || null,
            model: initializedModel,
            permissionMode: event.type === "system" ? initPermissionMode : null,
            tools: event.type === "system" ? initTools : null,
            isError: Boolean(event.is_error)
          }).catch(() => null));
        }
      } catch {
        // Ignore non-JSON diagnostics; never persist them because they may contain provider details.
      }
    };

    let stdoutBuffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      if (settled) return;
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || "";
      for (const line of lines) handleLine(line);
      if (!settled && Buffer.byteLength(stdoutBuffer, "utf8") > maxOutputBytes * 2) stopForOutputLimit();
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      if (!settled && stderr.length < 64 * 1024) stderr += chunk;
    });

    child.on("error", (error) => {
      void complete({ status: "unavailable", failureCode: error.code || "SPAWN_ERROR" });
    });

    child.on("close", (code) => {
      if (!settled && stdoutBuffer.trim()) handleLine(stdoutBuffer);
      const stderrCode = classifyStderr(stderr);
      void complete({
        status: code === 0 ? "succeeded" : "failed",
        failureCode: code === 0 ? null : (stderrCode || `EXIT_${code}`),
        exitCode: code
      });
    });

    child.stdin.on("error", () => {});
    child.stdin.end(prompt);
  });
}

function helpHasFlag(help, flag) {
  const escaped = flag.replace(/[.*+?^${}()|[\]\\]/g, "\\$&");
  return new RegExp(`(^|\\s)${escaped}(?=\\s|[=<\\[,]|$)`, "m").test(help);
}

export async function runPreflight({ workspace, env = process.env, timeoutMs = 15000 }) {
  const { executable, prefixArgs } = configuredCommand(env);
  async function run(args) {
    return await new Promise((resolve) => {
      let finished = false;
      const finish = (value) => {
        if (finished) return;
        finished = true;
        resolve(value);
      };
      const child = spawn(executable, [...prefixArgs, ...args], {
        cwd: path.resolve(workspace),
        env,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });
      let stdout = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => { if (stdout.length < 128 * 1024) stdout += chunk; });
      const timer = setTimeout(() => {
        child.kill("SIGTERM");
        finish({ ok: false, code: "TIMEOUT", output: "" });
      }, timeoutMs);
      child.on("error", (error) => {
        clearTimeout(timer);
        finish({ ok: false, code: error.code || "SPAWN_ERROR", output: "" });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        finish({ ok: code === 0, code, output: stdout.trim() });
      });
    });
  }

  const version = await run(["--version"]);
  if (!version.ok) {
    const shimUnsupported = process.platform === "win32" && (version.code === "EINVAL" || /\.(?:cmd|bat)$/i.test(executable));
    return {
      ok: false,
      claudeInstalled: shimUnsupported || version.code === "TIMEOUT" ? true : false,
      authenticated: false,
      failureCode: shimUnsupported ? "WINDOWS_SHIM_UNSUPPORTED" : version.code
    };
  }

  const help = await run(["--help"]);
  const requiredFlags = ["--permission-mode", "--output-format", "--verbose", "--no-session-persistence", "--no-chrome", "--tools"];
  const missingFlags = help.ok ? requiredFlags.filter((flag) => !helpHasFlag(help.output, flag)) : requiredFlags;
  if (missingFlags.length > 0) {
    return { ok: false, claudeInstalled: true, authenticated: false, version: version.output.split(/\r?\n/)[0], failureCode: "UNSUPPORTED_CLI", missingFlags };
  }
  if (!/^\s*auth\b/m.test(help.output)) {
    return { ok: false, claudeInstalled: true, authenticated: false, version: version.output.split(/\r?\n/)[0], failureCode: "AUTH_STATUS_UNSUPPORTED" };
  }

  const auth = await run(["auth", "status"]);
  return {
    ok: auth.ok,
    claudeInstalled: true,
    authenticated: auth.ok,
    version: version.output.split(/\r?\n/)[0],
    failureCode: auth.ok ? null : "AUTH_REQUIRED"
  };
}
