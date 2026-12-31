# ADR-043: A Provider Router for Tailored Letters

## Status

- **Decision:** Accepted.
- **Build:** Designed, and the router is not live. The router, its policies and the JS template merged to `main` in PR 189 on 2026-11-14, and the router runs in the tailoring evaluation kit only. Since PR 192 on 2026-11-15 the site writes the JS template letter at the edge when the org cannot be asked ([edge-letter.js](../../web/functions/_lib/tailor/edge-letter.js)). Since 2026-12-29 the site also writes and checks the visitor letter below, with Salesforce running the model ([checked-letter.js](../../web/functions/_lib/tailor/checked-letter.js)). The order there is fixed, Agentforce and then Gemini, and the router does not choose it. The rollback site still runs the Apex chain in [ADR-015](015-strategy-pattern-for-generative-ai.md).

Accepted on 2026-11-14. The provider comparison that sets the owner policy order has not run yet, because the Gemini and Claude keys arrive on 2026-11-16 at the earliest.

## Context

- **One chain, inside the org.** Today `ContentGenerationController.dispatch` writes every cover letter. It asks Agentforce through the API first, then Gemini through a Named Credential, then the Apex class `LocalTemplateService` ([ADR-015](015-strategy-pattern-for-generative-ai.md), [SAS §5.4.1](../guides/03-SAS.md#541-feature-spotlight-generative-cover-letter-engine)). Every step runs in the org, and the order is code.
- **A bigger pipeline.** Tailoring adds a selector that picks the evidence for a posting and a letter written from it, in a visitor mode and an owner mode that share the selector and the validators. Both modes write five paragraphs: an opener, three evidence paragraphs (one per top requirement) and a close. The prompt aims for 300 to 350 words and the check accepts 250 to 400, because a model rarely hits a count exactly and a sound letter should not fail over a few words. A letter that claims a result its evidence does not state, such as time saved, fails too, because models filled the length with results nobody had recorded. When the selected evidence itself holds fewer than 250 words, the least is 150, since a longer letter could only pad or invent.
- **No paid spend.** The public site stays at $0. A paid model never serves it.
- **The terms question.** Whether a Developer Edition org may serve a public site is still open ([ADR-041](041-headless-static-front-end-on-cloudflare-pages.md#open-question)). A letter that can be written without the org keeps the feature working if the answer goes against me.

## Decision

**A provider router is the first layer of the tailoring pipeline. Every provider sits behind one interface. A request goes to the first route in a policy, falls to the next when a route fails, and always ends at a local template that needs no model. The policies are config, not code.**

1. **One interface.** Every route is a provider with a name, a model and `complete({ kind, system, user, context, signal })`. Workers AI, Gemini, Claude and the template all take this shape.
2. **Whole runs.** The router runs the full selector and letter for one route, with one retry for the selector and, in owner mode, up to two rewrites for the letter, and reads the result before it tries the next. A validator failure is only known after those, so a router that saw single calls could not fall through on it.
3. **When a route falls through.** On an outage (a network error, an HTTP 5xx or a timeout), a quota refusal (an HTTP 429 or a quota message), a validator failure after the last try, a missing key, or any other refused call. A 401 or 403 falls through and is recorded as refused. A model route does not start when less than the policy's floor is left of its time budget. A policy can list validator codes that stop the run instead of falling through. None are listed yet, because the validators flag no posting injection today.
4. **The template is always last.** A policy that does not end with the template, names an unknown provider, has no routes or repeats one is refused when it loads, with a plain message. Past the monthly spend cap, the visitor letter also goes to the template. The cap does not exist yet.
5. **Policy as config.** The policies live in `web/tailor-eval/routes.json`. `public` tries Workers AI, then Gemini, then the template. `owner` holds an order I set after the comparison. The order in the file today is a placeholder, and so are the floor and the route timeout.
6. **The public policy refuses any paid route.** A `public` policy that names `paid` or `claude` is refused on load.
7. **Workers AI first on the public site.** An open weight model on Cloudflare Workers AI runs at the edge at $0 with no org dependency. On the site it will be called through the Pages AI binding. The evaluation calls it over the REST API, and its default model is `@cf/meta/llama-3.3-70b-instruct-fp8-fast`.
8. **Agentforce stays a possible route.** It needs the org, so the evaluation has no adapter for it, and a policy that names it is refused on load for now. It is evaluated in the second phase, with the org.
9. **Topic routing only if the evaluation supports it.** Sending Salesforce postings to Agentforce and other postings to Workers AI is an idea, not a plan. It goes on only if Agentforce scores higher on Salesforce postings. If it is built, the posting is classified in code, never by a model. `orderRoutes` in the router is where it would plug in, and today it returns the policy order as written.
10. **A native Claude adapter for my comparison only.** It calls the Anthropic SDK with server side fallbacks on and no SDK retries, so the router decides what follows a failure, and it throws on a refusal so the router falls through. It bills per call, so only owner runs can use it.

## The visitor letter

Asked for a whole letter, a model kept adding claims no record holds. I read 14 letters written with strict instructions, and each one had at least one. More thinking time did not fix it. So a visitor's letter is built from sentences, in `web/functions/_lib/tailor/sourced-letter.js`.

- **Each sentence names one source.** That is one record, the posting, or nothing for a courtesy such as thanks. The model returns the sentences as JSON.
- **Code checks each sentence against its one source.** It refuses a name or a number the record does not hold, a sentence that is mostly about something else, a bigger part in the work than the record states, "I" with something the record says a system does, a purpose told as a result, and a project or past job that is not named. A sentence about the posting may say nothing about me, and a courtesy may state no fact.
- **A second short model call checks what the code let through.** It sees each sentence with its record and says whether the record supports all of it. An answer that cannot be read accepts nothing.
- **A refused sentence is left out.** An ending that guesses what the work led to is cut off, and the rest of the sentence stays. The record's own words stand in only where a paragraph would hold no fact. There is no rewrite, so the letter takes two calls. In the evaluation kit an answer that cannot be read twice gives a letter made of the records' own words. On the site there is no second try, because the visitor is waiting, and the template letter is served.

The first version on the live site read like a list. In 15 test letters, 170 of the 187 sentences the model wrote about me were close copies of a record, because the prompt asked for one fact in each sentence and the code allowed few other words. On 2026-12-29 I changed three things. Each paragraph now makes one point that joins what the job needs to how I did it. A project's problem, my part and my decision are in its record, so the model can say what the work was for. And the model may use its own words, with the second call judging the meaning.

The next letter I tried, for a DevOps job, left out GlassOps, the project closest to it. The same day I changed what the model gets. A project's tag matches are divided by the square root of its number of tags, so a project about one thing the job needs comes before one that touches many. A letter only gets the bullets of my current job that fit the posting, and never one about a product the posting does not name. The prompt points at the closest project. A project paragraph that gives no reason gets my own sentences about the problem from the record, and an ending such as "for better insight" is cut off.

The price is length. A letter with many refused sentences is shorter, so a visitor's letter may run from 200 words. Code compares the beginnings of words, so a sentence can still bend a meaning, and the second call is there for that. Owner mode keeps the whole letter with its [VERIFY] markers, because I read those before I send them.

## The template

The template is a JS port of `LocalTemplateService` in `web/functions/_lib/tailor/template.js`. It is pure code with no org call and no network, so a Pages Function can import it. It started as a straight port and now meets the same letter rules as a model letter: five paragraphs, 250 to 400 words (150 to 400 on thin evidence), the current employer named, and every number and product or tool name grounded in the selected evidence.

- It opens with the role and the current employer, writes three evidence paragraphs that start from the highest ranked requirements with evidence, strong matches first, and closes with a sentence that says no model wrote it.
- With fewer than three evidenced requirements it keeps five paragraphs and the validator warns. A gap is never claimed.
- Length comes from real evidence first. Each paragraph quotes up to two selected bullets or projects, and no item appears twice. Skills are listed in one sentence and never quoted as sentences. Only when the evidence runs out does it add sentences from a short neutral set of five, each at most once, which make no claim about me.
- A sentence that could carry a name or a number, such as the year I started on Salesforce, goes in only when the grounding check passes it.
- **Done in December 2026:** the snapshot sends each project's business value, solution and story lines, and the template quotes them. Before that a project item carried its name only. On the sample snapshot the visitor sees no project, so the template letter there has 216 to 226 words and passes on the thin evidence minimum.

## The trace

Every run records which route answered and one step per route tried: the route, its model, its outcome class, a short fixed reason, its wait and its validator codes. The trace never holds posting text, letter text, a key or a provider's error message. "Show your work" will name the provider that answered.

## Consequences

- Once this reaches the site, a public letter can be written with no call to the org, and the template is the last route when every model fails.
- Changing the order is a config edit. Adding a provider is one adapter in the same shape.
- A validator failure costs a whole selector and letter before the next route starts, so a slow first route leaves less time for the rest. The 115 second budget, the floor and the route timeout bound that.
- Until the site moves to the router there are two templates, the Apex one for the rollback site and the API and the JS one here, which the live site uses.
- With no keys set, every model route is skipped as a missing key and the run reaches the template.

## Alternatives considered

| Option                                    | Why not                                                                           |
| :---------------------------------------- | :-------------------------------------------------------------------------------- |
| Keep the Apex chain as the only path      | Every letter needs the org, and the order is code.                                |
| A router that wraps each provider call    | It cannot fall through on a letter that fails the validators after its rewrites.  |
| Route by posting topic from the start     | Nothing shows yet that Agentforce writes better Salesforce letters.               |
| A paid model on the public site           | It breaks the $0 rule.                                                            |
| A template that may fail the letter rules | A visitor would get a letter that breaks the rules every model letter is held to. |

## Related

- [ADR-015](015-strategy-pattern-for-generative-ai.md) is the provider chain the live site calls for each model step.
- [ADR-041](041-headless-static-front-end-on-cloudflare-pages.md) is the static front end and the Pages Functions the router would run in.
- [ADR-009](009-granular-resume-data-model.md) is the data model behind the snapshot the selector and the template read.
