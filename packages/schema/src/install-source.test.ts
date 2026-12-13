import { describe, expect, it } from "vitest";
import { installSourceOf, withInstallSource } from "./install-source";

describe("installSourceOf", () => {
  it("reads the source that withInstallSource writes", () => {
    const url = withInstallSource(
      "https://cdn.okconsent.com/s/site-1.js",
      "wordpress-plugin",
    );
    expect(installSourceOf(url)).toBe("wordpress-plugin");
  });

  it("is null for an address without a source, with one off the list, or no address", () => {
    expect(installSourceOf("https://cdn.okconsent.com/s/site-1.js")).toBeNull();
    expect(
      installSourceOf("https://cdn.okconsent.com/s/site-1.js?src=newsletter"),
    ).toBeNull();
    expect(installSourceOf("/s/site-1.js?src=cli")).toBeNull();
  });
});
