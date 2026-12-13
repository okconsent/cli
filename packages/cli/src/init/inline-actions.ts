/**
 * What an edit inside an inline `<script>` or the site's own script file
 * tells the owner or agent to do, from the part `separateToolCode` found.
 * Every text says what to do next.
 */
import { TCF_APIS } from "@okconsent/schema/consent-tools";
import type { ControlLeft } from "./controls";
import type { ManualReason } from "./inline-code";
import type { Lines } from "./source-text";

interface Part {
  /** The other cookie banner's name. */
  name: string;
  matched: string;
  /** `matched` is text of the banner's (a snippet, an address, a package), not a name its code uses. */
  contains: boolean;
  lines: Lines;
  /** `used-elsewhere`: the places (`file:line`) that use `matched`. */
  places?: string[];
  /** The code is the site's own script file, not an inline `<script>`. */
  file?: boolean;
}

/** What the code is in: `inline <script>` or `file`. */
const noun = ({ file }: Part) => (file ? "file" : "inline <script>");

/** Why the lines are the banner's: `it contains "UC_UI."`, `it uses s, which belongs to Cookiebot`. */
const why = ({ name, matched, contains }: Part) =>
  contains
    ? `it contains "${matched}"`
    : `it uses ${matched}, which belongs to ${name}`;

const USE_INSTEAD =
  "okconsent.open() opens the cookie settings, okconsent.has(...) tells whether a service has consent.";

/**
 * A place in the site's other code that uses a name the banner's code
 * declares; `where` is "Line 3" or "The onclick attribute on line 2".
 */
export const usePlaceAction = ({
  name,
  matched,
  where,
  declaredAt,
}: {
  name: string;
  matched: string;
  where: string;
  declaredAt: string;
}) =>
  `${where} uses ${matched}, which ${possessive(name)} code in ${declaredAt} declares. That code goes with ${name}, so remove or replace this use by hand: ${USE_INSTEAD}`;

/** Where a call is: an attribute of the markup (by its name) or a script. */
export interface CallPlace {
  /** "The onclick attribute on line 2", "Line 4". */
  where: string;
  /** The attribute's name; none for a script. */
  attribute?: string;
}

/** What to put instead of a call into the old tool, for a person. */
const instead = ({ attribute }: CallPlace) => {
  const opens =
    attribute === undefined
      ? "where it opens the cookie settings from a link or button, give that element data-okc-open instead"
      : attribute.toLowerCase() === "href"
        ? `for a link that opens the cookie settings, set href="#" and add data-okc-open`
        : "for a link or button that opens the cookie settings, remove the attribute and add data-okc-open";
  return `Replace the call by hand: ${opens}; elsewhere, okconsent.open() opens the cookie settings and okconsent.has(...) tells whether a service has consent.`;
};

/** A call from the site's markup or another inline script into the tool. */
export const callAction = (
  place: CallPlace,
  {
    name,
    matched,
    removed,
  }: {
    name: string;
    matched: string;
    /** Whether this run removes the tool; else the call breaks once it is removed. */
    removed: boolean;
  },
) => {
  const what = place.attribute === undefined ? "code" : "control";
  const called = matched === name ? name : `${matched} of ${name}`;
  return removed
    ? `${place.where} calls ${called}, which this run removes, so this ${what} stops working. ${instead(place)}`
    : `${place.where} calls ${called}, so this ${what} stops working once ${name} is removed. ${instead(place)}`;
};

/**
 * A call into a TCF API (`__cmp`, `__tcfapi`, `__uspapi`) that a tool being
 * removed provides; `name` is that tool, or none when several of them do.
 */
export const tcfCallAction = (
  place: CallPlace,
  { name, matched }: { name?: string; matched: string },
) =>
  `${place.where} calls ${matched}, ${name === undefined ? "the old consent tool's" : possessive(name)} TCF API. OKConsent provides no TCF API, so this call stops working once ${name ?? "the old consent tool"} is removed. ${instead(place)}`;

