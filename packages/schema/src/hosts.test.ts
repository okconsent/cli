import { describe, expect, test } from "vitest";
import { hostBelongsTo } from "./hosts";

describe("hostBelongsTo", () => {
  test("a domain itself and its subdomains belong to it", () => {
    expect(hostBelongsTo("example.com", ["example.com"])).toBe(true);
    expect(hostBelongsTo("www.example.com", ["example.com"])).toBe(true);
    expect(hostBelongsTo("a.b.example.com", ["example.com"])).toBe(true);
  });

  test("any of the domains will do", () => {
    expect(
      hostBelongsTo("img.example-cdn.net", ["example.com", "example-cdn.net"]),
    ).toBe(true);
  });

  test("a parent or a sibling of a domain does not belong to it", () => {
    expect(hostBelongsTo("example.com", ["www.example.com"])).toBe(false);
    expect(hostBelongsTo("api.example.com", ["www.example.com"])).toBe(false);
  });

  test("only whole labels match: a name that merely ends the same is another", () => {
    expect(hostBelongsTo("badexample.com", ["example.com"])).toBe(false);
    expect(hostBelongsTo("example.com.evil.test", ["example.com"])).toBe(false);
  });

  test("another customer of a shared platform does not belong to a customer's address", () => {
    expect(hostBelongsTo("tracker.myshopify.com", ["shop.myshopify.com"])).toBe(
      false,
    );
    expect(hostBelongsTo("other.github.io", ["name.github.io"])).toBe(false);
    expect(
      hostBelongsTo("cdn.shop.myshopify.com", ["shop.myshopify.com"]),
    ).toBe(true);
  });

  test("case does not matter on either side", () => {
    expect(hostBelongsTo("WWW.Example.COM", ["example.com"])).toBe(true);
    expect(hostBelongsTo("www.example.com", ["Example.COM"])).toBe(true);
  });

  test("a leading dot, as a cookie's domain has, is removed on either side", () => {
    expect(hostBelongsTo(".example.com", ["example.com"])).toBe(true);
    expect(hostBelongsTo("www.example.com", [".example.com"])).toBe(true);
    expect(hostBelongsTo(".badexample.com", [".example.com"])).toBe(false);
  });

  test("no domains, or an empty one, take nothing in", () => {
    expect(hostBelongsTo("example.com", [])).toBe(false);
    expect(hostBelongsTo("example.com", [""])).toBe(false);
    expect(hostBelongsTo("", [""])).toBe(false);
  });
});
