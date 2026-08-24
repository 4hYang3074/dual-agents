import { spawn } from "node:child_process";
import path from "node:path";
import { appendEvent, createJob, updateJob, writePublicOutput } from "./job-state.mjs";
import { assertSafeInput, scanPrompt } from "./sanitizer.mjs";
import { sha256 } from "./state-dir.mjs";

function configuredCommand(env = process.env) {
  const executable = env.DUAL_AGENTS_CLAUDE_BIN || "claude";
  let prefixArgs = [];
  if (env.DUAL_AGENTS_CLAUDE_PREFIX_ARGS) {
    const parsed = JSON.parse(env.DUAL_AGENTS_CLAUDE_PREFIX_ARGS);
    if (!Array.isArray(parsed) || !parsed.every((item) => typeof item === "string")) {
      throw new Error("DUAL_AGENTS_CLAUDE_PREFIX_ARGS must be a JSON array of strings");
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

function actualModelFrom(event) {
  if (typeof event.model === "string") return event.model;
  if (event.message && typeof event.message.model === "string") return event.message.model;
  if (event.type === "result" && event.modelUsage && typeof event.modelUsage === "object") {
    const models = Object.keys(event.modelUsage);
    if (models.length === 1) return models[0];
  }
  return null;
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
  const job = await createJob({ workspace, taskId, stage, attempt, planBase, promptHash, requestedModel: model, env });

  try {
    assertSafeInput(prompt, contextPaths);
  } catch (error) {
    await updateJob(job.directory, { status: "unsafe", failureCode: error.code || "UNSAFE_INPUT", completedAt: new Date().toISOString() });
    return { ok: false, jobId: job.jobId, classification: "UNSAFE", failureCode: error.code || "UNSAFE_INPUT", findings: error.findings || [] };
  }

  const { executable, prefixArgs } = configuredCommand(env);
  const args = claudeArgs({ model }, prefixArgs);
  let actualModel = null;
  let publicOutput = "";
  let resultSeen = false;
  let resultIsError = false;
  let stderr = "";
  let settled = false;
  let outputLimitExceeded = false;
  const eventWrites = [];

  const acceptOutput = (text) => {
    const encoded = Buffer.from(text, "utf8");
    if (encoded.length <= maxOutputBytes) {
      publicOutput = text;
      return;
    }
    publicOutput = encoded.subarray(0, maxOutputBytes).toString("utf8");
    outputLimitExceeded = true;
  };

  return await new Promise((resolve) => {
    const child = spawn(executable, args, {
      cwd: path.resolve(workspace),
      env,
      windowsHide: true,
      stdio: ["pipe", "pipe", "pipe"]
    });

    const complete = async ({ status, failureCode = null, exitCode = null }) => {
      if (settled) return;
      settled = true;
      clearTimeout(timer);
      await Promise.allSettled(eventWrites);
      const unsafeOutput = scanPrompt(publicOutput);
      if (unsafeOutput.length > 0) {
        publicOutput = "";
        status = "unsafe";
        failureCode = "UNSAFE_OUTPUT";
      } else if (outputLimitExceeded) {
        status = "failed";
        failureCode = "OUTPUT_LIMIT";
      } else if (resultIsError) {
        status = "failed";
        failureCode = failureCode || "CLAUDE_RESULT_ERROR";
      } else if (status === "succeeded" && (!resultSeen || publicOutput.trim().length === 0)) {
        status = "failed";
        failureCode = failureCode || "EMPTY_RESULT";
      }
      if (publicOutput.trim()) await writePublicOutput(job.directory, publicOutput.trim());
      const succeeded = status === "succeeded" && resultSeen && !resultIsError && publicOutput.trim().length > 0;
      const manifest = await updateJob(job.directory, {
        status: succeeded ? "succeeded" : status,
        actualModel,
        resultSeen,
        failureCode: succeeded ? null : failureCode,
        exitCode,
        completedAt: new Date().toISOString()
      });
      resolve({
        ok: succeeded,
        jobId: job.jobId,
        requestedModel: model || "default",
        actualModel,
        output: publicOutput.trim(),
        status: manifest.status,
        failureCode: manifest.failureCode,
        stderrPresent: stderr.trim().length > 0,
        unsafeOutputFindings: unsafeOutput
      });
    };

    const timer = setTimeout(() => {
      child.kill("SIGTERM");
      setTimeout(() => child.kill("SIGKILL"), 2000).unref();
      void complete({ status: "timed_out", failureCode: "TIMEOUT" });
    }, timeoutMs);

    const handleLine = (line) => {
      if (!line.trim()) return;
      try {
        const event = JSON.parse(line);
        const modelFromEvent = actualModelFrom(event);
        if (modelFromEvent && (!actualModel || event.type !== "result")) actualModel = modelFromEvent;
        const assistantText = extractAssistantText(event);
        if (assistantText && !publicOutput.includes(assistantText)) acceptOutput(assistantText);
        if (event.type === "result") {
          resultSeen = true;
          resultIsError = Boolean(event.is_error) || event.subtype === "error";
          if (typeof event.result === "string" && event.result.trim()) acceptOutput(event.result.trim());
        }
        if (event.type === "system" || event.type === "result") {
          eventWrites.push(appendEvent(job.directory, {
            at: new Date().toISOString(),
            type: event.type,
            subtype: event.subtype || null,
            model: modelFromEvent,
            isError: Boolean(event.is_error)
          }).catch(() => null));
        }
      } catch {
        // Ignore non-JSON diagnostic lines; never persist them because they may contain provider details.
      }
    };

    let stdoutBuffer = "";
    child.stdout.setEncoding("utf8");
    child.stdout.on("data", (chunk) => {
      stdoutBuffer += chunk;
      const lines = stdoutBuffer.split(/\r?\n/);
      stdoutBuffer = lines.pop() || "";
      for (const line of lines) handleLine(line);
      if (Buffer.byteLength(stdoutBuffer, "utf8") > maxOutputBytes * 2) {
        stdoutBuffer = stdoutBuffer.slice(0, maxOutputBytes);
        outputLimitExceeded = true;
      }
    });

    child.stderr.setEncoding("utf8");
    child.stderr.on("data", (chunk) => {
      if (stderr.length < 64 * 1024) stderr += chunk;
    });

    child.on("error", (error) => {
      void complete({ status: "unavailable", failureCode: error.code || "SPAWN_ERROR" });
    });

    child.on("close", (code) => {
      if (stdoutBuffer.trim()) handleLine(stdoutBuffer);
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

export async function runPreflight({ workspace, env = process.env, timeoutMs = 15000 }) {
  const { executable, prefixArgs } = configuredCommand(env);
  async function run(args) {
    return await new Promise((resolve) => {
      const child = spawn(executable, [...prefixArgs, ...args], {
        cwd: path.resolve(workspace),
        env,
        windowsHide: true,
        stdio: ["ignore", "pipe", "pipe"]
      });
      let stdout = "";
      child.stdout.setEncoding("utf8");
      child.stdout.on("data", (chunk) => { if (stdout.length < 128 * 1024) stdout += chunk; });
      const timer = setTimeout(() => child.kill("SIGTERM"), timeoutMs);
      child.on("error", (error) => {
        clearTimeout(timer);
        resolve({ ok: false, code: error.code || "SPAWN_ERROR", output: "" });
      });
      child.on("close", (code) => {
        clearTimeout(timer);
        resolve({ ok: code === 0, code, output: stdout.trim() });
      });
    });
  }

  const version = await run(["--version"]);
  if (!version.ok) return { ok: false, claudeInstalled: false, authenticated: false, failureCode: version.code };
  const help = await run(["--help"]);
  const requiredFlags = ["--permission-mode", "--output-format", "--verbose", "--no-session-persistence", "--no-chrome", "--tools"];
  const missingFlags = help.ok ? requiredFlags.filter((flag) => !help.output.includes(flag)) : requiredFlags;
  if (missingFlags.length > 0) {
    return { ok: false, claudeInstalled: true, authenticated: false, version: version.output.split(/\r?\n/)[0], failureCode: "UNSUPPORTED_CLI", missingFlags };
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
