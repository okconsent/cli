# Contributing

Thank you for helping. This repository holds OKConsent's command line
(`packages/cli`) and the schema built into it (`packages/schema`). Changes land in OKConsent's main repository and are
exported here with each release, one commit per release.

## License of contributions

Everything here is under the
[MIT License](https://github.com/okconsent/cli/blob/main/LICENSE). A
contribution you send is licensed under the same MIT License. There is no
contributor license agreement and nothing else to sign.

## Set up

You need [Bun](https://bun.sh), in the version that `packageManager` in
`package.json` names.

```sh
bun install
```

Then `bun run check` runs the lint, the open-source check, the audit, the
typecheck and the tests, and `bun run release:dry-run` builds the package as
npm would get it and publishes nothing.

The tests use a local mock server; they never reach the network.

To build the command line into `dist/main.js`, which runs on Node.js 20 or
later, and run it:

```sh
bun run --cwd packages/cli build
node packages/cli/dist/main.js --help
```

To run it without building: `bun packages/cli/src/main.ts --help`.

## Making a change

- For anything larger than a fix, open an issue first, so we can agree on the
  approach before you write it.
- One change per pull request, with its tests. `bun run check` passes.
- Biome formats and lints (`bun run format` fixes most findings). TypeScript
  runs in strict mode.
- The command line only talks to OKConsent's REST API; it changes none of a
  website's files.
  `bun run check:open-source` checks that the code here imports nothing outside
  its own parts.
- Never put secrets, API keys or personal data in code, tests or fixtures. All
  IDs in the fixtures are made up.
- Do not claim IAB TCF or Google certification anywhere.
- Pull request titles follow
  [Conventional Commits](https://www.conventionalcommits.org/): `type(scope):
  summary`, for example `fix(cli): name the missing domain when init stops`.
  Types: `feat`, `fix`, `docs`, `test`, `refactor`, `perf`, `build`, `chore`.
- Say in the pull request what changes for people who use the command line;
  the maintainer writes the changelog entry.

A maintainer reviews your pull request. An accepted change lands in
OKConsent's main repository with you as its author and is exported here with
the next release; the pull request is then closed with a link to that release.

## Releasing

Versions and changelogs are set in OKConsent's main repository and exported
here with the release. A maintainer publishes each release by hand from the
maintainer's npm account, after `bun run check` and `bun run release:dry-run`
pass in a clone of this repository, with:

```sh
npm publish .release/cli --access public
```

## Security

Report vulnerabilities as
[SECURITY.md](https://github.com/okconsent/cli/blob/main/SECURITY.md) says, not
in public issues.
