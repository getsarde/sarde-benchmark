// Scores the search of a built site against queries.json.
//
//   node score/score.mjs [dist folder] [--verbose]
//
// It runs the search code the site ships: the Orama bundle, and the ranking
// block of static-search.js (queries, page grouping and scoring).
//
// Queries marked "tuned" were used to choose the ranking's constants. Those
// marked "holdout" were written afterwards and never tuned against, so their
// score is the fairer estimate.
import { readFileSync } from "node:fs";
import { gzipSync } from "node:zlib";
import { join, resolve } from "node:path";
import { pathToFileURL } from "node:url";

const args = process.argv.slice(2);
const verbose = args.includes("--verbose");
const dist = resolve(args.find((a) => !a.startsWith("--")) || "site/dist");
const load = (path) => import(pathToFileURL(join(dist, path)));

const source = readFileSync(join(dist, "assets/js/static-search.js"), "utf8");
const START = "// --- ranking:", END = "// --- end ranking ---";
const from = source.indexOf(START), to = source.indexOf(END);
if (from < 0 || to < 0) throw new Error("ranking block not found in static-search.js");
const block = source.slice(from, to);
// Sarde puts the search engine behind createOramaEngine. A site built by an
// older Sarde calls Orama from searchPages, with the schema kept outside the
// ranking block.
const hasEngine = block.includes("function createOramaEngine(");
const { searchPages, consistentStem, createTokenizer, createOramaEngine } = new Function(
  `${block}\nreturn { searchPages, consistentStem, createTokenizer${hasEngine ? ", createOramaEngine" : ""} };`,
)();

const orama = await load("assets/vendor/orama/orama.esm.js");
const lang = await load("assets/vendor/orama/stemmers/en.js");
const tokenizer = createTokenizer("en", { stemmer: consistentStem(lang.stemmer), stopwords: lang.stopwords });
const raw = readFileSync(join(dist, "search-index.en.json"));

let t = performance.now();
const docs = JSON.parse(raw);
const parseMs = performance.now() - t;
t = performance.now();
let search;
if (hasEngine) {
  const engine = await createOramaEngine(orama, tokenizer, docs);
  search = (query, index) => searchPages(engine, query, index, tokenizer, {});
} else {
  const schemaMatch = source.match(/(?:var|let|const) schema = (\{[^}]*\});/);
  if (!schemaMatch) throw new Error("schema not found in static-search.js");
  const schema = new Function(`return ${schemaMatch[1]}`)();
  const db = orama.create({ schema, components: { tokenizer: tokenizer.orama } });
  await orama.insertMultiple(db, docs);
  search = (query, index) => searchPages(orama, db, query, index, tokenizer, {});
}
const insertMs = performance.now() - t;

// Page URLs carry the site's base path; queries.json does not.
const pages = {};
const headings = [];
for (const d of docs) (d.kind === "heading" ? headings.push(d) : (pages[d.url] = d));
const index = { pages, headings };
const urls = Object.keys(pages);
const base = urls.reduce((a, b) => (a.length <= b.length ? a : b)).replace(/\/$/, "");

const sets = {};
const skipped = [], times = [];
for (const { query, expect, set = "tuned" } of JSON.parse(readFileSync(new URL("queries.json", import.meta.url)))) {
  const wanted = expect.map((e) => base + e).filter((u) => pages[u]);
  if (!wanted.length) { skipped.push(query); continue; }
  t = performance.now();
  const groups = await search(query, index);
  times.push(performance.now() - t);
  const rank = groups.findIndex((g) => wanted.includes(g.url)) + 1;
  const s = (sets[set] ||= { n: 0, first: 0, top5: 0, reciprocal: 0 });
  s.n++;
  if (rank === 1) s.first++;
  if (rank >= 1 && rank <= 5) s.top5++;
  if (rank) s.reciprocal += 1 / rank;
  if (verbose || rank !== 1) {
    console.log(`${rank ? "#" + rank : "none"}\t${query}\t(${set}, ${groups.length} pages)`);
    if (rank !== 1) groups.slice(0, 3).forEach((g) => console.log(`\t  ${g.score.toFixed(1)}  ${g.page.title}  ${g.url.slice(base.length)}`));
  }
}

times.sort((a, b) => a - b);
const mb = (n) => (n / 1e6).toFixed(1) + " MB";
console.log(`\nPages in index       ${urls.length} (${docs.length} documents)`);
for (const [name, s] of Object.entries(sets)) {
  const pct = (n) => `${n}/${s.n} (${Math.round((100 * n) / s.n)}%)`;
  console.log(`${name}: first ${pct(s.first)}, top five ${pct(s.top5)}, mean reciprocal rank ${(s.reciprocal / s.n).toFixed(2)}`);
}
console.log(`Index size           ${mb(raw.length)}, ${mb(gzipSync(raw).length)} gzipped
Index load           ${Math.round(parseMs + insertMs)} ms (parse ${Math.round(parseMs)}, insert ${Math.round(insertMs)})
Query time           median ${times[times.length >> 1].toFixed(0)} ms, slowest ${times[times.length - 1].toFixed(0)} ms`);
if (skipped.length) console.log(`Skipped, page not on this site: ${skipped.join(", ")}`);
