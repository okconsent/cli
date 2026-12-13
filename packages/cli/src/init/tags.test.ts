import { describe, expect, it } from "vitest";
import { findOtherAttributes } from "./tags";

describe("the attributes of a page that are not read as handlers", () => {
  it("are every other attribute with a value, as written and decoded, outside comments and scripts", () => {
    const source = [
      '<div x-data="{ open: false }" class=menu>',
      "<button @click='Cookiebot.renew()' hx-on::after-request=\"a &amp;&amp; b()\">x</button>",
      '<a href="#" onclick="Cookiebot.renew()" href="javascript:void 0">y</a>',
      '<!-- <b x-init="Cookiebot.hide()"></b> -->',
      "<script>var html = '<i x-init=\"Cookiebot.show()\"></i>';</script>",
    ].join("\n");
    expect(
      findOtherAttributes(source).map(
        ({ name, code, codeStart, start, end }) => ({
          name,
          code,
          at: source.slice(codeStart, codeStart + 3),
          attribute: source.slice(start, end),
        }),
      ),
    ).toEqual([
      {
        name: "x-data",
        code: "{ open: false }",
        at: "{ o",
        attribute: 'x-data="{ open: false }"',
      },
      { name: "class", code: "menu", at: "men", attribute: "class=menu" },
      {
        name: "@click",
        code: "Cookiebot.renew()",
        at: "Coo",
        attribute: "@click='Cookiebot.renew()'",
      },
      {
        name: "hx-on::after-request",
        code: "a && b()",
        at: "a &",
        attribute: 'hx-on::after-request="a &amp;&amp; b()"',
      },
    ]);
  });

  it("leave out those that hold an address, but not their bound forms", () => {
    const source =
      '<img src="/klaro.js" srcset="klaro.png 2x"><form action="/x"><a href="klaro.html" :href="klaro.url()" v-bind:src="Cookiebot.src">';
    expect(findOtherAttributes(source).map(({ name }) => name)).toEqual([
      ":href",
      "v-bind:src",
    ]);
  });
});
