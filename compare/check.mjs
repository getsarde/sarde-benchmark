// Opens the comparison page of a built site in Chromium and searches with it.
//
//   node compare/check.mjs [dist folder]
//
// It needs compare/build-pagefind.mjs to have run on the folder, and
// Playwright's Chromium (npx playwright install chromium). It serves the folder
// under the base path of the site, and exits with code 1 when a check fails.
import { createReadStream, existsSync, readFileSync, statSync } from "node:fs";
import { createServer } from "node:http";
import { extname, join, resolve } from "node:path";
import { chromium } from "@playwright/test";

const dist = resolve(process.argv[2] || "site/dist");
const urls = JSON.parse(readFileSync(join(dist, "search-index.en.json"), "utf8")).filter((d) => d.kind !== "heading").map((d) => d.url);
const base = urls.reduce((a, b) => (a.length <= b.length ? a : b)).replace(/\/$/, "");
const versions = JSON.parse(readFileSync(join(dist, "compare.json"), "utf8"));

const TYPES = { ".html": "text/html", ".js": "text/javascript", ".css": "text/css", ".json": "application/json", ".svg": "image/svg+xml", ".wasm": "application/wasm" };
const server = createServer((request, reply) => {
  const path = decodeURIComponent(new URL(request.url, "http://localhost").pathname);
  let file = path.startsWith(base + "/") ? join(dist, path.slice(base.length)) : "";
  if (file && existsSync(file) && statSync(file).isDirectory()) file = join(file, "index.html");
  if (!file || !existsSync(file)) return void reply.writeHead(404).end();
  reply.writeHead(200, { "content-type": TYPES[extname(file)] ?? "application/octet-stream" });
  createReadStream(file).pipe(reply);
});
await new Promise((done) => server.listen(0, "127.0.0.1", done));
const origin = `http://127.0.0.1:${server.address().port}`;

let failures = 0;
const check = (passed, what) => {
  if (!passed) failures++;
  console.log(`${passed ? "ok  " : "FAIL"} ${what}`);
};

const browser = await chromium.launch();
try {
  const page = await browser.newPage();
  const problems = [];
  page.on("pageerror", (error) => problems.push(error.message));
  page.on("response", (response) => response.status() >= 400 && problems.push(`${response.status()} ${response.url()}`));

  const [lantern, pagefind] = ["Lantern", "Pagefind"].map((name) => page.locator(".compare-engine", { has: page.getByRole("heading", { name }) }));
  const links = (engine) => engine.locator(".compare-results a").evaluateAll((list) => list.map((a) => a.getAttribute("href")));
  // A search is over when the status line names both libraries for it.
  const searched = (query) => page.locator(".compare-status", { hasText: `for "${query}".` }).waitFor({ timeout: 60_000 });

  await page.goto(`${origin}${base}/compare/`);
  const input = page.getByLabel("Search with both libraries");
  await input.waitFor();
  check((await page.locator(".compare-status").innerText()).includes(versions.pages.toLocaleString("en")), `the page says how many pages both search (${versions.pages})`);
  check((await lantern.getByRole("heading").innerText()).includes(versions.lantern), `Lantern's version is shown (${versions.lantern})`);
  check((await pagefind.getByRole("heading").innerText()).includes(versions.pagefind), `Pagefind's version is shown (${versions.pagefind})`);
  check((await links(lantern)).length === 0 && (await page.locator(".compare-stat-value").first().innerText()) === "Nothing yet", "nothing is loaded before the first search");

  await input.fill("promise all");
  await searched("promise all");
  const [first, other] = [await links(lantern), await links(pagefind)];
  check(first[0] === `${base}/javascript/reference/global-objects/promise/all/`, `Lantern lists Promise.all() first for "promise all" (${first[0]})`);
  check(first.length === 10 && other.length === 10, `each list has ten results (${first.length} and ${other.length})`);
  check([...first, ...other].every((url) => urls.includes(url)), "every result is a page of the site");
  check((await lantern.locator("mark").count()) > 0 && (await pagefind.locator("mark").count()) > 0, "both lists mark the words of the search");
  const stats = await page.locator(".compare-stat-value").allInnerTexts();
  check(stats.length === 6 && stats.every((text) => /\d/.test(text)), `both show their download and their times (${stats.join(" | ")})`);

  await page.getByRole("button", { name: "desctructuring" }).click();
  await searched("desctructuring");
  check((await lantern.locator(".compare-note").innerText()) === 'Showing results for "destructuring".', "Lantern says which word it read a typo as");
  check(new URL(page.url()).searchParams.get("q") === "desctructuring", "the address has the search");
  const files = Number(/in (\d+) files/.exec(await pagefind.locator(".compare-stat-value").first().innerText())?.[1]);
  check(files > 10, `Pagefind's downloads are counted, the parts of its index too (${files} files)`);

  await input.fill("qqzzxxqq");
  await searched("qqzzxxqq");
  // Pagefind lists pages for a word that no page has: it looks for the words that begin like it.
  check((await links(lantern)).length === 0 && (await lantern.locator(".compare-note").innerText()) === "No results.", "a list without results says so");

  await page.goto(`${origin}${base}/compare/?q=closures`);
  await searched("closures");
  check((await links(lantern))[0] === `${base}/javascript/guide/closures/` && (await page.getByLabel("Search with both libraries").inputValue()) === "closures", "a search in the address runs when the page opens");

  await page.goto(`${origin}${base}/`);
  check((await page.getByRole("link", { name: "Compare with Pagefind" }).first().getAttribute("href")) === `${base}/compare/`, "the header links to the comparison");
  check(!urls.includes(`${base}/compare/`), "the comparison page is not in the search index");
  check(problems.length === 0, `no error and no failed request ${problems.slice(0, 3).join("; ")}`);
} catch (error) {
  failures++;
  console.log(`FAIL ${String(error).slice(0, 600)}`);
} finally {
  await browser.close();
  server.closeAllConnections();
  server.close();
}
process.exit(failures ? 1 : 0);
