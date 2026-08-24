import path from "node:path";

const SECRET_PATTERNS = [
  ["private-key", /-----BEGIN (?:RSA |EC |OPENSSH |DSA )?PRIVATE KEY-----/i],
  ["aws-access-key", /\b(?:AKIA|ASIA)[A-Z0-9]{16}\b/],
  ["github-token", /\bgh[oprsu]_[A-Za-z0-9_]{30,}\b/],
  ["openai-key", /\bsk-(?:proj-)?[A-Za-z0-9_-]{20,}\b/],
  ["anthropic-key", /\bsk-ant-[A-Za-z0-9_-]{20,}\b/],
  ["bearer-token", /\bBearer\s+[A-Za-z0-9._~+/=-]{20,}\b/i],
  ["connection-string-password", /(?:postgres(?:ql)?|mysql|mongodb(?:\+srv)?):\/\/[^\s:@]+:[^\s@]{8,}@/i]
];

const RESTRICTED_BASENAMES = [
  /^\.env(?:\..+)?$/i,
  /^(?:id_rsa|id_dsa|id_ecdsa|id_ed25519)$/i,
  /^(?:credentials|secrets?)\.json$/i,
  /\.(?:pem|p12|pfx|key|keystore)$/i
];

const PLACEHOLDER_MARKERS = ["example", "placeholder", "redacted", "dummy", "changeme", "test-only", "${", "<"];

export function scanPrompt(prompt) {
  const findings = [];
  for (const [code, expression] of SECRET_PATTERNS) {
    if (expression.test(prompt)) findings.push(code);
  }

  const assignment = /\b(?:api[_-]?key|access[_-]?token|auth[_-]?token|password|secret)\b\s*[:=]\s*["']?([A-Za-z0-9_./+=-]{16,})/gi;
  for (const match of prompt.matchAll(assignment)) {
    const value = match[1].toLowerCase();
    if (!PLACEHOLDER_MARKERS.some((marker) => value.includes(marker))) {
      findings.push("secret-assignment");
      break;
    }
  }
  return [...new Set(findings)];
}

export function scanContextPaths(contextPaths = []) {
  const findings = [];
  for (const rawPath of contextPaths) {
    const base = path.basename(rawPath);
    if (RESTRICTED_BASENAMES.some((pattern) => pattern.test(base))) {
      findings.push(`restricted-path:${base}`);
    }
  }
  return findings;
}

export function assertSafeInput(prompt, contextPaths = []) {
  const findings = [...scanPrompt(prompt), ...scanContextPaths(contextPaths)];
  if (findings.length > 0) {
    const error = new Error("Claude input failed the privacy preflight");
    error.code = "UNSAFE_INPUT";
    error.findings = findings;
    throw error;
  }
}
