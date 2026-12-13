import { CONSENT_TOOLS } from "@okconsent/schema/consent-tools";
import { describe, expect, it } from "vitest";
import {
  controlMentions,
  controlsIn,
  type MarkupKind,
  shortcodesIn,
} from "./controls";

/** Each start tag's replacement and what was found on it. */
const plan = (text: string, kind: MarkupKind = "page") =>
  controlsIn(text, kind, CONSENT_TOOLS).map(
    ({ start, end, replacement, found }) => ({
      tag: text.slice(start, end),
      replacement,
      found: found.map(({ tool, attribute, matched, does, left }) => ({
        tool,
        attribute,
        matched,
        does,
        ...(left ? { left } : {}),
      })),
    }),
  );

describe("a control wired to a banner by a static attribute", () => {
  it("gets data-okc-open next to everything it has", () => {
    expect(
      plan('<a href="#" class="footer cky-banner-element">Cookie settings</a>'),
    ).toEqual([
      {
        tag: '<a href="#" class="footer cky-banner-element">',
        replacement:
          '<a data-okc-open href="#" class="footer cky-banner-element">',
        found: [
          {
            tool: "cookieyes",
            attribute: "class",
            matched: "cky-banner-element",
            does: "opens",
          },
        ],
      },
    ]);
    expect(
      plan(
        '<button type="button" data-cc="show-preferencesModal">x</button>',
      )[0]?.replacement,
    ).toBe(
      '<button data-okc-open type="button" data-cc="show-preferencesModal">',
    );
  });

  it("in JSX and component markup too, a self-closing tag included", () => {
    expect(
      plan('return <span className="termly-display-preferences" />;', "jsx")[0]
        ?.replacement,
    ).toBe('<span data-okc-open className="termly-display-preferences" />');
    expect(
      plan('<a class="ot-sdk-show-settings">Cookies</a>', "markup")[0]
        ?.replacement,
    ).toBe('<a data-okc-open class="ot-sdk-show-settings">');
  });

  it("matches a link's address as the vendor documents it", () => {
    expect(plan('<a href="/privacy?cmpscreen">x</a>')[0]?.found).toMatchObject([
      { tool: "consentmanager", matched: "?cmpscreen", does: "opens" },
    ]);
    expect(plan('<a href="#reopenBanner">x</a>')[0]?.replacement).toBe(
      '<a data-okc-open href="#reopenBanner">',
    );
    expect(plan('<a href="?cmpscreen&x=1">x</a>')).toEqual([]);
    expect(plan('<a href="?cmpscreendsar=123">x</a>')[0]?.found).toEqual([
      {
        tool: "consentmanager",
        attribute: "href",
        matched: "?cmpscreendsar=",
        does: "form",
        left: "action",
      },
    ]);
  });

  it("leaves a control that does anything but open to a person", () => {
    expect(plan('<button data-cc="accept-all">Accept</button>')).toEqual([
      {
        tag: '<button data-cc="accept-all">',
        replacement: undefined,
        found: [
          {
            tool: "vanilla-cookieconsent",
            attribute: "data-cc",
            matched: "accept-all",
            does: "accepts",
            left: "action",
          },
        ],
      },
    ]);
    expect(plan('<div id="cky-auto-cookie-policy"></div>')[0]?.found).toEqual([
      {
        tool: "cookieyes",
        attribute: "id",
        matched: "cky-auto-cookie-policy",
        does: "embed",
        left: "action",
      },
    ]);
  });

  it("does nothing where data-okc-open is there already", () => {
    expect(plan('<a class="cky-banner-element" data-okc-open>x</a>')).toEqual(
      [],
    );
  });
});

