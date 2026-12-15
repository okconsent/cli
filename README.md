# OKConsent CLI

The command line of [OKConsent](https://okconsent.com). With it, a developer
or an AI agent sets up a website's consent banner from the terminal: it
creates the site, scans it, publishes the banner's configuration and verifies
the result. It only talks to OKConsent's API and changes none of the
website's code: you or your agent add the script and change the site's tags,
as the [setup guides](https://okconsent.com/docs/) describe.

```sh
npx --yes @okconsent/cli --help
```

It needs Node.js 20 or later and an OKConsent API key. How to use it:
[okconsent.com/docs/cli](https://okconsent.com/docs/cli/). The whole setup
with an AI agent: [the quickstart](https://okconsent.com/docs/add-cookie-banner-to-website/).

## What is in this repository

| Folder | What it holds |
|---|---|
| [`packages/cli`](https://github.com/okconsent/cli/tree/main/packages/cli) | The command line, published on npm as [`@okconsent/cli`](https://www.npmjs.com/package/@okconsent/cli) |
| [`packages/schema`](https://github.com/okconsent/cli/tree/main/packages/schema) | The schema of a website's consent configuration and the signatures of other consent tools, built into the command line |
| [`scripts`](https://github.com/okconsent/cli/tree/main/scripts) | The release: building, checking and publishing the package |

## Work on it

You need [Bun](https://bun.sh), in the version that `packageManager` in
`package.json` names.

```sh
bun install
```

Then `bun run check` runs the lint, the open-source check, the audit, the
typecheck and the tests, and `bun run release:dry-run` builds the package as
npm would get it and publishes nothing.

How to propose a change is in
[CONTRIBUTING.md](https://github.com/okconsent/cli/blob/main/CONTRIBUTING.md).
Report a security problem as
[SECURITY.md](https://github.com/okconsent/cli/blob/main/SECURITY.md) says,
not in an issue.

## License

[MIT](https://github.com/okconsent/cli/blob/main/LICENSE).
Copyright 2026 Samir Alibabic.