/** `line 3`, `lines 3–5`. */
export const span = ({ start, end }: Lines) =>
  start === end ? `line ${start}` : `lines ${start}–${end}`;
const Span = (lines: Lines) => {
  const text = span(lines);
  return `${text[0]?.toUpperCase()}${text.slice(1)}`;
};

/** `OneTrust's`, `Usercentrics'`. */
const possessive = (name: string) =>
  name.endsWith("s") ? `${name}'` : `${name}'s`;

/** An automatic cut of the other cookie banner's code. */
export const removeCodeAction = (part: Part) =>
  part.file
    ? `Remove ${possessive(part.name)} code from this file (${span(part.lines)}, ${why(part)}); the rest of the file is the site's own and stays`
    : `Remove ${possessive(part.name)} code from the inline <script> (${span(part.lines)}, ${why(part)}); the rest of the script is the site's own and stays`;

/** An automatic cut of all the code of a script file that is wholly the banner's. */
export const removeFileCodeAction = (part: Part) =>
  `Remove all of ${possessive(part.name)} code from this file (${span(part.lines)}, ${why(part)}); the file stays in place, empty, so whatever loads it keeps working`;

/** An edit left to a person; the script or file stays unchanged. */
export function manualAction(reason: ManualReason, part: Part): string {
  const { name, matched, lines, places = [] } = part;
  const own = possessive(name);
  const one = lines.start === lines.end;
  const verb = (singular: string, plural: string) => (one ? singular : plural);
  const them = verb("it", "them");
  const where = `${Span(lines)} ${verb("holds", "hold")}`;
  const code = noun(part);
  const short = part.file ? "file" : "script";
  switch (reason) {
    case "callback":
      return `${Span(lines)} ${verb("defines", "define")} ${matched}, which ${name} calls; its body is the site's own code, so this ${code} stays unchanged. Move what the site still needs out of ${matched}, then delete ${matched} by hand.`;
    case "mixed":
      return `${where} ${own} code (it contains "${matched}") within the site's own code, so this ${code} stays unchanged. Remove ${own} part by hand and keep the rest.`;
    case "related":
      return `${Span(lines)} ${verb("works", "work")} with ${matched}, as ${own} code in this ${code} does, so the ${short} stays unchanged. If ${verb("this line only serves", "these lines only serve")} ${name}, remove ${them} by hand together with that code.`;
    case "uses-tool":
      return (TCF_APIS as readonly string[]).includes(matched)
        ? `${Span(lines)} ${verb("uses", "use")} ${matched}, the TCF API of ${name}, which this run removes. OKConsent provides no TCF API, so this ${code} stays unchanged. Remove or replace that use by hand: ${USE_INSTEAD}`
        : `${Span(lines)} ${verb("uses", "use")} ${matched === name ? name : `${matched} of ${name}`}, which this run removes, so this ${code} stays unchanged. Remove or replace that use by hand: ${USE_INSTEAD}`;
    case "used-elsewhere":
      return `${Span(lines)} ${verb("declares", "declare")} ${matched}, which other code of the site uses (${places.join(", ")}), so this ${code} stays unchanged. Change those places by hand first, then remove ${own} code here.`;
    case "tool-code":
      return `${Span(lines)} ${verb("is", "are")} ${own} own code (${why(part)}). Remove ${them} by hand when you change the other lines of this ${code} listed here; the ${short} stays unchanged until then.`;
    case "unsafe-cut":
      return `${Span(lines)} ${verb("is", "are")} ${own} own code (${why(part)}), but cutting ${them} out would join the statements around ${them}, so this ${code} stays unchanged. Remove ${them} by hand and end the statement before with a semicolon.`;
    case "unreadable":
      return `This ${code} could not be read safely, so it stays unchanged. ${where} ${own} code (it contains "${matched}"): remove it by hand and keep the site's own code.`;
  }
}

/** A copy of the banner's own file that nothing else of the site refers to. */
export const removeCopyAction = (name: string) =>
  `Delete this copy of ${possessive(name)} own file`;