describe("a control that cannot be switched safely", () => {
  it("is a dynamic binding", () => {
    for (const [text, kind] of [
      ["<a :class=\"['cky-banner-element', x]\">x</a>", "markup"],
      ['<a className={clsx("cky-banner-element")}>x</a>', "jsx"],
      ['<a class="{open} cky-banner-element">x</a>', "markup"],
    ] as const) {
      expect(plan(text, kind)[0], text).toMatchObject({
        replacement: undefined,
        found: [{ tool: "cookieyes", left: "dynamic" }],
      });
    }
  });

  it("is built by the template inside the tag", () => {
    expect(
      plan('<a class="cky-banner-element" {{ attributes }}>x</a>')[0],
    ).toMatchObject({ replacement: undefined, found: [{ left: "templated" }] });
  });

  it("is markup inside a string of code", () => {
    expect(
      plan(
        "const html = '<a class=\"cky-banner-element\">x</a>';\nexport default () => <p />;",
        "jsx",
      )[0],
    ).toMatchObject({ replacement: undefined, found: [{ left: "string" }] });
  });

  it("is not looked for in scripts, styles and comments", () => {
    expect(
      plan(
        '<script>var a = \'<a class="cky-banner-element">\';</script>\n<!-- <a class="cky-banner-element"> -->',
      ),
    ).toEqual([]);
  });
});

