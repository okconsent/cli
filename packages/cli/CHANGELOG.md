# @okconsent/cli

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
