// The comparison page: one search, run in Lantern and in Pagefind on the pages
// of this site, with the two result lists side by side.
//
// Lantern is the library and the index that the site's own search uses.
// Pagefind's index is written by compare/build-pagefind.mjs, with compare.json,
// which has the two versions. The libraries load on the first search, and they
// load and search one after the other, so that each time is measured alone.
(function () {
  const root = document.querySelector("[data-compare]");
  if (!root) return;

  const base = ((window.__SARDE__ && window.__SARDE__.basePath) || "/").replace(/\/$/, "");
  const LIMIT = 10;
  const EXCERPT = 160;
  const SAMPLES = ["closures", "array map", "cache-control", "convert string to number", "desctructuring", "remove duplicates from array"];

  // el makes an element. A child is a node or a text.
  function el(tag, attrs, ...children) {
    const node = document.createElement(tag);
    for (const [name, value] of Object.entries(attrs || {})) node.setAttribute(name, value);
    node.append(...children.flat());
    return node;
  }

  const lantern = {
    name: "Lantern",
    // The files of the search window are not counted, as for Pagefind.
    mine: (path) =>
      path.endsWith("/assets/vendor/lantern/lantern-search.js") ||
      path.endsWith("/assets/vendor/lantern/stemmers/en.js") ||
      path.endsWith("/search-index.en.json"),
    async open() {
      const vendor = base + "/assets/vendor/lantern/";
      const [library, english, documents] = await Promise.all([
        import(vendor + "lantern-search.js"),
        import(vendor + "stemmers/en.js"),
        fetch(base + "/search-index.en.json").then((reply) => {
          if (!reply.ok) throw new Error("search-index.en.json: " + reply.status);
          return reply.json();
        }),
      ]);
      const search = await library.createSearch({
        language: "en",
        stemmer: english.stemmer,
        stopwords: english.stopwords,
        documents: documents,
      });
      return async function (query) {
        const found = await search.query(query, { limit: LIMIT });
        // With a typo, the pages are for the corrected text, and so are the marks.
        const shown = found.corrected || query;
        return {
          total: found.total,
          note: found.corrected ? 'Showing results for "' + found.corrected + '".' : "",
          results: found.pages.map(function (page) {
            const best = page.sections[0] && page.sections[0].document;
            const text = (best && best.content) || page.page.content || page.page.description || "";
            return { url: page.url, title: page.page.title, excerpt: lanternExcerpt(search, text, shown) };
          }),
        };
      };
    },
  };

  const pagefind = {
    name: "Pagefind",
    mine: (path) => path.includes("/pagefind/"),
    async open() {
      const library = await import(base + "/pagefind/pagefind.js");
      // The addresses in the index are whole, with the base path of the site.
      // Pagefind searches in a web worker by default. What a worker downloads
      // is hidden from the page, so here it runs on the page, as Lantern does.
      await library.options({ baseUrl: "/", noWorker: true });
      await library.init();
      return async function (query) {
        const found = await library.search(query);
        const pages = await Promise.all(found.results.slice(0, LIMIT).map((result) => result.data()));
        return {
          total: found.results.length,
          note: "",
          results: pages.map(function (page) {
            return { url: page.url, title: (page.meta && page.meta.title) || page.url, excerpt: pagefindExcerpt(page.excerpt) };
          }),
        };
      };
    },
  };
  const engines = [lantern, pagefind];

  // The place of a text that shows the most words of the search, with the words marked.
  function lanternExcerpt(search, text, query) {
    const windows = search.snippet(text, query, EXCERPT);
    const part = windows[0] || { start: 0, end: Math.min(text.length, EXCERPT) };
    const parts = part.start > 0 ? ["… "] : [];
    let at = part.start;
    for (const span of search.highlight(text, query)) {
      const from = Math.max(span.start, at);
      const to = Math.min(span.end, part.end);
      if (to <= from) continue;
      if (from > at) parts.push(text.slice(at, from));
      parts.push(el("mark", null, text.slice(from, to)));
      at = to;
    }
    if (at < part.end) parts.push(text.slice(at, part.end));
    if (part.end < text.length) parts.push(" …");
    return parts;
  }

  // Pagefind gives its excerpt as HTML. Its text and its marks are copied, and nothing else.
  function pagefindExcerpt(html) {
    const parsed = new DOMParser().parseFromString(html || "", "text/html");
    return [...parsed.body.childNodes].map(function (node) {
      return node.nodeName === "MARK" ? el("mark", null, node.textContent) : node.textContent;
    });
  }

  const size = function (bytes) {
    const kb = bytes / 1024;
    return kb < 1024 ? Math.round(kb) + " KB" : (kb / 1024).toFixed(1) + " MB";
  };
  const time = (ms) => (ms < 1000 ? (ms < 10 ? ms.toFixed(1) : Math.round(ms)) + " ms" : (ms / 1000).toFixed(2) + " s");
  const pages = (count) => count + (count === 1 ? " page" : " pages");

  // What the browser has received for a library since the page opened.
  function downloaded(engine) {
    let files = 0, sent = 0, stored = 0;
    for (const entry of performance.getEntriesByType("resource")) {
      if (!engine.mine(new URL(entry.name).pathname)) continue;
      files++;
      sent += entry.transferSize;
      stored += entry.encodedBodySize;
    }
    if (!files) return "Nothing yet";
    const count = files + (files === 1 ? " file" : " files");
    return sent ? size(sent) + " in " + count : size(stored) + " in " + count + ", from the browser's cache";
  }

  // ---- The page

  const input = el("input", { id: "compare-query", type: "search", autocomplete: "off", spellcheck: "false", placeholder: "closures" });
  const status = el("p", { class: "compare-status", role: "status" });
  const samples = el(
    "ul",
    { class: "compare-samples", "aria-label": "Searches to try" },
    el("li", null, "Try:"),
    SAMPLES.map((query) => el("li", null, el("button", { type: "button" }, query))),
  );
  const form = el("form", { class: "compare-form", role: "search" }, el("label", { for: "compare-query" }, "Search with both libraries"), input);
  const lists = el("div", { class: "compare-lists" });

  for (const [index, engine] of engines.entries()) {
    const id = "compare-engine-" + index;
    engine.version = el("small");
    // A plain list: Sarde draws a definition list with dots and lines.
    const value = (text) => el("span", { class: "compare-stat-value" }, text);
    engine.stats = { downloaded: value("Nothing yet"), ready: value("Not loaded yet"), search: value("No search yet") };
    engine.note = el("p", { class: "compare-note" });
    engine.list = el("ol", { class: "compare-results" });
    lists.append(
      el(
        "section",
        { class: "compare-engine", "aria-labelledby": id },
        el("h2", { id: id }, engine.name, " ", engine.version),
        el(
          "ul",
          { class: "compare-stats" },
          el("li", null, el("span", null, "Downloaded"), " ", engine.stats.downloaded),
          el("li", null, el("span", null, "Ready after"), " ", engine.stats.ready),
          el("li", null, el("span", null, "This search"), " ", engine.stats.search),
        ),
        engine.note,
        engine.list,
      ),
    );
  }

  function show(engine, found, ms) {
    engine.stats.downloaded.textContent = downloaded(engine);
    engine.stats.ready.textContent = time(engine.readyMs);
    engine.stats.search.textContent = time(ms) + ", " + pages(found.total) + " found";
    engine.note.textContent = found.results.length ? found.note : "No results.";
    engine.list.replaceChildren(
      ...found.results.map(function (result) {
        const path = result.url.startsWith(base + "/") ? result.url.slice(base.length) : result.url;
        return el(
          "li",
          null,
          el("a", { href: result.url }, result.title),
          el("span", { class: "compare-path" }, path),
          el("p", { class: "compare-excerpt" }, result.excerpt),
        );
      }),
    );
  }

  function failed(engine, error) {
    engine.opening = undefined;
    engine.note.textContent = engine.name + " could not be loaded: " + (error && error.message ? error.message : error);
    engine.list.replaceChildren();
  }

  function clear() {
    for (const engine of engines) {
      engine.note.textContent = "";
      engine.list.replaceChildren();
      engine.stats.search.textContent = "No search yet";
    }
    status.textContent = intro;
  }

  // A library opens once. The time until it can answer includes its download.
  function ready(engine) {
    if (!engine.opening) {
      const start = performance.now();
      engine.opening = engine.open().then(function (find) {
        engine.readyMs = performance.now() - start;
        return find;
      });
    }
    return engine.opening;
  }

  // One search at a time. A search typed while another runs waits for it, and only the last one waiting is run.
  let wanted = "";
  let running = false;
  async function run() {
    if (running) return;
    running = true;
    let done;
    while (done !== wanted) {
      const query = (done = wanted);
      if (!query) {
        clear();
        continue;
      }
      const totals = [];
      for (const engine of engines) {
        try {
          if (!engine.readyMs) status.textContent = "Loading " + engine.name + ".";
          const find = await ready(engine);
          status.textContent = "Searching with " + engine.name + ".";
          const start = performance.now();
          const found = await find(query);
          show(engine, found, performance.now() - start);
          totals.push(engine.name + " found " + pages(found.total));
        } catch (error) {
          failed(engine, error);
          totals.push(engine.name + " could not be loaded");
        }
      }
      status.textContent = totals.join(", ") + ' for "' + query + '".';
    }
    running = false;
  }

  function search(query) {
    wanted = query.trim();
    const address = new URL(location.href);
    if (wanted) address.searchParams.set("q", wanted);
    else address.searchParams.delete("q");
    history.replaceState(null, "", address);
    void run();
  }

  let typing;
  input.addEventListener("input", function () {
    clearTimeout(typing);
    typing = setTimeout(() => search(input.value), 200);
  });
  form.addEventListener("submit", function (event) {
    event.preventDefault();
    clearTimeout(typing);
    search(input.value);
  });
  samples.addEventListener("click", function (event) {
    const button = event.target instanceof Element && event.target.closest("button");
    if (!button) return;
    input.value = button.textContent;
    search(input.value);
  });

  // Pagefind loads its index in many small files, more than the browser keeps the timings of by default.
  performance.setResourceTimingBufferSize(2000);

  let intro = "";
  fetch(base + "/compare.json")
    .then((reply) => (reply.ok ? reply.json() : Promise.reject(new Error(String(reply.status)))))
    .then(function (versions) {
      lantern.version.textContent = versions.lantern;
      pagefind.version.textContent = versions.pagefind;
      intro = "Both libraries search the same " + versions.pages.toLocaleString("en") + " pages. Neither is loaded until the first search.";
      status.textContent = intro;
      root.replaceChildren(form, samples, status, lists);
      const asked = new URL(location.href).searchParams.get("q");
      if (asked) {
        input.value = asked;
        search(asked);
      }
    })
    .catch(function () {
      root.replaceChildren(el("p", null, "This build of the site has no comparison: Pagefind's index was not built."));
    });
})();
