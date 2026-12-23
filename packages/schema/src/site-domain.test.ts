import { describe, expect, it } from "vitest";
import { PLATFORMS_MISSING_FROM_THE_LIST, siteDomainFrom } from "./site-domain";

describe("siteDomainFrom", () => {
  it("keeps the registrable domain the caller parsed", () => {
    expect(siteDomainFrom("www.example.com", "example.com")).toBe(
      "example.com",
    );
    expect(siteDomainFrom("shop.eu.example.co.uk", "example.co.uk")).toBe(
      "example.co.uk",
    );
    expect(siteDomainFrom("cdn.shop.myshopify.com", "shop.myshopify.com")).toBe(
      "shop.myshopify.com",
    );
  });

  it("takes a customer's own name on a platform the suffix list lacks", () => {
    expect(PLATFORMS_MISSING_FROM_THE_LIST.has("wordpress.com")).toBe(true);
    expect(siteDomainFrom("a.wordpress.com", "wordpress.com")).toBe(
      "a.wordpress.com",
    );
    expect(siteDomainFrom("www.a.wordpress.com", "wordpress.com")).toBe(
      "a.wordpress.com",
    );
    expect(siteDomainFrom("b.wordpress.com", "wordpress.com")).toBe(
      "b.wordpress.com",
    );
    expect(siteDomainFrom("a.wordpress.com", "wordpress.com")).not.toBe(
      siteDomainFrom("b.wordpress.com", "wordpress.com"),
    );
  });

  it("keeps a host with nothing to register under as its own domain", () => {
    expect(siteDomainFrom("localhost", "")).toBe("localhost");
    expect(siteDomainFrom("127.0.0.1", "127.0.0.1")).toBe("127.0.0.1");
  });
});
