import { describe, expect, it } from "vitest";
import { addressParts } from "./address-breaks";

describe("addressParts", () => {
  it("breaks a domain only after its dots and hyphens, never inside a name", () => {
    expect(addressParts("hofladen-mueller.example.com")).toEqual([
      "hofladen-",
      "mueller.",
      "example.",
      "com",
    ]);
  });

  it("breaks a page's address after its single slashes, keeping the scheme's // whole", () => {
    expect(addressParts("https://shop.example.com/de/kasse")).toEqual([
      "https://",
      "shop.",
      "example.",
      "com/",
      "de/",
      "kasse",
    ]);
  });

  it("breaks an email address after its @", () => {
    expect(addressParts("buchhaltung-8bee@kanzlei.example")).toEqual([
      "buchhaltung-",
      "8bee@",
      "kanzlei.",
      "example",
    ]);
  });

  it("gives a word without a dot, slash, hyphen or @ whole, and nothing for nothing", () => {
    expect(addressParts("localhost")).toEqual(["localhost"]);
    expect(addressParts("")).toEqual([]);
  });

  it("joined, its parts are the address", () => {
    const address = "https://a-b.example.org/path/to?x=1";
    expect(addressParts(address).join("")).toBe(address);
  });
});
