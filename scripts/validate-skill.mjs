import { readFile, stat } from "node:fs/promises";
import path from "node:path";

const root = process.cwd();
const skillRoot = path.join(root, "skills", "dual-agents");
const skill = await readFile(path.join(skillRoot, "SKILL.md"), "utf8");
const metadata = await readFile(path.join(skillRoot, "agents", "openai.yaml"), "utf8");
if (!skill.startsWith("---\nname: dual-agents\n")) throw new Error("Invalid Skill frontmatter or name");
if (!skill.includes("Use only when the user invokes $dual-agents")) throw new Error("Skill description must enforce explicit activation");
if (!metadata.includes("allow_implicit_invocation: false")) throw new Error("Implicit invocation must be disabled");
if (/\[TODO:|TODO_PLACEHOLDER|Local developer/.test(`${skill}\n${metadata}`)) throw new Error("Scaffold placeholder remains");

const linkedReferences = [...skill.matchAll(/\]\(references\/([^)]+)\)/g)].map((match) => match[1]);
if (linkedReferences.length < 5) throw new Error("Expected collaboration references are not linked");
for (const reference of linkedReferences) await stat(path.join(skillRoot, "references", reference));
await stat(path.join(skillRoot, "scripts", "dual-agents.mjs"));
process.stdout.write(`Skill OK: ${linkedReferences.length} references\n`);
