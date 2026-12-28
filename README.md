# sarde-benchmark

A site of real documentation for trying and testing the search of [Sarde](https://github.com/getsarde/sarde): how good the results are, how big the index gets, and how fast it loads. The search library is [Lantern](https://github.com/frostybee/lantern).

The published site is at https://getsarde.github.io/sarde-benchmark/. It has the JavaScript and HTTP sections of MDN, about 1,730 pages, and a page that runs one search in [Lantern and in Pagefind](https://getsarde.github.io/sarde-benchmark/compare/), side by side.

The pages are converted from [MDN Web Docs](https://developer.mozilla.org/). They are not stored here. The workflow downloads MDN's source at a fixed commit, converts it, builds the site and publishes it to GitHub Pages.

## Run it on GitHub

Start the **Build and deploy** workflow from the **Actions** tab. The search score is in the summary of the run. The workflow takes three inputs:

| Input | Default | Description |
|-------|---------|-------------|
| `sarde_ref` | `v1.12.0` | Branch, tag or commit of Sarde to build the site with. |
| `sections` | `javascript,http` | Sections of MDN to convert. Leave empty for all eight. |
| `max_pages` | `0` | Maximum number of pages. `0` means no maximum. |

To publish the large site of 10,000 pages, clear `sections` and set `max_pages` to `10000`. It replaces the published site.

## Run it locally

You need Go, Node.js, Git and a `sarde` binary. Fetch the MDN source once:

```sh
git init mdn && cd mdn
git config core.longpaths true
git remote add origin https://github.com/mdn/content.git
git sparse-checkout set --no-cone '/files/en-us/**/*.md'
git fetch --depth 1 --filter=blob:none origin bf3ae29c839071db41d54ba917e01b5571a809fc
git checkout FETCH_HEAD
cd ..
```

Then convert, build and score:

```sh
go run ./convert -mdn mdn -sections javascript,http
sarde build site
node score/score.mjs site/dist
```

Leave out `-sections` to convert every section, and use `-max 10000` to limit the number of pages.

## The comparison with Pagefind

The page at `/compare/` searches with Lantern and with [Pagefind](https://pagefind.app/) on the same pages. Sarde builds the page (`site/content/compare.md`, `site/directives/compare.*` and `site/public/js/compare.js`), and a script adds Pagefind's index to the built site.

Build the index and check the page in a browser after `sarde build site`:

```sh
npm ci
npx playwright install chromium
node compare/build-pagefind.mjs site/dist
node compare/check.mjs site/dist
```

`compare/build-pagefind.mjs` gives Pagefind the main content of the pages that are in the site's search index, and no other page, so both libraries search the same pages. `compare/check.mjs` exits with code 1 when the page does not find results in both.

## How the score works

`score/queries.json` lists queries and the page, or pages, that answer each one. `score/score.mjs` runs them through the search code of the built site and reports how often an expected page comes first or in the top five. Queries whose page is not on the site are skipped, so compare scores only between runs with the same pages.

## Licenses

The code in this repository is under the [MIT License](LICENSE). The published site has other terms:

- **Text:** by Mozilla Contributors, licensed under [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/) or later. The published pages and their search index are under the same license. Each page links to its original and says what was changed.
- **Code samples added to MDN on or after August 20, 2010:** public domain ([CC0](https://creativecommons.org/publicdomain/zero/1.0/)).
- **Code samples added before that date:** MIT License, copyright their authors on MDN. See [MDN's license file](https://github.com/mdn/content/blob/main/LICENSE.md).

The published site also has the files of Pagefind, which is under the [MIT License](https://github.com/pagefind/pagefind/blob/main/LICENSE).

This project is not affiliated with or endorsed by Mozilla or MDN.