describe("a control that does something else on a click as well", () => {
  /** The first tag's replacement and why it was left, with the address it goes to. */
  const left = (text: string, kind: MarkupKind = "page") => {
    const [tag] = controlsIn(text, kind, CONSENT_TOOLS);
    return {
      replacement: tag?.replacement,
      left: tag?.found.map(({ left, address, element }) => ({
        left,
        ...(address !== undefined ? { address } : {}),
        ...(element !== undefined ? { element } : {}),
      })),
    };
  };

  it("is left to a person when its link goes to another address", () => {
    expect(left('<a href="/datenschutz?cmpscreen">x</a>')).toEqual({
      replacement: undefined,
      left: [{ left: "address", address: "/datenschutz?cmpscreen" }],
    });
    expect(
      left('<a href="/privacy" onclick="Cookiebot.renew()">x</a>'),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "address", address: "/privacy" }],
    });
    for (const [text, address] of [
      [
        '<a href="/privacy#uc-central-modal-show">x</a>',
        "/privacy#uc-central-modal-show",
      ],
      [
        '<a href="https://shop.example/pages/x#reopenBanner">x</a>',
        "https://shop.example/pages/x#reopenBanner",
      ],
      [
        '<a href="/cookie-policy" class="cky-banner-element">x</a>',
        "/cookie-policy",
      ],
      ['<a href="" class="cky-banner-element">x</a>', ""],
    ] as const) {
      expect(left(text), text).toEqual({
        replacement: undefined,
        left: [{ left: "address", address }],
      });
    }
    expect(
      left('<a :href="url" class="cky-banner-element">x</a>', "markup"),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "address" }],
    });
  });

  it("is left to a person when it submits a form, is another element or holds a link", () => {
    expect(
      left('<button type="submit" class="btn cky-banner-element">x</button>'),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "submit" }],
    });
    expect(
      left(
        '<div class="cky-banner-element"><a href="/imprint">Imprint</a></div>',
      ),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "element", element: "div" }],
    });
    expect(
      left('<Link className="cky-banner-element" href="/x">x</Link>', "jsx"),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "element", element: "Link" }],
    });
    expect(
      left(
        '<span class="cky-banner-element">Cookies <a href="/imprint">Imprint</a></span>',
      ),
    ).toEqual({ replacement: undefined, left: [{ left: "contains" }] });
    expect(
      left(
        '<li class="cky-banner-element">Cookies\n<li><a href="/imprint">x</a>',
      ),
    ).toMatchObject({
      replacement: '<li data-okc-open class="cky-banner-element">',
    });
    expect(
      left('<li class="cky-banner-element"><input type="checkbox">'),
    ).toEqual({ replacement: undefined, left: [{ left: "contains" }] });
  });

  it("is left to a person when its javascript: address runs the site's own code", () => {
    expect(
      left('<a href="javascript:openChat()" class="cky-banner-element">x</a>'),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "script", address: "javascript:openChat()" }],
    });
    for (const href of [
      "javascript:void(0)",
      "javascript:void(0);",
      "javascript: void 0",
      "javascript:;",
      "javascript:",
    ]) {
      expect(
        left(`<a href="${href}" class="cky-banner-element">x</a>`).replacement,
        href,
      ).toBe(`<a data-okc-open href="${href}" class="cky-banner-element">`);
    }
  });

  it("is left to a person inside a link that leaves the page or a submit button", () => {
    expect(
      left(
        '<a href="/privacy"><span class="cky-banner-element">Cookies</span></a>',
      ),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "inside", address: "/privacy", element: "a" }],
    });
    expect(
      left(
        '<a href="/privacy">\n  <img class="cky-banner-element" src="/c.svg" alt="">\n</a>',
      ),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "inside", address: "/privacy", element: "a" }],
    });
    expect(
      left(
        '<form><button type="submit"><span class="cky-banner-element">x</span></button></form>',
      ),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "inside", element: "button" }],
    });
    expect(
      left('<a href="#"><span class="cky-banner-element">x</span></a>')
        .replacement,
    ).toBe('<span data-okc-open class="cky-banner-element">');
    expect(
      left(
        '<a href="/imprint">Imprint</a> <span class="cky-banner-element">x</span>',
      ).replacement,
    ).toBe('<span data-okc-open class="cky-banner-element">');
  });

  it("is inside a link that is never closed, as browsers rebuild it around later content", () => {
    expect(
      left(
        '<p><a href="/x">unclosed</p><span class="cky-banner-element">Cookies</span>',
      ),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "inside", address: "/x", element: "a" }],
    });
    expect(
      left(
        '<p><a href="/x">closed</a></p><span class="cky-banner-element">Cookies</span>',
      ).replacement,
    ).toBe('<span data-okc-open class="cky-banner-element">');
  });

  it("is a component in a component's markup, by its case as in JSX", () => {
    expect(
      left(
        '<Link href="/privacy" class="cky-banner-element">x</Link>',
        "markup",
      ),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "element", element: "Link" }],
    });
    expect(
      left('<Button class="cky-banner-element">x</Button>', "markup"),
    ).toEqual({
      replacement: undefined,
      left: [{ left: "element", element: "Button" }],
    });
    expect(
      left('<BUTTON class="cky-banner-element">x</BUTTON>').replacement,
    ).toBe('<BUTTON data-okc-open class="cky-banner-element">');
  });

  it("is switched when a click on it only opens the settings", () => {
    for (const [text, replacement] of [
      ['<a href="?cmpscreen">x</a>', '<a data-okc-open href="?cmpscreen">'],
      ['<a href="/?cmpscreen">x</a>', '<a data-okc-open href="/?cmpscreen">'],
      [
        '<a href="#reopenBanner">x</a>',
        '<a data-okc-open href="#reopenBanner">',
      ],
      [
        '<a href="#uc-central-modal-show">x</a>',
        '<a data-okc-open href="#uc-central-modal-show">',
      ],
      [
        '<a class="cky-banner-element">x</a>',
        '<a data-okc-open class="cky-banner-element">',
      ],
      [
        '<button class="cky-banner-element">x</button>',
        '<button data-okc-open class="cky-banner-element">',
      ],
      [
        '<span class="cky-banner-element"><b>Cookies</b></span>',
        '<span data-okc-open class="cky-banner-element">',
      ],
      [
        '<img class="cky-banner-element" src="/c.svg" alt="Cookies">',
        '<img data-okc-open class="cky-banner-element" src="/c.svg" alt="Cookies">',
      ],
      [
        '<li class="cky-banner-element">Cookies</li><li><a href="/x">x</a></li>',
        '<li data-okc-open class="cky-banner-element">',
      ],
    ] as const) {
      expect(left(text).replacement, text).toBe(replacement);
    }
  });
});

describe("data-okc-open on a switched tag", () => {
  it("goes right after the element's name, so an unquoted value stays as it was", () => {
    expect(
      plan("<a class=cky-banner-element href=#cookies/>x</a>")[0]?.replacement,
    ).toBe("<a data-okc-open class=cky-banner-element href=#cookies/>");
  });
});

