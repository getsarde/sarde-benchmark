// Scores the search of a built site against queries.json.
//
//   node score/score.mjs [dist folder] [--verbose]
//
// It runs the search code the site ships. A site built by a current Sarde has
// the Lantern search library (assets/vendor/lantern/lantern-search.js), and
// the script calls it as the site's search modal does. A site built by an
// older Sarde has the Orama bundle and the ranking block of static-search.js
// (queries, page grouping and scoring), which the script runs instead.
//
// Queries marked "tuned" were used to choose the ranking's constants. Those
// marked "holdout" were written afterwards and never tuned against, so their
// score is the fairer estimate.
import { existsSync, readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const dist = resolve(args.find((a) => !a.startsWith("--")) || "site/dist");
const load = (path) => import(pathToFileURL(join(dist, path)));

const raw = readFileSync(join(dist, "search-index.en.json"));
let t = performance.now();
const docs = JSON.parse(raw);
const parseMs = performance.now() - t;

// search(query) resolves to the pages found, best first, each with its url
// and its page document as page. scored(query) resolves to the first three
// with their scores, for the report of a query that missed.
let search, scored, engineName;
t = performance.now();
if (existsSync(join(dist, "assets/vendor/lantern/lantern-search.js"))) {
  engineName = "Lantern";
  const lantern = await load("assets/vendor/lantern/lantern-search.js");
  const lang = await load("assets/vendor/lantern/stemmers/en.js");
  const site = await lantern.createSearch({ language: "en", stemmer: lang.stemmer, stopwords: lang.stopwords, documents: docs });
  search = async (query) => (await site.query(query)).pages;
  // Scores are a detail the library adds on request, outside the timed search.
  scored = async (query) => (await site.query(query, { detail: true, limit: 3 })).pages;
} else {
  engineName = "Orama";
  const source = readFileSync(join(dist, "assets/js/static-search.js"), "utf8");
  const START = "// --- ranking:", END = "// --- end ranking ---";
  const from = source.indexOf(START), to = source.indexOf(END);
  if (from < 0 || to < 0) throw new Error("no Lantern library and no ranking block in static-search.js: not a search this script knows");
  const block = source.slice(from, to);
  // Sarde put the search engine behind createOramaEngine. A site built by a
  // still older Sarde calls Orama from searchPages, with the schema kept
  // outside the ranking block. consistentStem went when the stemmers became
  // Snowball's.
  const hasEngine = block.includes("function createOramaEngine(");
  const hasConsistentStem = block.includes("function consistentStem(");
  const runtime = new Function(
    `${block}\nreturn { searchPages, createTokenizer${hasConsistentStem ? ", consistentStem" : ""}${hasEngine ? ", createOramaEngine" : ""} };`,
  )();
  const orama = await load("assets/vendor/orama/orama.esm.js");
  const lang = await load("assets/vendor/orama/stemmers/en.js");
  const stemmer = hasConsistentStem ? runtime.consistentStem(lang.stemmer) : lang.stemmer;
  const tokenizer = runtime.createTokenizer("en", { stemmer, stopwords: lang.stopwords });
  const pages = {};
  const headings = [];
  for (const d of docs) (d.kind === "heading" ? headings.push(d) : (pages[d.url] = d));
  const index = { pages, headings };
  if (hasEngine) {
    const engine = await runtime.createOramaEngine(orama, tokenizer, docs);
    search = (query) => runtime.searchPages(engine, query, index, tokenizer, {});
  } else {
    const schemaMatch = source.match(/(?:var|let|const) schema = (\{[^}]*\});/);
    if (!schemaMatch) throw new Error("schema not found in static-search.js");
    const schema = new Function(`return ${schemaMatch[1]}`)();
    const db = orama.create({ schema, components: { tokenizer: tokenizer.orama } });
    await orama.insertMultiple(db, docs);
    search = (query) => runtime.searchPages(orama, db, query, index, tokenizer, {});
  }
}
const insertMs = performance.now() - t;
scored ||= async (query) => (await search(query)).slice(0, 3);

// Page URLs carry the site's base path; queries.json does not.
const pages = {};
for (const d of docs) if (d.kind !== "heading") pages[d.url] = d;
const urls = Object.keys(pages);
const base = urls.reduce((a, b) => (a.length <= b.length ? a : b)).replace(/\/$/, "");

const sets = {};
const skipped = [], times = [];
for (const { query, expect, set = "tuned" } of JSON.parse(readFileSync(new URL("queries.json", import.meta.url)))) {
  const wanted = expect.map((e) => base + e).filter((u) => pages[u]);
  if (!wanted.length) { skipped.push(query); continue; }
  t = performance.now();
  const groups = await search(query);
  times.push(performance.now() - t);
  const rank = groups.findIndex((g) => wanted.includes(g.url)) + 1;
  const s = (sets[set] ||= { n: 0, first: 0, top5: 0, reciprocal: 0 });
  s.n++;
  if (rank === 1) s.first++;
  if (rank >= 1 && rank <= 5) s.top5++;
  if (rank) s.reciprocal += 1 / rank;
  if (verbose || rank !== 1) {
    console.log(`${rank ? "#" + rank : "none"}\t${query}\t(${set}, ${groups.length} pages)`);
    if (rank !== 1) (await scored(query)).forEach((g) => console.log(`\t  ${g.score.toFixed(1)}  ${g.page.title}  ${g.url.slice(base.length)}`));
  }
}

times.sort((a, b) => a - b);
const mb = (n) => (n / 1e6).toFixed(1) + " MB";
console.log(`\nSearch library       ${engineName}\nPages in index       ${urls.length} (${docs.length} documents)`);
for (const [name, s] of Object.entries(sets)) {
  const pct = (n) => `${n}/${s.n} (${Math.round((100 * n) / s.n)}%)`;
  console.log(`${name}: first ${pct(s.first)}, top five ${pct(s.top5)}, mean reciprocal rank ${(s.reciprocal / s.n).toFixed(2)}`);
}
console.log(`Index size           ${mb(raw.length)}, ${mb(gzipSync(raw).length)} gzipped
Index load           ${Math.round(parseMs + insertMs)} ms (parse ${Math.round(parseMs)}, build ${Math.round(insertMs)})
Query time           median ${times[times.length >> 1].toFixed(0)} ms, slowest ${times[times.length - 1].toFixed(0)} ms`);
if (skipped.length) console.log(`Skipped, page not on this site: ${skipped.join(", ")}`);