/** A copy of the banner's own file that other files refer to (`places`, `file:line`). */
export const keptCopyAction = (
  name: string,
  fileName: string,
  places: string[],
) =>
  `This copy of ${possessive(name)} own file stays, because other files of the site refer to ${fileName} (${places.join(", ")}). Remove those references by hand, then delete this file.`;

/** How a control is wired, for a person: `class x`, `data-cc="x"`, `href="x"`, `id x`. */
export const triggerText = (attribute: string, matched: string) => {
  const wired = attribute.replace(/^(?::|v-bind:|\[)/, "").replace(/\]$/, "");
  if (/^class(?:Name)?$/i.test(wired) || wired.startsWith("class:")) {
    return `class ${matched}`;
  }
  if (wired.toLowerCase() === "id") return `id ${matched}`;
  return `${wired}="${matched}"`;
};

/** What a banner's control does, as a sentence's verb phrase. */
const doing = (does: string, name: string) =>
  ({
    opens: `opens ${possessive(name)} cookie settings`,
    accepts: `accepts all cookies in ${name}`,
    rejects: `rejects all cookies in ${name}`,
    saves: `saves the choices made in ${possessive(name)} settings`,
    withdraws: `withdraws consent in ${name}`,
    closes: `closes ${possessive(name)} banner`,
    widget: `shows or hides ${possessive(name)} floating button`,
    policy: `shows ${possessive(name)} cookie policy or declaration`,
    "vendor-list": `shows ${possessive(name)} TCF vendor list`,
    form: `opens ${possessive(name)} request form`,
    embed: `is filled by ${name}`,
    content: `shows content that only ${name} renders`,
  })[does] ?? `works with ${name}`;

/** What to do with a control that no longer works, by what it did. */
const controlAdvice = (does: string, name: string) =>
  ({
    opens:
      "give the element data-okc-open so it opens OKConsent's cookie settings instead.",
    accepts:
      "OKConsent's banner offers accepting and rejecting itself, so remove the control, or give it data-okc-open to open OKConsent's cookie settings.",
    rejects:
      "OKConsent's banner offers accepting and rejecting itself, so remove the control, or give it data-okc-open to open OKConsent's cookie settings.",
    saves:
      "OKConsent's cookie settings save the choices themselves, so remove the control.",
    withdraws:
      "give it data-okc-open: visitors withdraw their consent in OKConsent's cookie settings.",
    closes: "remove the control.",
    widget: "remove the control.",
    policy:
      "remove it and link your cookie disclosure instead (okconsent legal cookie-disclosure).",
    "vendor-list": "remove it: OKConsent provides no TCF vendor list.",
    form: "link your own request form or contact page instead.",
    embed: `remove it: OKConsent's cookie disclosure lists the services (okconsent legal cookie-disclosure).`,
    content: `remove it or put your own content in its place; ${name} no longer renders it.`,
  })[does] ?? "remove or replace it by hand.";

const sentence = (text: string) =>
  `${text[0]?.toUpperCase() ?? ""}${text.slice(1)}`;

/** A control switched to OKConsent's settings (`handler`: the attribute that called the banner). */
export const switchControlAction = ({
  name,
  attribute,
  matched,
  handler,
}: {
  name: string;
  attribute: string;
  matched: string;
  handler?: "onclick" | "href";
}) =>
  handler === "href"
    ? `This link calls ${matched} in its href to open ${possessive(name)} cookie settings. Set href="#" and add data-okc-open, so it opens OKConsent's instead`
    : handler === "onclick"
      ? `This control calls ${matched} in its ${attribute} to open ${possessive(name)} cookie settings. Remove the ${attribute} attribute and add data-okc-open, so it opens OKConsent's instead`
      : `This control opens ${possessive(name)} cookie settings (${triggerText(attribute, matched)}). Add data-okc-open so it opens OKConsent's instead; everything else on it stays`;