describe("a handler that holds exactly one documented open call", () => {
  it("matches with spaces only outside strings", () => {
    expect(
      plan(`<a href="#" onclick="__cmp( 'showScreen' )">x</a>`)[0]?.replacement,
    ).toBe('<a data-okc-open href="#">');
    expect(plan(`<a href="#" onclick="__cmp('show Screen')">x</a>`)).toEqual(
      [],
    );
  });

  it("is dropped, or a javascript: address becomes #, and the control gets data-okc-open", () => {
    expect(plan('<a href="#" onclick="return klaro.show();">x</a>')).toEqual([
      {
        tag: '<a href="#" onclick="return klaro.show();">',
        replacement: '<a data-okc-open href="#">',
        found: [
          {
            tool: "klaro",
            attribute: "onclick",
            matched: "klaro.show()",
            does: "opens",
          },
        ],
      },
    ]);
    expect(
      plan('<a href="javascript:UC_UI.showSecondLayer();">x</a>')[0]
        ?.replacement,
    ).toBe('<a data-okc-open href="#">');
    expect(
      plan('<a href="javascript: Cookiebot.renew()">x</a>')[0]?.replacement,
    ).toBe('<a data-okc-open href="#">');
    expect(
      plan('<a onclick="window.Cookiebot.show()" href="#">x</a>')[0]
        ?.replacement,
    ).toBe('<a data-okc-open href="#">');
    expect(
      plan('<a href="#" onclick="__cmp(&quot;showScreen&quot;)">x</a>')[0]
        ?.replacement,
    ).toBe('<a data-okc-open href="#">');
    expect(
      plan(
        '<button class="btn isense-reopen-widget-button" onclick="showPreferences(this);event.preventDefault();" aria-haspopup="dialog">x</button>',
      )[0]?.replacement,
    ).toBe(
      '<button data-okc-open class="btn isense-reopen-widget-button" aria-haspopup="dialog">',
    );
  });

  it("is left to the call reports when it does anything else, or outside a page", () => {
    expect(
      plan('<a href="#" onclick="UC_UI.showSecondLayer(); track()">x</a>'),
    ).toEqual([]);
    expect(
      plan('<a href="#" onclick="return klaro.show();">x</a>', "markup"),
    ).toEqual([]);
    expect(plan('<a href="javascript: Cookiebot.withdraw()">x</a>')).toEqual(
      [],
    );
  });
});

describe("a WordPress shortcode of a banner", () => {
  it("is found as written in a template, by its name and what follows it", () => {
    const text =
      '<?php echo do_shortcode(\'[cookie_settings]\'); ?>\n[borlabs-cookie type="btn-cookie-preference" title="x"/]\n[cookie_settingsX] [cookie_audit columns="x"]';
    expect(
      shortcodesIn(text, CONSENT_TOOLS).map(
        ({ tool, shortcode, does, offset }) => [
          tool,
          shortcode,
          does,
          text.slice(0, offset).split("\n").length,
        ],
      ),
    ).toEqual([
      ["cookieyes", "cookie_settings", "opens", 1],
      [
        "borlabs-cookie",
        'borlabs-cookie type="btn-cookie-preference"',
        "opens",
        2,
      ],
      ["cookieyes", "cookie_audit", "policy", 3],
    ]);
  });
});

describe("a control's trigger in the site's code", () => {
  it("is a class, an attribute value or an address in a string", () => {
    const code =
      'el.classList.add("cky-banner-element");\nlink.href = "#reopenBanner";\nconst x = "ot-sdk-show-settings-extra";\nb.dataset.cc = "show-preferencesModal";';
    expect(
      controlMentions(code, CONSENT_TOOLS).map(({ tool, matched, offset }) => [
        tool,
        matched,
        code.slice(0, offset).split("\n").length,
      ]),
    ).toEqual([
      ["cookieyes", "cky-banner-element", 1],
      ["pandectes", "#reopenBanner", 2],
      ["vanilla-cookieconsent", "show-preferencesModal", 4],
    ]);
  });
});
