import test from "node:test";
import assert from "node:assert/strict";
import { assertSafeInput, scanContextPaths, scanPrompt } from "../skills/dual-agents/scripts/lib/sanitizer.mjs";

test("accepts ordinary engineering context", () => {
  assert.doesNotThrow(() => assertSafeInput("Review src/service.mjs and the synthetic test fixture."));
});

test("rejects private keys and common provider tokens", () => {
  assert.deepEqual(scanPrompt("-----BEGIN PRIVATE KEY-----"), ["private-key"]);
  assert.ok(scanPrompt("Authorization: Bearer abcdefghijklmnopqrstuvwxyz1234").includes("bearer-token"));
});

test("rejects restricted context paths without rejecting textual policy discussion", () => {
  assert.equal(scanPrompt("Do not read .env files.").length, 0);
  assert.deepEqual(scanContextPaths(["project/.env.production"]), ["restricted-path:.env.production"]);
});
