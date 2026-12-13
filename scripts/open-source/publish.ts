/**
 * Decides what a release run may publish. Nothing is published unless all of
 * these hold: the run asks for it (`RELEASE_PUBLISH=true`, set by the manual
 * workflow input), open-source.json has no placeholder left, the unit is
 * approved in open-source.json, an npm token is present, every workspace
 * package it depends on is on npm or published first in the same run, and the
 * version is not on the registry yet.
 */
import type { OpenSourceConfig } from "./config";

export type PublishDecision =
  | { name: string; version: string; action: "publish" }
  | { name: string; version: string; action: "skip"; reason: string };

export interface PublishInput {
  name: string;
  version: string;
  unitPath: string;
  /** The staged packages this one depends on (name and the version staged). */
  workspaceDependencies: { name: string; version: string }[];
}

/** Where `open-source.json` still has a value like `<ORG>`; the schema comment is skipped. */
export function findPlaceholders(value: unknown, at = ""): string[] {
  if (typeof value === "string") return /<[^<>]+>/.test(value) ? [at] : [];
  if (Array.isArray(value)) {
    return value.flatMap((item, index) =>
      findPlaceholders(item, `${at}[${index}]`),
    );
  }
  if (value && typeof value === "object") {
    return Object.entries(value).flatMap(([key, item]) =>
      key === "$comment"
        ? []
        : findPlaceholders(item, at ? `${at}.${key}` : key),
    );
  }
  return [];
}

export function publishPlan(
  config: OpenSourceConfig,
  packages: PublishInput[],
  env: Record<string, string | undefined>,
  isPublished: (name: string, version: string) => boolean,
): PublishDecision[] {
  const requested = env.RELEASE_PUBLISH === "true";
  const approved = (pkg: PublishInput) =>
    config.units.find((unit) => unit.path === pkg.unitPath)?.publishApproved ===
    true;
  if (requested) {
    const placeholders = findPlaceholders(config);
    if (placeholders.length > 0) {
      throw new Error(
        `open-source.json still has placeholders (${placeholders.join(", ")}); fill them before publishing.`,
      );
    }
    if (!env.NODE_AUTH_TOKEN && packages.some(approved)) {
      throw new Error(
        "Publishing is approved but there is no npm token (NODE_AUTH_TOKEN, from the NPM_TOKEN secret).",
      );
    }
  }
  const publishing = new Set<string>();
  return packages.map((pkg) => {
    const { name, version } = pkg;
    const skip = (reason: string): PublishDecision => ({
      name,
      version,
      action: "skip",
      reason,
    });
    if (!requested) return skip("dry run (RELEASE_PUBLISH is not true)");
    if (!approved(pkg)) {
      return skip(
        `not approved: publishApproved is false for ${pkg.unitPath} in open-source.json`,
      );
    }
    if (isPublished(name, version)) {
      return skip("this version is already on npm");
    }
    for (const dependency of pkg.workspaceDependencies) {
      if (
        !publishing.has(dependency.name) &&
        !isPublished(dependency.name, dependency.version)
      ) {
        throw new Error(
          `${name}@${version} depends on ${dependency.name}@${dependency.version}, which is not on npm and is not published first in this run.`,
        );
      }
    }
    publishing.add(name);
    return { name, version, action: "publish" };
  });
}
