# @okconsent/cli

## 0.4.1

- `status` and `verify` now carry the API's one site status as `status` in
  their JSON (state, actor, open points and counts, and the newest finished
  check's outcome) and print its state and counts as lines; `summary` and
  `passed` stay. `verify` still fails on a technical problem in its own run's
  findings.
- `scan --create-draft` now prints "Created draft N." instead of
  "Created draft N from the proposal."

## 0.4.0

- `login` now signs an AI agent in through the browser. Without `--api-key`
  or `OKCONSENT_API_KEY`, it checks the stored key first: a working key says
  so and stops unless `--new` asks for a new sign-in for another organization.
  Otherwise `login` starts a sign-in with a link and a confirmation code for
  the owner; with `--json` or without a terminal it returns at once with exit
  `2`, `error.code` `sign_in_pending` and `details.url`, `details.code`,
  `details.expiresAt` and `details.next`. In a terminal it prints the link and
  code and waits. A later run resumes the stored request and waits up to 90 s
  per run, honouring the API's interval and `slow_down`. It resumes only for
  the organization and at the API address the API stored when the sign-in
  started; when `--organization` or `OKCONSENT_ORGANIZATION` now names another
  one, `login` exits `1` with `sign_in_mismatch` and changes nothing, and
  `login --new` starts a new sign-in instead. An organization asked for with
  `--organization` or `OKCONSENT_ORGANIZATION` is sent with the start, so only
  its owners can allow the sign-in; `details.next` is always `okconsent login`.
  When the owner allows
  it, `login` stores the key and its organization in the user-only config file
  and prints the key's name, never the key. A refusal exits `1` with
  `sign_in_refused`; an expired or already used request with `sign_in_expired`;
  both say to run `login` again. `--api-key` and `OKCONSENT_API_KEY` work as
  before and never start a browser sign-in; the hidden `API key:` prompt is
  gone. `not_logged_in` and `unauthenticated` now say to run `okconsent login`
  and send the owner the link, and `unauthenticated` names where the refused
  key came from.
- New `api` command: `okconsent api <METHOD> <path> [--data <json>]` sends one
  request to the API with the key the other commands use and prints the
  answer as it came, for anything the other commands do not cover, such as
  writing the owner's answers into the draft. It never shows the key and sends
  it only to the API's own paths under `/v1/`; the API decides what goes
  through, exactly as for any other client.
- `--api-url`, `--cdn-url` and `--dashboard-url` are gone: by default the
  command line talks to OKConsent's API and prints OKConsent's script and
  dashboard addresses (addresses an earlier `login` stored stay in use), and a
  command given one of them exits `1` with `usage_error`. `publish` no longer
  puts them into `details.next`.

## 0.3.1

- In a setup an AI agent runs, `publish` no longer tells the owner that saving
  the banner's missing details completes their part when an earlier decision
  of theirs still awaits publication: it sends the details link with the line
  to choose „Banner bereitstellen“ on the overview after saving the details,
  and waits for their publication instead of publishing again. `GET .../waiting`
  and `error.details` now carry `publishAfterDetails`, whether the owner also
  makes the banner available after saving the details; the other cases are
  unchanged.
- `verify --json` passes the verification report through with the check's
  state fields: `stillHeld` (distinct groups of service ids our script still
  holds after a choice, confirmed holds only), `queued` (scripts still waiting
  in the runtime's release queue, distinct groups of service ids), `unsettled`
  (the wait after the choice reached its 15 s cap), `fresh` on cookies and
  storage keys (newly seen after the action; `false` when already there),
  `consent.has` (the services `window.okconsent.has(id)` reports as allowed),
  and `shopifyConsent` in `accept` too. The optional `jimdoLogging` and
  `jimdoScript` fields are no longer emitted; reports stored with them still
  parse.

## 0.3.0

- In a setup an AI agent runs, `publish` now waits for the owner. Where only
  the banner's missing details wait, it publishes by itself once the owner has
  saved them; where decisions wait, the owner publishes once and `publish`
  waits for that publication. Each run waits at most 90 seconds for the owner;
  `--timeout` sets this and the wait for the bundle, which stays 300 seconds by
  default. When the owner wait ends first, `publish` exits with code 1 and
  `owner_decisions_pending`, and `error.details.next` is the command to run
  again: it names the site and the version, and only the first run asks you to
  send the owner the links. `--no-wait` still answers at once.
- `init` no longer names the site: a new site is named by its address, its
  first domain. `--name` is still accepted and ignored.

## 0.2.0

- The command line no longer changes a website's files; it only talks to
  OKConsent's API. `init` creates or links the site and prints the line to add
  as the first element of `<head>`, with a link to the setup guides.
  `remove-tools` is removed. `init` no longer lists other cookie banners: the
  scan reports them.
- `legal` passes on the service's note about the legal texts as it is: they
  are built from OKConsent's own text blocks, have not been reviewed by a
  lawyer and are no substitute for legal advice. The list prints that note
  once, and an export such as `legal privacy-policy --lang en --out privacy.md`
  prints it after writing the file, instead of a fixed line that called the
  text blocks drafts. The JSON output is unchanged.
- The README is short: what the command line does, a quick start, one line per
  command and links to the reference, this changelog and the license.

## 0.1.0

First release. The commands `login`, `init`, `remove-tools`, `scan`, `verify`,
`service add`, `status`, `publish` and `legal`, each with `--json` output and
the exit codes `0` (success), `1` (failure) and `2` (an owner has to approve).
Runs on Node.js 20 or later: `npx --yes @okconsent/cli --help`.