/** A control that could be switched, in a page the CLI does not edit (Markdown). */
export const notEditedControlAction = ({
  name,
  attribute,
  matched,
  handler,
}: {
  name: string;
  attribute: string;
  matched: string;
  handler?: "onclick" | "href";
}) =>
  `${
    handler
      ? `This control calls ${matched} in its ${attribute} to open ${possessive(name)} cookie settings`
      : `This control opens ${possessive(name)} cookie settings (${triggerText(attribute, matched)})`
  }. The CLI does not edit Markdown pages, so change it by hand: ${
    handler === "href"
      ? 'set href="#" and give it data-okc-open'
      : handler === "onclick"
        ? `remove the ${attribute} attribute and give it data-okc-open`
        : "give it data-okc-open"
  } so it opens OKConsent's cookie settings instead.`;

/**
 * A Markdown link wired to a banner being removed: by its documented address
 * (`address`), by a documented open call in its `javascript:` address
 * (`open`), or by another call into the banner there (`call`).
 */
export function markdownLinkAction({
  name,
  matched,
  does,
  how,
  leaves,
}: {
  name: string;
  matched: string;
  does: string;
  how: "address" | "open" | "call";
  /** `address`: where the link also goes, when that is another page. */
  leaves?: string;
}): string {
  const lost = `which stops working once ${name} is removed. The CLI does not edit Markdown pages, so change it by hand:`;
  if (how === "address" && leaves !== undefined) {
    return `This Markdown link ${doing(does, name)} (href="${matched}"), which stops working once ${name} is removed, and it also goes to ${leaves}. The CLI does not edit Markdown pages, so change it by hand: ${
      does === "opens"
        ? `keep the link; add a separate <a href="#" data-okc-open>…</a> only if visitors should open OKConsent's cookie settings there.`
        : `keep the link. ${sentence(controlAdvice(does, name))}`
    }`;
  }
  const replace = `replace the link with <a href="#" data-okc-open>…</a>, its text kept, which opens OKConsent's cookie settings.`;
  if (how === "open") {
    return `This Markdown link calls ${matched} to open ${possessive(name)} cookie settings, ${lost} ${replace}`;
  }
  if (how === "call") {
    return `This Markdown link calls ${matched}, ${lost} where the link opens the cookie settings, replace it with <a href="#" data-okc-open>…</a>; otherwise remove the call. okconsent.open() opens the cookie settings and okconsent.has(...) tells whether a service has consent.`;
  }
  return `This Markdown link ${doing(does, name)} (href="${matched}"), ${lost} ${
    does === "opens" ? replace : controlAdvice(does, name)
  }`;
}

/** A control of the banner a person changes, and why (`address`, `element`: what makes a click on it do something else as well). */
export function controlAction({
  name,
  attribute,
  matched,
  does,
  left,
  address,
  element,
  handler,
}: {
  name: string;
  attribute: string;
  matched: string;
  does: string;
  left: ControlLeft;
  address?: string;
  element?: string;
  handler?: true;
}): string {
  const trigger = triggerText(attribute, matched);
  if (does === "embed") {
    return `This placeholder (${trigger}) is filled by ${name}, so it stays empty once ${name} is removed. ${sentence(controlAdvice(does, name))}`;
  }
  const lost = `This control ${doing(does, name)} (${trigger}), which stops working once ${name} is removed`;
  const removeHandler = handler
    ? `remove the ${attribute} attribute, and `
    : "";
  switch (left) {
    case "address": {
      const where = address === undefined ? "there" : `to ${address}`;
      return `${lost}, and its link also goes ${address === undefined ? "to an address a binding sets" : where}. data-okc-open would keep visitors on the page, so change it by hand: ${removeHandler}give it data-okc-open only if it should open OKConsent's cookie settings instead of going ${where}.`;
    }
    case "submit":
      return `${lost}, and a click on it also submits or resets a form, as its type says. data-okc-open would stop that, so change it by hand: ${removeHandler}give it data-okc-open only if it should open OKConsent's cookie settings instead.`;
    case "element":
      return `${lost}. It is a ${element ?? "different"} element, and the CLI switches only links, buttons, spans, images and list items, because data-okc-open stops whatever else a click on the element does. Change it by hand: ${removeHandler}give data-okc-open to the element that should open OKConsent's cookie settings.`;
    case "contains":
      return `${lost}, and it holds a link or form control, whose clicks data-okc-open would stop too. Change it by hand: ${removeHandler}give data-okc-open to the element that should open OKConsent's cookie settings, not to one that holds other links or controls.`;
    case "script":
      return `${lost}, and its link also runs ${address ?? "the site's own code"}. data-okc-open would stop that, so change it by hand: ${removeHandler}give it data-okc-open only if it should open OKConsent's cookie settings instead.`;
    case "inside": {
      const around =
        element === "a"
          ? address === undefined
            ? "a link"
            : `a link to ${address}`
          : element === "button"
            ? "a button that submits a form"
            : `a ${element ?? "form control"} element`;
      return `${lost}, and it sits inside ${around}, whose click data-okc-open would stop too. Change it by hand: ${removeHandler}give data-okc-open to the element that should open OKConsent's cookie settings, not to one inside a link or form control.`;
    }
  }
  const why = {
    action: "",
    dynamic: " A binding or an expression sets it, so change it by hand:",
    templated: " The template builds this tag, so change it by hand:",
    string: " This markup is in a string of code, so change it by hand:",
  }[left];
  const advice = why
    ? ` ${controlAdvice(does, name)}`
    : ` ${sentence(controlAdvice(does, name))}`;
  return `This control ${doing(does, name)} (${trigger}), which stops working once ${name} is removed.${why}${advice}`;
}

