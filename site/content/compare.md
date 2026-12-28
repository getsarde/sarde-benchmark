---
title: Lantern and Pagefind, side by side
description: "Run one search in Lantern and in Pagefind on the same MDN pages, and compare the results, the download and the time"
pagefind: false # Sarde leaves the page out of its search index
---

Type a search to run it in two search libraries on the pages of this site: [Lantern](https://github.com/frostybee/lantern), which the search of this site uses, and [Pagefind](https://pagefind.app/). Both run in the browser, with their default settings.

:::compare
:::

## How to read it

- **Results:** each list has the first ten pages a library finds, with the place in the page that it shows for the search.
- **Downloaded:** what the browser has received for a library since this page opened. Lantern downloads the index of the whole site before its first search. Pagefind downloads small parts of its index as each search needs them, so its number grows from one search to the next. On a second visit, the files come from the browser's cache.
- **Ready after:** the time from the first search until the library could answer, with its download.
- **This search:** the time until the ten results could be shown.

The two libraries load and search one after the other, Lantern first, so that neither waits for the other. The times are those of this browser and this connection.

## What the two search

Both libraries have the same pages. Pagefind indexes the main content of each page as it is in the HTML, without the buttons of code blocks and the link beside each heading. Lantern searches the index that [Sarde](https://getsarde.github.io/sarde/) writes when it builds the site: the title, the description, the headings and the text of each page.

On this page, Pagefind searches on the page itself and not in a web worker, as it does by default, because the browser does not tell a page what a worker downloads. Its results are the same either way.

Neither library has settings for this site. Lantern's ranking was tuned with lists of searches on MDN pages, such as `array map` and `closures`, so searches of your own show more than those do.

## Measured on 65 searches

A test in December 2026 ran 65 searches on these pages, each with a page that answers it, chosen before the test. None of the 65 was used to tune Lantern.

| Measure | Lantern 0.6.0 | Pagefind 1.6.0 |
|---------|---------------|----------------|
| Expected page listed first | 43 of 65 | 31 of 65 |
| Expected page in the first five | 57 of 65 | 51 of 65 |
| Title with a typo in one word, page in the first five | 99% | 22% to 24% |
| Downloaded for the first search | 1.9 MB | 159 KB |
| Time to the first results | 2.5 s | 0.5 s |
| Downloaded for the second search | Nothing | 55 KB |

Lantern lists the expected page first more often and reads misspelled words. Pagefind downloads far less and shows its first results sooner, and the gap grows with the size of a site. The download and the time are the median of five first visits on a simulated connection of 10 Mbit/s.

With 65 searches on one English site, a difference of a few searches can be chance. The [search guide of Sarde](https://getsarde.github.io/sarde/docs/guides/search/#comparison-with-pagefind) has the conditions of the test.
