import { z } from "zod";

const parsed = (value: string): unknown => {
  try {
    return JSON.parse(value);
  } catch {
    return undefined;
  }
};

/** The value the tool wanted, when there is only one thing the model can have meant. */
function meant(value: unknown, expected: string): unknown {
  if (typeof value === "string") {
    if ((expected === "number" || expected === "int") && value.trim() !== "" && Number.isFinite(Number(value))) return Number(value);
    if (expected === "boolean" && /^(true|false)$/.test(value)) return value === "true";
    if (expected === "array" || expected === "object") {
      const inner = parsed(value);
      if (expected === "array" ? Array.isArray(inner) : inner !== null && typeof inner === "object" && !Array.isArray(inner)) return inner;
    }
  }
  if (expected === "array" && value !== null && value !== undefined) return [value];
  return undefined;
}

/** Puts right small mistakes that smaller models make in a call, such as "20" for 20. Input that is fine is left alone. */
export function repairInput(shape: z.ZodRawShape, input: unknown): unknown {
  const schema = z.object(shape);
  let fixed: unknown = typeof input === "string" ? (parsed(input) ?? input) : input;
  for (let round = 0; round < 4; round += 1) {
    const result = schema.safeParse(fixed);
    if (result.success || fixed === null || typeof fixed !== "object") return fixed;
    const copy = structuredClone(fixed) as Record<PropertyKey, unknown>;
    let changed = false;
    for (const issue of result.error.issues) {
      if (issue.code !== "invalid_type" || issue.path.length === 0) continue;
      const key = issue.path.at(-1)!;
      const holder = issue.path.slice(0, -1).reduce<unknown>((at, step) => (at as Record<PropertyKey, unknown> | undefined)?.[step], copy) as Record<PropertyKey, unknown> | undefined;
      if (!holder || typeof holder !== "object" || !(key in holder)) continue;
      if (holder[key] === null && !Array.isArray(holder)) {
        delete holder[key];
        changed = true;
        continue;
      }
      const value = meant(holder[key], issue.expected);
      if (value === undefined) continue;
      holder[key] = value;
      changed = true;
    }
    if (!changed) return fixed;
    fixed = copy;
  }
  return fixed;
}