/** A banner's WordPress shortcode, which prints as text once its plugin is gone. */
export const shortcodeAction = (
  name: string,
  shortcode: string,
  does: string,
) =>
  `This is ${possessive(name)} shortcode [${shortcode}]; once the plugin is removed, WordPress prints it as plain text. ${
    does === "opens"
      ? `Replace it with <button type="button" data-okc-open>Cookie settings</button>, which opens OKConsent's cookie settings.`
      : sentence(controlAdvice(does, name))
  }`;

/** The site's code that builds a banner's control. */
export const controlMentionAction = (
  name: string,
  matched: string,
  does: string,
) =>
  `This code uses ${matched}, a control of ${possessive(name)} that ${doing(does, name)}; it stops working once ${name} is removed. Change it by hand: ${controlAdvice(does, name)}`;

/** `a`, `a and b`, `a, b, and c`. */
const listed = (items: readonly string[]) =>
  items.length <= 2
    ? items.join(" and ")
    : `${items.slice(0, -1).join(", ")}, and ${items.at(-1)}`;

/** Where OKConsent's markup keeps an element's address, by the element. */
const heldAddress = (element: string) =>
  ({ link: "data-okc-href", source: "data-okc-srcset" })[
    element.toLowerCase()
  ] ?? "data-okc-src";

/**
 * A script or embed another consent tool holds back, and the consent-safe
 * ways: OKConsent's markup by hand, or deleting it; never its type or address
 * back, which would run it before consent. `by`: the tool, when known (its
 * `marks`, the attributes that hold it back, as written); `service`: the
 * service ids, when known; `address`: the attribute that holds the address;
 * `realType`: `data-type` where the tool keeps it, `unknown` where it may
 * have; `entry`: a head entry written as an object (its keys).
 */
export function heldBackAction({
  by,
  element,
  textPlain,
  marks,
  service,
  address,
  realType,
  entry = false,
}: {
  by?: string;
  element: string;
  textPlain: boolean;
  marks?: readonly string[];
  service?: readonly string[];
  address?: string;
  realType?: "data-type" | "unknown";
  entry?: boolean;
}): string {
  const script = element.toLowerCase() === "script";
  const [runs, run] = script ? ["runs", "run"] : ["loads", "load"];
  const name = entry ? (key: string) => `"${key}"` : (key: string) => key;
  const typed = entry ? 'type: "text/plain"' : 'type="text/plain"';
  const into = entry ? "under" : "in";
  const target = heldAddress(element);
  const unknownType = `its real type, if the other tool kept one, ${into} ${name("data-okc-type")}`;
  const steps = [
    ...(script ? [`${textPlain ? "keep" : "set"} ${typed}`] : []),
    service
      ? entry
        ? `add "data-okc-service": "${service.join(" ")}"`
        : `add data-okc-service="${service.join(" ")}"`
      : "add data-okc-service with the id of its service in your OKConsent configuration",
    ...(realType === "data-type"
      ? ["move its real type from data-type to data-okc-type"]
      : []),
    ...(address
      ? [
          `put its address ${into} ${name(target)} instead of ${name(address)}${
            element.toLowerCase() === "source"
              ? " if it is a picture's source (OKConsent's markup holds a source by its srcset only)"
              : ""
          }${realType === "unknown" ? ` and ${unknownType}` : ""}`,
        ]
      : realType === "unknown"
        ? [`put ${unknownType}`]
        : []),
  ];
  // Its own attributes, but the address and the type, which move.
  const own = (marks ?? []).filter(
    (mark) => mark !== address && mark !== "data-type",
  );
  const removal = marks
    ? own.length > 0 && by
      ? [`remove ${possessive(by)} attributes (${own.join(", ")})`]
      : []
    : [`remove the other tool's ${entry ? "keys" : "attributes"}`];
  const held = marks
    ? `${textPlain ? `${typed} with ` : ""}${marks.join(" and ")}`
    : typed;
  const noun = entry ? "entry" : marks ? "element" : element;
  const media =
    element.toLowerCase() === "source"
      ? " OKConsent's markup cannot hold a video's or audio's source: delete such a source, or leave it out of the page."
      : "";
  return `${by ?? "Another consent tool"} holds this ${element} back (${held})${
    by ? `, and once ${by} is removed nothing ever ${runs} it` : ""
  }. Do not give it back its type or address: that would ${run} it before consent. Hold it back with OKConsent's markup by hand instead: ${listed([...steps, ...removal])}.${media} Or delete the ${noun} if the site no longer needs it.`;
}

