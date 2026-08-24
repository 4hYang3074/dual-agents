#!/usr/bin/env node
import process from "node:process";

const args = process.argv.slice(2);
if (args.includes("--version")) {
  process.stdout.write("9.9.9 (Fake Claude Code)\n");
  process.exit(0);
}
if (args[0] === "auth" && args[1] === "status") {
  process.stdout.write('{"loggedIn":true}\n');
  process.exit(0);
}
if (args.includes("--help")) {
  if (process.env.FAKE_CLAUDE_MODE === "missing-flag") {
    process.stdout.write("--permission-mode --output-format --verbose --no-session-persistence --tools\n  auth Manage authentication\n");
  } else {
    process.stdout.write("--permission-mode --output-format --verbose --no-session-persistence --no-chrome --tools\n  auth Manage authentication\n");
  }
  process.exit(0);
}

let model = "fake-default";
const modelIndex = args.indexOf("--model");
if (modelIndex >= 0 && args[modelIndex + 1]) model = args[modelIndex + 1];

for await (const _chunk of process.stdin) {
  // Consume prompt without replaying it.
}

const mode = process.env.FAKE_CLAUDE_MODE || "success";
if (mode === "preinit-rate-limit") {
  process.stderr.write("Rate limit reached. Too many requests.\n");
  process.exit(1);
}
if (mode === "preinit-hang") {
  setInterval(() => {}, 1000);
}
const initializedModel = mode === "mismatch" ? "claude-sonnet-fake" : model;
const permissionMode = mode === "unrestricted" ? "auto" : "plan";
const tools = mode === "unrestricted" ? ["Read", "Bash"] : ["Read", "Glob", "Grep"];
process.stdout.write(`${JSON.stringify({ type: "system", subtype: "init", model: initializedModel, permissionMode, tools })}\n`);
if (!new Set(["model-error", "empty"]).has(mode)) {
  process.stdout.write(`${JSON.stringify({ type: "assistant", message: { model: initializedModel, content: [{ type: "text", text: mode === "oversize" ? "x".repeat(4096) : "Independent advisory result" }] } })}\n`);
}

if (mode === "hang") {
  setInterval(() => {}, 1000);
} else if (mode === "partial") {
  process.exit(7);
} else if (mode === "multi-partial") {
  process.stdout.write(`${JSON.stringify({ type: "assistant", message: { model: initializedModel, content: [{ type: "text", text: "Second advisory segment" }] } })}\n`);
  process.exit(7);
} else if (mode === "oversize") {
  process.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "small result", modelUsage: { [initializedModel]: {} } })}\n`);
  process.exit(0);
} else if (mode === "secret") {
  process.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "-----BEGIN PRIVATE KEY-----", modelUsage: { [model]: {} } })}\n`);
  process.exit(0);
} else if (mode === "model-error") {
  process.stderr.write('Model "missing" is not a recognized model id.\n');
  process.exit(1);
} else if (mode === "empty") {
  process.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "" })}\n`);
  process.exit(0);
} else if (mode === "error") {
  process.stdout.write(`${JSON.stringify({ type: "result", subtype: "error", is_error: true, result: "Review failed" })}\n`);
  process.exit(1);
} else {
  process.stdout.write(`${JSON.stringify({ type: "result", subtype: "success", is_error: false, result: "Independent advisory result", modelUsage: { [initializedModel]: {}, "fake-helper": {} } })}\n`);
  process.exit(0);
}
