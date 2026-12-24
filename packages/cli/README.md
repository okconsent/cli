# @okconsent/cli

The command line of [OKConsent](https://okconsent.com). With it, a developer
or an AI agent sets up a website's consent banner from the terminal: it
creates the site, scans it, publishes the banner's configuration and verifies
the result. It only talks to OKConsent's API and changes none of the
website's code: you or your agent add the script and change the site's tags,
as the [setup guides](https://okconsent.com/docs/) describe.

It needs Node.js 20 or later, and access through `login` or an OKConsent API
key. The package is a single JavaScript file that needs no other packages.

```sh
npx --yes @okconsent/cli --help
```

## Quick start

Run these in the project's root folder. First sign in. `login` prints a link
and a confirmation code: send them to the owner, who allows it in the browser.
Run `login` again to wait for them and collect your own access. It prints the
name of the key, never the key.

```sh
npx --yes @okconsent/cli login
```

A developer can pass an existing key instead, with `login --api-key <key>` or
`OKCONSENT_API_KEY`; no browser sign-in starts then. `login --new` starts a
new sign-in even when a stored key works, for another organization.

Create the site. `init` prints the script tag to add: put it as the first
element of `<head>` on every page, without `async` or `defer`.

```sh
npx --yes @okconsent/cli init --domain example.com
```

Draft the configuration from a scan. Then change the tags of services that
need consent, as the setup guides describe, and publish. `publish` exits with
code 2 and prints a link for the owner.

```sh
npx --yes @okconsent/cli scan --create-draft
npx --yes @okconsent/cli publish
```

Once the owner approved, publish again:

```sh
npx --yes @okconsent/cli publish
```

Put the edited files live, then check the site:

```sh
npx --yes @okconsent/cli verify --url https://example.com/
```

## Commands

| Command | What it does |
|---|---|
| `login` | Signs in through the browser, or stores the API key (`--api-key` or `OKCONSENT_API_KEY`) and its organization in a file |
| `init` | Creates or links the site, writes `.okconsent.json` and prints the line to add as the first element of `<head>` |
| `scan` | Scans the site, names other cookie banners it finds and proposes a configuration; `--create-draft` saves it as the draft when the site has none, and leaves an existing draft unchanged |
| `verify` | Checks a page of the site and fails on a technical problem, such as a tracker that runs before consent |
| `service add --tracker <id>` | Adds a tracker that `verify` found as a service of the site's own, blocked until consent |
| `status` | Shows the site, its published version, open approvals, the latest results and its one status |
| `publish` | Publishes the draft and waits until it is live |
| `api <METHOD> <path>` | Sends one request to OKConsent's API with your access and prints the answer, for anything the other commands do not cover: `api GET /v1/api-key` |
| `legal [type]` | Lists the legal texts, or exports a published one: `legal privacy-policy --lang en --out privacy.md` |

Every command takes `--json` and then prints one JSON object. Exit codes: `0`
success, `1` failure, `2` an owner has to approve or has not yet allowed the
sign-in. Publishing and adding a service need that approval: give the owner
the link the command prints, then run the same command again.

## Links

- [Reference](https://okconsent.com/docs/cli/): commands, flags and JSON output
- [Setup guides](https://okconsent.com/docs/): where the script goes on each platform and how to change the tags of services that need consent
- [Changelog](https://github.com/okconsent/cli/blob/main/packages/cli/CHANGELOG.md)
- [Source code](https://github.com/okconsent/cli)
- Security problems: [report them privately](https://github.com/okconsent/cli/security/advisories/new),
  as [SECURITY.md](https://github.com/okconsent/cli/blob/main/SECURITY.md) says
- License: [MIT](https://github.com/okconsent/cli/blob/main/LICENSE)
