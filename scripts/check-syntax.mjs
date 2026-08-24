import { readdir } from "node:fs/promises";
import { spawnSync } from "node:child_process";
import path from "node:path";
import process from "node:process";

async function collect(directory) {
  const files = [];
  for (const entry of await readdir(directory, { withFileTypes: true })) {
    const resolved = path.join(directory, entry.name);
    if (entry.isDirectory() && entry.name !== ".git" && entry.name !== "node_modules") {
      files.push(...await collect(resolved));
    } else if (entry.isFile() && entry.name.endsWith(".mjs")) {
      files.push(resolved);
    }
  }
  return files;
}

const files = await collect(process.cwd());
for (const file of files) {
  const result = spawnSync(process.execPath, ["--check", file], { encoding: "utf8" });
  if (result.status !== 0) {
    process.stderr.write(result.stderr || result.stdout);
    process.exit(1);
  }
}
process.stdout.write(`Syntax OK: ${files.length} files\n`);
