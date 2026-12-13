# @okconsent/cli

The command line of [OKConsent](https://okconsent.com), for developers and AI
agents: it adds the consent banner to a website's code, scans the site,
publishes the configuration and verifies the result. Open source under the
[MIT license](LICENSE): it only talks to OKConsent's REST API and edits local
files. The documentation is at
[okconsent.com/docs/cli](https://okconsent.com/docs/cli/).

Run it with Node.js 20 or later from the project root; the command is
`okconsent`:

```sh
npx --yes @okconsent/cli --help
```

The package is one bundled file without dependencies (the schema is built in).
Changes are in the [changelog](CHANGELOG.md). To build and run it from this
repository:

```sh
bun run --cwd packages/cli build          # dist/main.js, runs on Node 20+
node packages/cli/dist/main.js --help
bun packages/cli/src/main.ts --help       # without building
```

## Commands

| Command | Does |
|---|---|
| `login` | Stores an API key (`--api-key`, environment or prompt) and the organization the API says it belongs to |
| `init [path]` | Detects the framework, creates or links the site (`--domain`, `--name` or `--site`), inserts the script first in `<head>`, writes the project file, reports existing consent tools (`consentTools`). `--no-install`: only creates or links the site and writes the project file ([below](#init)) |
| `remove-tools [path]` | Removes the consent tools `init` reported, once an owner approved ([below](#existing-consent-tools)) |
| `scan` | Discovery scan: waits, prints findings and the proposal. `--create-draft` creates a draft from the proposal when the site has none; `--no-wait`, `--timeout <s>`, `--url`, `--max-pages` |
| `verify` | Verification scan against `--url` (default `https://<first domain>`); exit 1 if a technical finding is a problem. Also says whether the service found the site's own script there, which verifies the domain (`domainVerification`), and whether scheduled scans run or are paused and why (`scheduledScans`). On a Next.js App Router page the install is judged by what ran before the runtime started, not by the order of the HTML; `report.runtime.executionOrder.engines` lists the engines it was judged in |
| `service add --tracker <id>` | Adds a tracker that `verify` found and no service accounts for as the site's own service that needs consent, blocked until the visitor consents; `--category` overrides the guess. Needs an owner's approval (exit 2) |
| `status` | Site, published version and its bundle, draft, open approvals, latest scan and findings, whether the domain is verified and whether scheduled scans run or are paused and why. A site paused after a downgrade and its live bundle say `paused`, not `live` (`site.paused` in `--json`): its script is no longer served and its code must come out |
| `publish` | Publishes the current draft (`--version <n>` for a specific one) and waits until the bundle is `live`; `failed` exits 1. `--no-wait`, `--timeout <s>` |
| `legal [type]` | Without a type: the legal texts, where each published one is hosted and whether it is online. With `privacy-policy`, `cookie-disclosure` or `impressum`: exports the published text, `--lang de\|en` (required), `--format md\|html\|page` (default `md`), `--out <file>` (default stdout). Only a published version is exported; read-only |

`scan`, `verify` and `status` print the scanner's findings report as stored:
technical findings, then legal assessments (labeled non-binding, with the
requirements they cite), then notes. JSON keeps the report's findings and counts
them apart (`summary.technical`, `summary.legalAssessments`). Where the site has
notes about its services that change how it behaves under consent, they print
the API's `serviceNotesLine` as its own line after the findings and put it in
`--json` as `serviceNotesLine` (absent when there is none): one line in the
owner's language that points to the notes on the site's overview in the
dashboard. Pass it on to the owner word for word.

Every command takes `--json` (one JSON object on stdout, `ok` and `command`
first), `--site <id>`, `--organization <id>` and `--api-url`, `--cdn-url`,
`--dashboard-url`. Exit codes: `0` success, `1` failure, `2` approval required.

A limit that clears with time (`rate_limited`: scans, publications or requests
per minute) exits 1 with the API's error and, in text, "Try again in …"; with
`--json`, `error.details.retryAfterSeconds` holds the seconds.

Not there yet: browser sign-in (the API has no flow for it).

## Credentials and addresses

Resolution order: command line, environment, user config file, defaults. The
API key is the exception: the environment variable overrides the stored key.

| Setting | Flag | Environment variable |
|---|---|---|
| API key | `login --api-key` | `OKCONSENT_API_KEY` |
| Organization ID | `--organization` | `OKCONSENT_ORGANIZATION` |
| API address | `--api-url` | `OKCONSENT_API_URL` |
| CDN address (script URL) | `--cdn-url` | `OKCONSENT_CDN_URL` |
| Dashboard address (approval links) | `--dashboard-url` | `OKCONSENT_DASHBOARD_URL` |
| Config directory | | `OKCONSENT_CONFIG_DIR` |

`login` writes `config.json` to `$XDG_CONFIG_HOME/okconsent` (default
`~/.config/okconsent`; `%APPDATA%` on Windows) with mode `0600` in a
`0700` directory. The API tells a key which organization it acts for
(`GET /v1/api-key`), so `--organization` is optional: when given, it must agree
with the key.

Defaults and the product name live in [`src/defaults.ts`](src/defaults.ts).

## `init`

1. Detects the project (below) and works out the edits; nothing is written yet.
2. Resolves the site: `--site`, else the project file, else the existing site
   with `--domain`, else a new site (named by `--name`, `package.json` or the
   directory).
3. Writes the project file and inserts
   `<script src="<cdn>/s/<site-id>.js"></script>` (synchronous, no `async` or
   `defer`) as the first element of `<head>`.
4. Converts the tags of services that need consent to the runtime's explicit
   markup ([below](#tags-of-services-that-need-consent)).

`init --no-install` does steps 2 and the project file of 3 only: no page is
read or edited (`package.json` is read for the default site name), so it works
in any directory (hosted platforms, before the placement is chosen) and needs no
supported framework. The directory has to exist (`path_not_found`, before
anything is created). `--json` has `framework: null`, `files: []` and
`consentTools: []`; the text prints the snippet. A plain `init` later links the
same site and inserts the script.

A new site is created with the install source `cli`, and the inserted
script's address carries it (`?src=cli`). `--source <id>` names another
source of [the list](https://github.com/okconsent/cli/blob/main/packages/schema/src/install-source.ts) for
both (the skill for agents passes `skill`); one off the list is a `usage_error`
before anything is created.

With `--domain`, a site chosen by `--site` or by the project file must serve
that domain; otherwise `init` exits 1 with `domain_mismatch` (it names the
project file or `--site`, the site and its domains) and changes nothing.

Running it again changes nothing: a file that already contains
`/s/<site-id>.js` is left alone. A page added later gets the script on the next
run. The script is served only after the first publish, which needs an owner's
approval.

**Project file** `.okconsent.json` in the project root, committed with
the project; no secrets:

```json
{ "organizationId": "…", "siteId": "…" }
```

The other commands find it in the current directory or a parent.

| Detected by | Edited |
|---|---|
| `next`, with `app/layout.*` or `src/app/layout.*` | the root layout (`<head>` or a new one after `<html>`) |
| `next`, pages router | `pages/_document.*` (or `src/pages`), created if missing |
| `next`, app router and real routes under `pages/` (API routes and `_app` do not count) | both: the root layout and `pages/_document.*`, so every page carries the script |
| `nuxt` | `nuxt.config.*`: `app.head.script` with `tagPriority: "critical"`; a config that already has an `app` key needs a manual edit |
| `@sveltejs/kit` | `src/app.html` |
| `astro` | every `.astro` file under `src` with a `<head>` (as `is:inline`) |
| `@remix-run/*` or `@react-router/dev` | `app/root.*` |
| `vite` and a root `index.html` | `index.html` |
| otherwise | every `.html`, `.erb`, `.php` (Blade), `.twig`, `.jinja`, `.njk`, `.hbs`, `.ejs`, `.liquid`, `.cshtml` file with a `<head>`, outside `node_modules`, `vendor`, build output and dot directories |

Where the script cannot be placed, `init` exits 1 with the snippet to add.
Nothing is half-edited: all edits of the script are worked out before the first
write.

## Tags of services that need consent

The browser requests a `<script src>`, `<iframe>`, `<img>` or
`<link rel="stylesheet">` that the HTML carries while it parses the page, before
any script can stop it, and the request sends the visitor's IP address to the
third party. `init` converts these tags to the runtime's explicit markup, so
that nothing is requested before consent:

| Element | Becomes |
|---|---|
| `<script src="…">` | `type="text/plain"`, `data-okc-service="<ids>"`, `data-okc-src="…"` (an original `type` moves to `data-okc-type`) |
| `<iframe src="…">`, `<img src="…">` | `data-okc-service="<ids>"`, `data-okc-src="…"` |
| `<link rel="stylesheet" href="…">` | `data-okc-service="<ids>"`, `data-okc-href="…"` |

Which tags: those whose address the configuration of the site (the draft, else
the published version, so run `scan --create-draft` first) assigns to services
that need consent, matched as the runtime matches them. It reads every page,
template and component of the project, not only the files that get the script,
and head entries written as objects (`script: [{ src }]` in Nuxt and `useHead`,
`{ rel: "stylesheet", href }` from Remix's `links()`). Inline scripts are left as
they are: a loader that creates the element by code makes no request before the
runtime sees it. Running it again changes nothing.

Attributes are added in the quote the address is written with, so a tag inside
a string of code stays valid. Commented-out tags are neither converted nor
counted (a `//` in an attribute, page text, a string or CSS is not a comment).
Third-party code (`wp-content/plugins`), minified bundles, test files
(`*.test.*`, `*.spec.*`, `*.stories.*`, `*.cy.*`, `__tests__`, `__mocks__`) and
the `test`, `tests`, `e2e` and `cypress` directories at the root of a project with a
`package.json` are not read; a route named `fixtures` or `spec` is.

`init` converts a tag once and leaves one that has `data-okc-service`. Run it
again after adding services. A service renamed or removed in the configuration
leaves converted markup with the old id, which never loads: change the id by
hand.

`--json` has `tags`: `configuration` (`draft`, `published`, `none`), `converted`
(`line` is the line in the file as written), `notConverted`,
`deployAfterPublish` and `skipped` (files not read, by `third-party`,
`minified`, `test`). `notConverted` lists what `init` is unsure about and did
not change, each with a `reason` (`noscript`, `hint`, `component`,
`dynamic-url`, `ambiguous`, `dropped`, `srcset`, `picture`, `script-type`,
`dependent-inline`, `unquoted-url`, `typed-source`) and what to do. `verify`
fails a request of such a service to a third-party host before consent or after
Reject. Tags `init` cannot reach are converted by hand (the skill has the
step).

Converted tags load only once a published runtime knows their service. When
the services come from the draft, `deployAfterPublish` is `true` and the text
output says so: deploy the converted pages only once the publish is live.

### Next.js App Router: the consent gate

`next/script` with a `src` and the components of `@next/third-parties` cannot
become markup: React writes a `<link rel="preload" as="script">` for their file
into `<head>`, ahead of the runtime, and the browser fetches it before consent.
`init` renders them through a `ConsentGate` instead, a client component that
renders its children only once the visitor allowed the service, so nothing is
rendered and nothing preloaded before consent. For an app router project it
writes `consent-gate` and `use-consent` next to the root layout (`app/` or
`src/app/`, JavaScript or TypeScript like the layout), and wraps, with the
import, `<Script src="https://…">` with a literal address and no `strategy`,
`afterInteractive` or `lazyOnload`, `<GoogleTagManager>` and `<GoogleAnalytics>`
that belong to services needing consent. They are in `tags.converted` with
`element` `Script`, `GoogleTagManager` or `GoogleAnalytics`, the generated files
are `created` in `files`, and a second run changes nothing.

It never overwrites a file of the project: a `useConsent` that does not read
`window.okconsent`, or a `ConsentGate` without a `service` prop (or with a
default export), is the project's own, and `init` writes `okconsent-gate` and
`use-okconsent` instead (numbered when taken). A `useConsent` for the runtime and
a `ConsentGate` with `service` are used as they are; mocks, stories and tests are
not looked at, and a directory module (`app/consent-gate/index.*`) occupies the
name too. The generated gate adds the ID it waits for to
`window.__okconsentAwaited`, which `verify` reads: a gated service that stays
silent after Accept fails `accepted-services-work`, and an ID that is neither a
service nor a category (a typo) is named with the nearest service ID.

`strategy="beforeInteractive"` and `"worker"` cannot be gated (Next puts them
into the HTML the server sends, so a gate would never run them) and are listed in
`tags.notConverted` with the advice, as are an address built at render time, a
`key` prop, an unknown or expression `strategy`, a `gtmScriptUrl` expression and
shared addresses. The Pages Router writes no preload and is left alone; iframes
and embeds are converted to markup, not gated.

## Existing consent tools

Two banners must never show, so the old tool goes when ours goes live. The
tools are recognised by the same public signatures the scanner uses
(`@okconsent/schema/consent-tools`); the steps per tool, WordPress and
Google Tag Manager are in
[Removing another cookie banner](https://okconsent.com/docs/remove-existing-consent-tool/).

- `init` **proposes**, for free: `consentTools` in `--json` (always present),
  and in text each tool with its edits. Nothing is removed.
- `remove-tools [path]` **removes**, after an owner approved: it requests a
  `remove-tool` approval for exactly these tools and files and exits **2** with
  the `approvalUrl` until the owner decided; run it again after that. Only the
  automatic edits are applied (script and link elements, the tool's own code in
  inline scripts of page files and in the site's plain JavaScript files,
  copies of the tool's own files the site hosts, dependencies in
  `package.json` and `composer.json` that nothing which stays uses,
  WordPress plugin folders); imports and set-up code in TypeScript files and
  components, a dependency that an import, a stylesheet (`@import url()`,
  Sass `@use`) or a build configuration (`node_modules/pkg/…`) still uses,
  and a plugin folder behind a symbolic link are listed for a human. It asks
  for nothing when there is nothing automatic to do. It writes and deletes
  nothing outside the project or behind a symbolic link (`unsafe_path`).
- **The site's JavaScript files.** A `.js`, `.mjs` or `.cjs` file that holds a
  tool's snippet is read whole as an inline script is: the tool's own
  statements go (`remove-code`), a file that is wholly the tool's is emptied
  and stays in place, so whatever loads it keeps working, and anything else
  stays unchanged with the lines named. Edits in a file have `lines` and no
  `script`.
- **Self-hosted copies.** A copy of a tool's own file (`klaro.min.js`,
  `cookieconsent.umd.js`) is found by its path and as the local file of a
  removed `<script src>` or `<link href>` (root, `public/`, `static/`, next to
  the page; `vendor/` included, never `node_modules`, `dist` or `build`, never
  behind a symbolic link). It is deleted (`remove-file`) only when no other
  file of the project names it, by its file name or without the extension as
  a module specifier does (`import "./lib/klaro.min"`); otherwise a `manual`
  edit lists the places and each place gets one. A file that exports,
  imports or requires the site's code (`export`, `import … from "./…"`,
  `require("./…")`, `module.exports`) is the site's own module: never deleted
  or cut, and the element that loads it stays. Limit: any other file whose path matches the
  tool's file pattern (the site's own `js/klaro.js`) is deleted after the
  approval when nothing names it, whatever it holds. `src/init/own-files.ts`
  finds them.
- **What is not searched.** The folders the scan skips (`node_modules`,
  `vendor`, `dist`, `build`, `out`, `coverage`, `tmp`, `log`, `logs`,
  `storage`, `cache`, `target`, `venv`, `__pycache__`, `wp-admin`,
  `wp-includes` and every folder whose name starts with a dot, such as
  `.vitepress`), files over 512 KB, and, in markup and
  attributes (searched by whole names followed by `.`, `?.`, `(` or `[`), a
  global passed without one of these after it (`open(Cookiebot)`).
- **Keep the approved run's result.** Once a tool is removed, a later `init`
  or `remove-tools` no longer finds it, so it no longer lists the calls into
  it from the site's scripts: the approved run's result is the only list of
  the calls left to change.
- **The site's own code stays.** In an inline script, only what is wholly the
  tool's goes: the whole `<script>` when nothing else is in it, otherwise just
  the tool's own statements (`remove-code`), such as `CookieConsent.run({...})`,
  `var klaroConfig = {...}`, an empty `function OptanonWrapper() {}`, a
  `<script>` element built with `document.createElement` whose `src` is the
  tool's address as a plain string and whose other statements only set
  literal attributes and append it to the head or body, or code that uses
  only the tool's and the browser's names (a function run at once that loads
  it, consentmanager's stub code). So the
  snippet each vendor documents still goes automatically
  (`fixtures/consent-tools/documented/`). `src/init/inline-code.ts` decides
  this. Where the tool's code is mixed with the site's (a callback that runs
  the site's code, a call inside the site's function, the tool's address in
  the site's own call), where the site's code uses what would go (in the same
  script, or in another inline script, event-handler attribute, script file or
  component of the site), or where the script cannot be read safely, the
  script stays unchanged and `manual` edits name the lines (`lines`) and the
  `<script>` (`script`) to change by hand.
- **Owner code in the tool's callbacks stays.** The browser counts as the
  tool's only to log, to register a listener, to build its loader, to check
  `document.body` or `document.currentScript`, and to call Osano's
  `this.hasConsented()` or `this.hasAnswered()`
  (the bodies of consentmanager's documented `cmp_*` stub functions are not
  checked); a listener that changes the page, loads another address, calls
  `gtag`, reaches the global object by a computed name or another name
  (`window[key]`, `var w = window`) or uses `this` otherwise is the site's.
  What a call into the tool is given (`CookieConsent.run({…})`) may only
  read, and the rest of that statement is checked. A template's output tag where no value can stand
  (`{{ tag }}` as a statement of its own) keeps its statement with the site.
- **Calls into a tool are reported.** An attribute that calls a tool
  (`onclick="UC_UI.showSecondLayer()"`, `href="javascript:Cookiebot.renew()"`),
  every line of another inline script, a script file, a TypeScript file, a
  component's `<script>` or a Vue, Svelte or Astro component's markup, and
  every other attribute of a page that holds no address (Alpine's `@click`,
  `x-init`, htmx's `hx-on:click`; markup and these attributes are searched by
  whole names: `@click="Cookiebot.renew()"`) that calls a tool being removed,
  and a call into a TCF API that a tool being removed provides
  (`__cmp('showScreen')`, by the `tcf` of its signature) are `manual` edits
  with what to put instead; nothing of these is edited, except a handler that
  holds exactly one documented open call (below). A TypeScript `declare` does
  not hide a call, nor does a cast (`(window as any).Cookiebot`) or, in
  TypeScript, JSX and components, an alias (`w.Cookiebot`); TCF calls into a
  tool without `tcf` are not reported.
- **Controls wired to the tool open OKConsent's settings.** From the vendors'
  documentation (`controls`, `openCalls` in the signatures): a start tag with
  a static trigger that opens the tool's settings (`class="cky-banner-element"`,
  `data-cc="show-preferencesModal"`, `href="#reopenBanner"`, `?cmpscreen`)
  gets `data-okc-open` (`switch-control`, automatic; the rest of the tag
  stays), and in a page a handler whose whole code is one documented open call
  (`onclick="return klaro.show();"`) is dropped, a `javascript:` address set to
  `#`. A switched control opens OKConsent's settings instead of navigating, so
  only one a click on which does nothing else is switched (an `a`, `button`,
  `span`, `img` or `li`, lowercase in JSX and components' markup; no submit
  button; no other address than a fragment, `javascript:void(0)` and the like,
  the documented open call or the bare `?cmpscreen`; no link or form control
  inside; no link to another page or submit button around it); the others
  are `manual` with the reason. Other actions, placeholders,
  dynamic bindings, tags the template builds, markup in strings, triggers in
  code and WordPress shortcodes are `manual`. A handler a control's edit takes
  over is not reported again as a call; the other handlers on its line are.
  `src/init/controls.ts` decides, `src/init/control-edits.ts` makes the edits.
- **Markdown pages are read, not edited.** In `.md`, `.mdx` and `.markdown`
  files, outside fenced and indented code blocks and code spans, controls,
  held-back elements, handler calls, Markdown links to a tool's documented
  address or with a `javascript:` call into it, and in MDX the calls in `{…}`
  expressions and `import`/`export` blocks are all `manual`
  (`src/init/markdown.ts` reads the page).
- **Scripts and embeds the tool held back are named.** An element held back
  by a removed tool's markup (`markers` in the signatures: `type="text/plain"
  data-cookieconsent`, `uc-src`, `data-category`, `optanon-category-…`, Klaro's
  `data-name` with `data-src`, …) is a `manual` edit whose text points to
  OKConsent's markup, naming the attribute that holds the address, or deleting
  the element, never back to its original type or address. `init` does not
  convert such tags; its advice for them comes from the same text
  (`heldBackAction` in `src/init/inline-actions.ts`).

```json
{ "id": "cookiebot", "name": "Cookiebot", "files": ["index.html"],
  "guide": "https://okconsent.com/docs/remove-existing-consent-tool/#cookiebot",
  "removal": "1 edit …",
  "edits": [{ "kind": "remove-element", "file": "index.html", "line": 6,
    "automatic": true, "action": "Remove the <script> element that loads …",
    "matched": "https://consent.cookiebot.com/uc.js", "excerpt": "<script …" }] }
```

Fixtures for the tests are in `fixtures/consent-tools/` (vanilla-cookieconsent,
Cookiebot, Complianz, `owner-code`: OneTrust and Usercentrics next to the
site's own code, `own-files`: a self-hosted vanilla-cookieconsent set up in the
site's own script files, and `documented`: the snippet each vendor's
documentation shows); nothing in them loads from the network.

## Approvals

A gated request (`publish`; adding uncertain services) is answered with
`409 approval_required`, and `remove-tools` asks for its approval explicitly
(`POST …/approvals`, kind `remove-tool`). The CLI exits **2** and prints the approval link:
`details.approvalUrl` from the API, or, if it is ever absent,
`<dashboard>/organizations/<organizationId>/approvals/<approvalId>` appended to
the configured dashboard address (a path in it is kept). When the owner has decided, run the same
command again.

```json
{
  "ok": false,
  "command": "publish",
  "error": {
    "code": "approval_required",
    "message": "An owner has to approve this first (publish-live): https://…",
    "details": { "approvalId": "…", "kind": "publish-live", "approvalUrl": "https://…" }
  }
}
```

## Tests

`bun run test` from the repository root. They use a local mock HTTP server
(`src/testing/`), never the network. `init` is tested on temporary copies of the
code-based test sites (`static`, `clean`, `spa`, `next`, `sveltekit`, `astro`)
for the exact edit and for idempotency; JSON output is covered by snapshots.
