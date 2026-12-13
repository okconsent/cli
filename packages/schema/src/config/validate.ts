import { z } from "zod";
import { siteConfigSchema } from "./schema";
import type { ConfigValidationResult } from "./types";

function formatPath(path: readonly PropertyKey[]): string {
  let result = "";
  for (const segment of path) {
    if (typeof segment === "number") result += `[${segment}]`;
    else result += result === "" ? String(segment) : `.${String(segment)}`;
  }
  return result;
}

export function validateSiteConfig(input: unknown): ConfigValidationResult {
  const result = siteConfigSchema.safeParse(input);
  if (result.success) return { ok: true, value: result.data };
  return {
    ok: false,
    errors: result.error.issues.map((issue) => ({
      path: formatPath(issue.path),
      message: issue.message,
    })),
  };
}

/** JSON Schema for configuration files (the input shape, before defaults). */
export function siteConfigJsonSchema(): Record<string, unknown> {
  return z.toJSONSchema(siteConfigSchema, { io: "input" });
}
