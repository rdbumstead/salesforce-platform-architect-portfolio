# ADR-042: Prerender Every Public Page at Build Time

## Status

- **Decision:** Accepted, amended 2026-12-17. The first decision was a full markup prerender. I replaced it with a hidden text block.
- **Build:** [Live](../../web/test/prerender-text.test.mjs) since 2026-12-23 (SPAP-98). I checked all 14 public pages on the live site that day. Each one carries its text block in the first response and has none left after it loads. The step is in [prerender.mjs](../../web/build/prerender.mjs) and the cleanup on load is in [mount.js](../../web/src/shims/mount.js). It runs only when the build is given `--prerender`. Every build in [site.yml](../../.github/workflows/site.yml) passes the flag. An older deploy that had waited in the queue took the block off the site for about two hours that same day, so a build now checks that no newer version is live before it publishes (SPAP-244).

It amends [ADR-041](041-headless-static-front-end-on-cloudflare-pages.md). I switched it on after the prerender audit passed three runs in a row, with the text mode, on every audited route. The first local measurement of the text mode passed seven of the eight routes and missed on `/nonprofit-solutions`, which led me to cap the size of a table in the block. After that, all eight routes passed locally and then in three audits (see Measured).

## Context

ADR-041 moved the public front end to static pages, but each page is still an empty shell until JavaScript runs. A crawler, a link preview or an AI assistant reads only the first HTML response. That response holds the head, the Person data and a short summary, 67 to 124 words on the eight audited routes, and none of the sections. `/llms.txt` covers AI assistants in the meantime. LWR server side rendering is discontinued (ADR-041), so a platform feature is not an option.

The first version of this ADR wrote the finished markup of each page into the HTML, with every shadow root as a declarative shadow root and every adopted style sheet as a file. It gave crawlers the whole page, but it raised mobile LCP on seven of eight routes by 262 to 1,224 ms in simulation, because each shadow root loads its own style sheets and a prerendered page asked for 14 to 21 more of them.

## Decision

**Every public page is rendered in headless Chrome after the build, and the text of its sections is written into the page's HTML as one hidden block. What a visitor sees is unchanged, and the block goes when the live page opens. The step runs only with `--prerender`, so a build without a browser still works.**

1. **One hidden block.** `<div data-prerender-text hidden>` goes first inside `site-root`, ahead of the static summary. It holds the rendered text of every section, read from the page including its shadow roots, as headings, paragraphs, lists, tables and links. It has no style or link element, no script, no template, no shadow root, no id, no class and no event handler. A link keeps only its `href`, and only when that is a web, mail, phone or relative target. A table of more than 200 words keeps its first rows up to that size, on every page, because one decision table held half of the words on `/nonprofit-solutions`. The text is escaped. Content a page hands to a component is placed where the component's slot sits. Hidden elements are left out.
2. **The visible page is the page the build wrote.** Apart from the block, the page is byte for byte what it was, so the first paint, the requests and the layout do not change. The hydration stays a plain replace, as before this decision, and a page built without the mode mounts exactly as it did.
3. **The block is removed on load.** `mount()` replaces everything in `site-root`, which takes the block with the summary, and it also removes any `[data-prerender-text]` node that is left before it marks the page ready. A visitor, a screen reader and in page search never see a second copy of the text.
4. **The data is the build's data.** The step serves `dist` on a private port and refuses every other host. Nothing reaches Salesforce. The local feature answer says every switch is live, so the forms are drawn the way the production host draws them.
5. **The old mode is kept, off by default.** `--mode full` (or `PRERENDER_MODE=full`) writes the full markup as before, so the audit can still compare it. `prerender-audit.mjs` takes `--mode text|full` and exits 1 when any route's LCP on the prerendered side is more than 200 ms above the plain side's.
6. **Rendered at phone width.** The text does not depend on the form factor, so this matters only to the full mode.

Hidden text is a risk I accepted knowingly. A search engine can discount text a visitor does not see, and some assistants skip a `hidden` element. The block holds the same words the live page shows and nothing else, so it is a copy of the page and not a different page.

## Alternatives considered

- **Full markup with shared style sheets (the first decision).** Measured at +262 to +1,224 ms of LCP on seven of eight routes. Merging each page's sheets into one file cut the rise by about half, +273 to +589 ms on the four routes tried, and it still missed the line. It also risks changing the cascade inside a root.
- **CSS copied into every root.** 187 KB raw for `/resume` against 72 KB with shared files, and the LCP was no better.
- **A copy per form factor.** Two renderings, one hidden by a media query. It doubles the first response and the load cost.
- **Components that read the viewport when they connect.** One rendering would match both widths. It changes several components, so it is its own piece of work, and it does not touch the cost of the sheets.
- **Style sheets that do not block paint, or full markup for the first screen only.** Both risk layout shift and an accessibility score under 100, and the second needs two rendering paths and a fold rule per page.
- **Switching on the user agent.** Serve the full page to crawlers only. It is cloaking, the lists of agents go stale and an assistant is not always identifiable. I do not do it.
- **Hydrating in place.** LWC open source has no hydration, so it would be a large change in every component.

## Measured

Method: Lighthouse 12.6.1 command line, mobile defaults, simulated throttling, performance and accessibility, the blocked analytics URLs of `config/lighthouserc.cjs`, the fixture build served by `wrangler pages dev` on 127.0.0.1 over HTTP/1.1 with brotli. The plain build and the text build ran on two ports, side by side, alternating, with the order swapped each round. Five rounds per route, nine on `/nonprofit-solutions` because the change sat near the line. The absolute numbers are this machine's, not Cloudflare's, which serves HTTP/2 and was not tested.

