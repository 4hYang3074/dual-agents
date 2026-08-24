export function parseArgs(argv) {
  const result = { _: [] };
  for (let index = 0; index < argv.length; index += 1) {
    const token = argv[index];
    if (!token.startsWith("--")) {
      result._.push(token);
      continue;
    }

    const raw = token.slice(2);
    const equalIndex = raw.indexOf("=");
    const key = equalIndex >= 0 ? raw.slice(0, equalIndex) : raw;
    let value = equalIndex >= 0 ? raw.slice(equalIndex + 1) : true;

    if (equalIndex < 0 && argv[index + 1] && !argv[index + 1].startsWith("--")) {
      value = argv[index + 1];
      index += 1;
    }

    if (Object.hasOwn(result, key)) {
      result[key] = Array.isArray(result[key])
        ? [...result[key], value]
        : [result[key], value];
    } else {
      result[key] = value;
    }
  }
  return result;
}

export function requireString(args, key) {
  const value = args[key];
  if (typeof value !== "string" || value.trim() === "") {
    throw new Error(`Missing required option --${key}`);
  }
  return value;
}

export function optionalStrings(args, key) {
  const value = args[key];
  if (value === undefined) return [];
  return (Array.isArray(value) ? value : [value]).map(String);
}

export function integerOption(args, key, fallback, { min = 0, max = Number.MAX_SAFE_INTEGER } = {}) {
  if (args[key] === undefined) return fallback;
  const parsed = Number.parseInt(String(args[key]), 10);
  if (!Number.isInteger(parsed) || parsed < min || parsed > max) {
    throw new Error(`--${key} must be an integer between ${min} and ${max}`);
  }
  return parsed;
}
