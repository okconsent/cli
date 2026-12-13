# Test sites

Small websites that the command line's tests copy into a temporary folder and
edit: `init` adds OKConsent's script to each one, and a second run must change
nothing.

| Site | Built with |
|---|---|
| `static` | Plain HTML |
| `clean` | Plain HTML, with nothing that needs consent |
| `spa` | Vite and React |
| `next` | Next.js App Router |
| `sveltekit` | SvelteKit |
| `astro` | Astro |

All IDs in them are made up (for example `G-TEST000000`), and each
`consent.config.json` is an example configuration. The sites are fixtures that
only the tests read, and never published as packages.

Open source under the
[MIT license](https://github.com/okconsent/cli/blob/main/test-sites/LICENSE).