Words in the first response, counted from the HTML with script, style and no script removed, plain build against text build: `/` 124 to 1,575, `/resume` 68 to 825, `/skills` 67 to 390, `/api-lab` 67 to 535, `/business-architecture` 77 to 1,288, `/nonprofit-solutions` 72 to 3,538 before the table cap, `/glassops` 72 to 1,973, `/governance` 68 to 2,638. The fixture's `/skills` page shows no skills at the moment it is read ("Showing 0 of 6 skills"), so its 390 is under the 400 word mark because of the sample data, not the block.

| Route                           | LCP plain | LCP text | Change | CLS plain, text | Accessibility, lowest of both |
| ------------------------------- | --------- | -------- | ------ | --------------- | ----------------------------- |
| /                               | 3711      | 3840     | +129   | 0.0000, 0.0005  | 100                           |
| /resume                         | 3043      | 3072     | +29    | 0.0000, 0.0000  | 100                           |
| /skills                         | 3183      | 3264     | +80    | 0.0000, 0.0000  | 100                           |
| /api-lab                        | 3546      | 3610     | +63    | 0.0000, 0.0000  | 100                           |
| /business-architecture          | 3670      | 3785     | +115   | 0.0125, 0.0000  | 100                           |
| /nonprofit-solutions (9 rounds) | 3271      | 3546     | +276   | 0.0150, 0.0000  | 100                           |
| /glassops                       | 3464      | 3347     | -116   | 0.0000, 0.0000  | 100                           |
| /governance                     | 3297      | 3459     | +161   | 0.0010, 0.0000  | 100                           |

That table is the first run, before the table limit. `/nonprofit-solutions` missed the 200 ms line by 76 ms over nine rounds (+351 over the first five). Its block was 27 KB, and the page grew from 7.8 to 14.0 KB brotli. A breakdown showed that one 12 row decision table held 1,337 of the page's 3,470 words in the block, and no other page has a table over 209 words. The other seven routes passed.

I then capped every table in the block at 200 words (whole rows, the first row always kept), a rule that does not name a route. `/nonprofit-solutions` fell from 3,470 to 2,312 words in the block (19 KB) and no other page changed, because no other page has a table that long. Second run, same method, nine rounds on `/nonprofit-solutions` and five on the three other routes with large blocks:

| Route                           | LCP plain | LCP text | Change | CLS plain, text | Accessibility, lowest of both |
| ------------------------------- | --------- | -------- | ------ | --------------- | ----------------------------- |
| /                               | 3701      | 3681     | -20    | 0.0000, 0.0000  | 100                           |
| /nonprofit-solutions (9 rounds) | 3459      | 3467     | +8     | 0.0150, 0.0150  | 100                           |
| /glassops                       | 3452      | 3286     | -166   | 0.0000, 0.0000  | 100                           |
| /governance                     | 3308      | 3274     | -34    | 0.0010, 0.0010  | 100                           |

The three routes whose pages did not change moved from +129, -116 and +161 in the first run to -20, -166 and -34 in the second, so run to run noise on this machine is about 150 ms and the +8 is not proof that the cap alone fixed the rise. The words in the first response after the cap are `/nonprofit-solutions` 72 to 2,382 and, unchanged, `/` 124 to 1,575. Layout shift on the text side is never worse than the plain side, and accessibility is 100 on every run.

After `data-ready` on the served text build, no `[data-prerender-text]` node remains on `/`, `/resume`, `/skills` and `/nonprofit-solutions`, and with scripts off the block is in the page. The leak scan, the sentence check, the section rhythm check and the overflow check pass on the text build.

The three audits that decided it ran on a GitHub runner on 2026-12-21, from the org's data, with five runs on each side of every route. The change in LCP is the text side minus the plain side, in ms, and the limit is 200:

| Route                  | Run 50950584564 | Run 50956732387 | Run 50959924968 |
| ---------------------- | --------------- | --------------- | --------------- |
| /                      | -173            | +53             | -19             |
| /resume                | +14             | +30             | -39             |
| /skills                | +3              | +22             | +19             |
| /api-lab               | +172            | +9              | -664            |
| /business-architecture | +7              | +4              | +26             |
| /nonprofit-solutions   | -8              | -5              | -29             |
| /glassops              | +33             | +12             | -155            |
| /governance            | +106            | +112            | +161            |

Accessibility was 100 on both sides of every page in all three. `/governance` is the one route that was slower every time, by 106 to 161 ms, so it is the one to watch.

Earlier measurements of the full markup mode, kept for the comparison: Lighthouse on the same machine and method moved LCP by +6 (`/business-architecture`) to +1,224 ms (`/nonprofit-solutions`), and on a CI runner (run 43561085483, 2026-11-14) by +68 to +716 ms.

## Implications

- What a visitor sees does not change. A reader that does not run JavaScript gets the text of every section.
- Build time grows by the browser pass, about 30 seconds for 14 pages, and less than the full mode because there are no sheets to write.
- The build needs Chrome and a browser driver. `site.yml` uses the runner's own Chrome through `CHROME_PATH` and the `playwright` that `web/package.json` installs. A page that fails to render fails the build, so the site keeps serving the last good deploy.
- The leak scan reads the block as page text, like the head and the summary, so a denylisted term in a section fails the build.
- The real test is still Cloudflare over HTTP/2, which Lighthouse cannot reach behind Cloudflare Access. The audit measures on a runner instead.

## Rollback

Remove `--prerender` from the build commands in `site.yml`, and the test in `web/test/prerender-text.test.mjs` that expects it. A page without the block mounts exactly as it did before this decision, and the cleanup in `mount.js` finds nothing to remove.
