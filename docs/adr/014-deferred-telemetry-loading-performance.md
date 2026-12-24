# ADR-014: Deferred Telemetry Loading (Performance)

## Status

- **Decision:** Accepted
- **Build:** [Live](../../packages/portfolio-site/main/default/lwc/footer), also [FooterControllerTest](../../packages/portfolio-site/main/default/classes/FooterControllerTest.cls)

## Context

Real-time telemetry fetching during initialization risks violating the LCP < 2.5s performance budget.

## Decision

Implement Deferred Telemetry Loading for the system health dashboard.

## Rationale

Decouples non-essential limit checks from the critical rendering path.

## Alternatives considered

The decision: when the system health dashboard loads its data. I chose to load it after the first paint, with `requestIdleCallback()`.

| Option                                    | Why not                                                                                                                                                          |
| :---------------------------------------- | :--------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Fetch the telemetry during initialization | Real time fetching risks breaking the LCP budget of 2.5 s, because it sits on the critical rendering path.                                                       |
| Render the deferred child behind `lwc:if` | It is not enough, because the bundler still preloads the child. A literal `import()` rendered through `lwc:component` defers the load (amendment of 2026-10-30). |

## Implications

Employs requestIdleCallback() to fetch data only after the primary UI has painted.

## Amendment (2026-10-30): the same rule for the data model dialog and the gallery read

The deferral rule now covers two more loads. The data model dialog behind the live data marker loads its code the first time the dialog opens, and the project gallery's GraphQL read loads in a child after the page has loaded and gone idle (Technical Guide §2.11). Both use a literal `import()` rendered through `lwc:component`, with the `lightning__dynamicComponent` capability, the pattern the footer's probe already used. Rendering a child behind `lwc:if` is not enough, because the bundler still preloads it. A read that waits for idle holds its space with a skeleton so the page does not shift when it lands.

A load that must not wait is the other half of the rule. An early read of the header from the layout, tried so the hero's sentence would not wait on its own Apex call, added a call during boot on every route and made home slower, so I removed it. I claim no load time gain for the deferrals, because the lab noise of about 1.5 s is larger than they could show.

## Amendment (2026-11-02): the static front end

On the static site ([ADR-041](041-headless-static-front-end-on-cloudflare-pages.md)) the rule applies to what paints. The first section of each page paints first and the rest of the components load after that paint, so the page never waits on all of its components to download and run before showing its first text. Telemetry and the live footer readings stay deferred as before. The numbers behind this are in [Technical Guide §2.11](../guides/04-Technical-Guide.md#211-mobile-performance), and they are local lab numbers.

## Amendment (2026-11-12): the budget is now measured on the static site

The LCP budget in the Context line was written against the Salesforce site. On the static site the production Lighthouse audit of 2026-11-12 measured mobile LCP medians of 2.2 to 2.9 s on the six main routes (lab data, three runs a route, [Technical Guide §2.11](../guides/04-Technical-Guide.md#211-mobile-performance) has the environment). The original decision is unchanged. Telemetry and the live footer readings still load after the page has painted.

## Amendment (2026-12-23): the main text is part of what paints first

Two changes of 2026-12-08 had weakened the rule on the static site, and one part of it had never held.

- The pillar bar became the first section of most pages, so the page heading and its intro waited for the second round of downloads. The first round now holds everything through the page heading, whatever sits above it.
- The page view fade started all content at opacity 0, and a browser does not count text that starts out invisible. The content still rises 8 px into place, and it is visible from the first frame.
- The rest of the page was meant to load after the first paint, but it started from a frame callback, which runs before the frame is shown. It now waits for the browser's own first contentful paint entry, with a limit of 3 seconds for a tab opened in the background.

The analytics file also stopped holding up the first paint. The numbers are in [Technical Guide §2.11](../guides/04-Technical-Guide.md#211-mobile-performance).

## Amendment (2026-12-24): panels nobody has opened yet

Every page loaded the code of the Ask chat with the layout, and every page with a View source button loaded the code viewer, both ahead of the main text.

- The layout fetches `c/askBubble` once the first text is on screen and the browser is idle, on the static site only, because the bubble draws nothing on the Salesforce site.
- `c/viewSource` fetches `c/codeViewer` when its dialog opens.
- The page's load event is not a safe signal on the static site. It comes before the main text shows, so a version that waited for it gained nothing.

The numbers are in [Technical Guide §2.11](../guides/04-Technical-Guide.md#211-mobile-performance).