/** An element the banner's markup holds back (`marks`, its attributes). */
export const markerAction = ({
  name,
  element,
  marks,
  address,
  textPlain,
  realType,
}: {
  name: string;
  element: string;
  marks: readonly string[];
  address?: string;
  textPlain: boolean;
  realType: boolean;
}): string =>
  heldBackAction({
    by: name,
    element,
    textPlain,
    marks,
    ...(address !== undefined ? { address } : {}),
    ...(realType ? { realType: "data-type" as const } : {}),
  });

/** A WordPress plugin folder behind a symbolic link. */
export const linkedPluginAction = (folder: string) =>
  `The plugin folder ${folder} is behind a symbolic link, so the CLI leaves it. Deactivate and delete the plugin where it lives.`;

/** A dependency that code which stays still imports (`places`, `file:line`). */
export const keptDependencyAction = (
  name: string,
  section: string,
  places: string[],
) =>
  `"${name}" stays in ${section}, because code that stays imports it (${places.join(", ")}). Remove those imports by hand, then remove "${name}" from ${section} and update the lockfile`;

/** An element that loads `module`, a module of the site's own named like the banner's file. */
export const moduleLoaderAction = (module: string, name: string) =>
  `This element loads ${module}, a module of the site's own named like ${possessive(name)} file, so it stays. If it loads ${name} itself, remove it by hand.`;

/** A file named like the banner's own file that is a module of the site's own. */
export const ownModuleAction = (name: string) =>
  `This file is named like ${possessive(name)} own file, but it is a module of the site's own (it imports or exports the site's code), so it stays. If it is a copy of ${possessive(name)} file, delete it by hand once nothing imports it.`;

/** A place that refers to a copy of the banner's own file (`copy`, its path). */
export const copyReferenceAction = (
  where: string,
  { name, fileName, copy }: { name: string; fileName: string; copy: string },
) =>
  `${where} refers to ${fileName}, a copy of ${possessive(name)} own file (${copy}). Remove this reference by hand, then delete that file.`;
