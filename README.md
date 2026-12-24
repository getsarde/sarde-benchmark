# sarde-benchmark

A large site of real documentation for testing the search of [Sarde](https://github.com/getsarde/sarde): how good the results are, how big the index gets, and how fast it loads.

The pages are converted from [MDN Web Docs](https://developer.mozilla.org/). They are not stored here. The workflow downloads MDN's source at a fixed commit, converts it, builds the site and publishes it to GitHub Pages.

## Run it on GitHub

Start the **Build and deploy** workflow from the **Actions** tab. It takes the Sarde branch, tag or commit to test and the maximum number of pages. The search score is in the summary of the run.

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

## How the score works

`score/queries.json` lists queries and the page, or pages, that answer each one. `score/score.mjs` runs them through the search code of the built site and reports how often an expected page comes first or in the top five. Queries whose page is not on the site are skipped, so compare scores only between runs with the same pages.

## Licenses

The code in this repository is under the [MIT License](LICENSE). The published site has other terms:

- **Text:** by Mozilla Contributors, licensed under [CC BY-SA 2.5](https://creativecommons.org/licenses/by-sa/2.5/) or later. The published pages and their search index are under the same license. Each page links to its original and says what was changed.
- **Code samples added to MDN on or after August 20, 2010:** public domain ([CC0](https://creativecommons.org/publicdomain/zero/1.0/)).
- **Code samples added before that date:** MIT License, copyright their authors on MDN. See [MDN's license file](https://github.com/mdn/content/blob/main/LICENSE.md).

This project is not affiliated with or endorsed by Mozilla or MDN.
