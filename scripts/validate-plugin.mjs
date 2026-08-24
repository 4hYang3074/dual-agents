import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const manifestPath = path.join(root, ".codex-plugin", "plugin.json");
const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
const requiredStrings = ["name", "version", "description", "skills"];
for (const field of requiredStrings) {
  if (typeof manifest[field] !== "string" || !manifest[field].trim()) throw new Error(`Missing plugin field: ${field}`);
}
if (manifest.name !== "dual-agents") throw new Error("Plugin name must be dual-agents");
if (!/^\d+\.\d+\.\d+$/.test(manifest.version)) throw new Error("Plugin version must be strict semver");
if (manifest.author?.name !== "4hYang3074") throw new Error("Plugin author is not configured");
for (const field of ["displayName", "shortDescription", "longDescription", "developerName", "category", "defaultPrompt"]) {
  if (typeof manifest.interface?.[field] !== "string" || !manifest.interface[field].trim()) throw new Error(`Missing interface field: ${field}`);
}
if (!Array.isArray(manifest.interface.capabilities)) throw new Error("Capabilities must be an array");
await stat(path.resolve(root, manifest.skills));
process.stdout.write("Plugin manifest OK\n");
