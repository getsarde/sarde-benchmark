// Adds Pagefind's index to a built site, for the comparison page.
//
//   node compare/build-pagefind.mjs [dist folder]
//
// Pagefind indexes the <main> element of the pages that are in the site's own
// search index, and no other page, so the two libraries search the same pages
// and nearly the same text. The labels and buttons that Sarde adds to headings
// and code blocks are left out. Pagefind runs with its defaults. This is how
// bench/compare-pagefind.mjs of lantern-search indexes, which measured the
// numbers the page quotes.
//
// It writes pagefind/ and compare.json, which has the versions of the two
// libraries and the number of pages.
import { existsSync, readFileSync, writeFileSync } from "node:fs";
import { join, resolve } from "node:path";
import * as pagefind from "pagefind";

const dist = resolve(process.argv[2] || "site/dist");
const documents = JSON.parse(readFileSync(join(dist, "search-index.en.json"), "utf8"));
const urls = documents.filter((d) => d.kind !== "heading").map((d) => d.url);
// Page URLs carry the site's base path, and the files do not.
const base = urls.reduce((a, b) => (a.length <= b.length ? a : b)).replace(/\/$/, "");

const start = performance.now();
const { index } = await pagefind.createIndex({ excludeSelectors: [".kz-toolbar", ".sarde-heading-anchor"] });
let pages = 0;
for (const url of urls) {
  const path = join(dist, url.slice(base.length), "index.html");
  if (!existsSync(path)) throw new Error(`${url} is in the search index and has no page at ${path}`);
  const html = readFileSync(path, "utf8");
  const content = html.replace('<main id="main-content"', "$& data-pagefind-body");
  if (content === html) throw new Error(`${url} has no <main id="main-content">`);
  const { errors } = await index.addHTMLFile({ url, content });
  if (errors.length) throw new Error(errors.join("\n"));
  pages++;
}
const { errors } = await index.writeFiles({ outputPath: join(dist, "pagefind") });
if (errors.length) throw new Error(errors.join("\n"));
await pagefind.close();
if (pages !== urls.length) throw new Error(`Pagefind has ${pages} pages and the search index ${urls.length}`);

const library = readFileSync(join(dist, "assets/vendor/lantern/lantern-search.js"), "utf8");
const banner = /lantern-search (\S+), built from commit ([\w-]+)/.exec(library);
if (!banner) throw new Error("assets/vendor/lantern/lantern-search.js does not name its version");
const versions = {
  pages,
  lantern: banner[1],
  lanternCommit: banner[2],
  pagefind: JSON.parse(readFileSync(new URL("../node_modules/pagefind/package.json", import.meta.url), "utf8")).version,
};
writeFileSync(join(dist, "compare.json"), JSON.stringify(versions));
console.log(`Pagefind ${versions.pagefind}: ${pages} pages indexed in ${((performance.now() - start) / 1000).toFixed(1)} s, beside lantern-search ${versions.lantern}`);
