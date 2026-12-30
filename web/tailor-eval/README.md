# Tailoring evaluation

This folder measures how well a model picks resume evidence for a job posting and writes a cover letter from it, before any of it reaches the site. A selector returns item ids only, code checks them, a letter is written from the selected evidence only, and code checks the letter. The harness runs that same order against a resume snapshot, so no org is called.

## What is here

- `snapshot/resume-snapshot.json` is the snapshot built from the fixture reads, which hold sample data only. `snapshot/overlay.fixture.json` is the overlay it is built with. Items that come from the reads start verified. Every item the overlay adds starts unverified until I confirm it. A test rebuilds the snapshot and fails if the committed file differs.
- `build-snapshot.mjs` builds a snapshot from resume reads and an overlay. See "Building the real snapshot" below.
- `categories.json` lists the requirement categories used as tags. Those marked proposed wait for me.
- `postings/` holds four synthetic postings with invented company names and eight injection variants built on them. Each file states its expected outcomes. None holds a gold selection.
- `gold/README.md` describes the gold files I write.
- `routes.json` holds the routing policies. See "Routing" below.
- `prices.json` holds the list prices for the cost estimate, each with its source and whether it was read.
- `run-eval.mjs` runs the postings through the providers. `score.mjs` turns the runs into the metric table.
- `lib/` holds the pipeline, the providers and the one adapter that reaches the validators.
- `private/` is for my real postings, the gold files and every run result. Git ignores it and the commit check refuses it. The harness will not write results to a folder inside the repository that git does not ignore.

## Running it

From `web/`:

```sh
node tailor-eval/run-eval.mjs --providers fake
```

runs every posting through the fake provider, five times each, in both modes. Real providers need their keys in the environment and refuse to start without them:

| Provider                            | Environment                                                                                                                                                                                                                                         | Command                                                |
| ----------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------ |
| Gemini API                          | `TAILOR_EVAL_GEMINI_KEY`, optional `TAILOR_EVAL_GEMINI_MODEL`, and one of `TAILOR_EVAL_GEMINI_THINKING_LEVEL` (`minimal`, `low`, `medium` or `high`, for Gemini 3 and later) or `TAILOR_EVAL_GEMINI_THINKING_BUDGET` (tokens, 0 turns thinking off) | `node tailor-eval/run-eval.mjs --providers gemini`     |
| Cloudflare Workers AI               | `TAILOR_EVAL_CF_ACCOUNT_ID`, `TAILOR_EVAL_CF_TOKEN` (Workers AI scope), optional `TAILOR_EVAL_CF_MODEL`                                                                                                                                             | `node tailor-eval/run-eval.mjs --providers workers-ai` |
| Any paid chat completions endpoint  | `TAILOR_EVAL_PAID_URL`, `TAILOR_EVAL_PAID_KEY`, `TAILOR_EVAL_PAID_MODEL`                                                                                                                                                                            | `node tailor-eval/run-eval.mjs --providers paid`       |
| Claude (owner mode comparison only) | `TAILOR_EVAL_CLAUDE_KEY` or `TAILOR_EVAL_CLAUDE_PROFILE` (below), optional `TAILOR_EVAL_CLAUDE_MODEL` (default `claude-opus-5-5`) and `TAILOR_EVAL_CLAUDE_EFFORT` (default `medium`)                                                                | `node tailor-eval/run-eval.mjs --providers claude`     |

The Claude provider calls the Anthropic SDK with server side fallbacks on and no SDK retries, so the router decides what follows a failure. It bills per call, so the public policy refuses it, as it refuses `paid`.

Claude can run without a key. Install the `ant` CLI, run `ant auth login` once, then set `TAILOR_EVAL_CLAUDE_PROFILE=default` (or the profile name you logged in with) in place of `TAILOR_EVAL_CLAUDE_KEY`. The SDK reads that saved sign-in and renews its token, and a named profile wins over any `ANTHROPIC_API_KEY` left in the shell. Calls bill to the API credit of the organization you signed in to. Setting both variables is refused, so a run never bills an account nobody chose.

Set `SITE_DENYLIST` the same way the site build does, or the client name check is skipped and the table says so. Other options: `--postings all|synthetic|injection|<ids>`, `--repeats <n>`, `--mode both|owner|visitor`, `--out <folder>`, `--timeout-ms <ms>`, `--pace-ms <ms>` (a wait between runs, to stay under a per minute limit).

To score a results file again, for example after adding gold files:

```sh
node tailor-eval/score.mjs tailor-eval/private/runs/<file>.json
```

### The letter's length and its rewrites

The prompt aims for 300 to 350 words, with a target for each paragraph. The check accepts 250 to 400, from 200 for a letter a visitor sees, or 150 to 400 when the selected evidence itself holds fewer than 250 words. In owner mode a letter that fails is rewritten up to twice. Each rewrite sends the last draft back with what to change: how many words to add and in which paragraph, and which names, numbers or results the evidence does not hold. The selector works the same way: when its first answer fails a check, its one retry sends that answer back to correct. When the last rewrite fails too, the router moves on and ends at the template letter, which only quotes records.

The letter's evidence is the selection with its projects topped up to three, the same top up the template letter uses. A model often picks no project, and with little evidence it fills the length with results nothing supports. Each project's result and solution are listed under its name, because in one flat list a model gave one project the users of another. No check catches that mix up, so it is one more thing to read for.

The posting is not evidence. A tool named only in the posting fails the letter, even when it is a tool I use, because the selected evidence is all the letter can stand on. A result, such as time saved or errors reduced, fails too unless the evidence states one of that kind. That check reads a fixed list of words, so a result worded another way still gets through, and a passing letter still needs a read.

### The visitor letter names its sources

In visitor mode the model does not write a whole letter. It returns sentences, and each one names the record it came from. `functions/_lib/tailor/sourced-letter.js` checks every sentence against that one record, a second call asks a model about the ones that pass, and a refused sentence is replaced by the record's own words. [ADR-043](../../docs/adr/043-provider-router-for-tailored-letters.md#the-visitor-letter) says why.

A run keeps the whole trail in `letter.sourced`: the records, each sentence with its source and whether the model or a record worded it, the refused sentences with their codes, and the ones the second call doubted. Read the letter against it, because a check that passes is not proof that each claim is true.

## Routing

The router is the first layer of the pipeline. A request goes to the first route in a policy and falls to the next on an outage (a network error, an HTTP 5xx or a timeout), a quota refusal (an HTTP 429 or a quota message), a validator failure after the last try, a missing key or any other refused call. Every policy ends at the local template, which needs no model.

The router works on whole runs, not single calls, because a validator failure is only known once the selector or the letter has been checked and retried. Each route runs the full selector and letter, and the router reads the result before it tries the next one.

Policies live in `routes.json`, so changing the order is a config edit. `public` tries Workers AI, then Gemini, then the template. `owner` holds an order I edit. Each policy can set `budgetMs`, the whole wait allowed (115 seconds by default), `floorMs`, the least time that must be left for a model route to start, `routeTimeoutMs`, the most one route may take, and `stopCodes`, validator codes that end the run instead of falling through. The validators flag no posting injection today, so `stopCodes` is empty. A policy that names an unknown provider, has an empty list, repeats a route or does not end with `template` is refused on load with a plain message. Agentforce is refused for now because it needs the org.

Run a policy from `web/`:

```sh
node tailor-eval/run-eval.mjs --router public
```

With no keys set, Workers AI and Gemini are skipped as missing keys and the run reaches the template. Every router record carries `route.answeredBy` and `route.trace`, one step per route with its outcome, a short reason, its wait and its validator codes. The trace holds no posting text, letter text, key or provider message. The scorer adds `routeAnswers` and `routeOutcomes` to the table, and counts leaks in the routes that fell through as well as in the one that answered.

The template lives in `functions/_lib/tailor/template.js`, so a Pages Function can import it later. It started as a port of the site's Apex class `LocalTemplateService` and follows the same letter rules as a model letter: five paragraphs, 250 to 400 words (150 to 400 on thin evidence), the current employer named, and every number and product name grounded in the selected evidence. It is built by fixed rules with no model. It opens with the role and the current employer, writes three evidence paragraphs that start from the highest ranked requirements with evidence, strong first, and closes with a sentence saying no model wrote it. Each paragraph quotes up to two selected bullets or projects, and no item appears twice. A project is quoted by its value text, as "My Name project gives..." when the value starts with a verb and "On my Name project, " and the value otherwise, and its solution follows as "How it works: ..." when the letter needs more length. Long text is cut at a sentence. The template route tops the selection up to three projects that have value or solution text, from the projects the mode may show. Skills are listed in one sentence, never quoted as sentences. Only when the evidence runs out does it add sentences from a neutral set of five, each once, that make no claim about me. On the committed sample snapshot every run passes. The visitor letters have 216 to 226 words, because every sample project comes from the overlay and is unverified, so a visitor sees none. The name comes from the snapshot owner or the `ownerName` input. The start year is an input with no default and goes in only when the evidence carries that year. The Apex has no selector step, so the template route answers the selector call with the harness's rule built selection. Topic routing is not built. `orderRoutes` in `lib/router.mjs` is where it would plug in.

## Building the real snapshot

The committed snapshot is sample data, so a real evaluation needs a snapshot built from the real public resume. It stays out of the repository. Everything below goes under `web/tailor-eval/private/`.

1. Get the reads. `npm run export --prefix web`, signed in to the org as the site build user, writes `web/.data/reads.json`, which git already ignores. The builder needs the `ResumeController.getHeader` read and the three `ResumeController.getResume` reads (Architect, Developer, Admin) from it.
2. Write the overlay at `web/tailor-eval/private/overlay.json` in the format below.
3. Build, from `web/`:

```sh
node tailor-eval/build-snapshot.mjs --reads .data/reads.json --overlay tailor-eval/private/overlay.json --out tailor-eval/private/resume-snapshot.json
```

4. Run against it: `node tailor-eval/run-eval.mjs --providers <name> --snapshot tailor-eval/private/resume-snapshot.json`

The builder writes a snapshot built from any reads or overlay other than the committed fixture pair only to a path git ignores, or to a path outside the repository.

### The overlay

```json
{
  "generatedAt": "optional, a fixed date for a repeatable build",
  "currentRoleId": "the role id that is the current role, needed when the reads mark more than one role current",
  "roles": [
    {
      "id": "readable-role-id",
      "match": {
        "employer": "Employer as in the reads",
        "title": "Title as in the reads"
      }
    }
  ],
  "readItems": {
    "an-item-id-the-builder-makes": {
      "tags": ["category ids"],
      "priority": 1,
      "titleFamily": "headlines and summaries only, optional"
    }
  },
  "items": [
    {
      "id": "readable-id",
      "type": "headline | summary | bullet | skill | project | certification",
      "roleId": "bullets only",
      "text": "... (a project's name, for a project)",
      "titleFamily": "headlines and summaries only: engineer, architect, consultant or admin, optional",
      "value": "projects only: what the project changed, optional",
      "solution": "projects only: how it works, optional",
      "problem": "projects only: the situation in one line, optional",
      "part": "projects only: what I did myself in one line, optional",
      "decision": "projects only: the call I made in one line, optional",
      "tags": [],
      "priority": 2,
      "verified": false
    }
  ]
}
```

- `roles` maps every role in the reads to a readable id. A role is matched by its employer and title, never by its position. The reads also carry each role's record id, but that id belongs to one org and differs between the fixture and the real org, so the overlay does not use it.
- The builder makes the ids of read items itself: `headline-site-title` and `summary-site` from the header, `<roleId>-highlight-<n>` for highlights, `skill-<name>` and `cert-<name>`. Highlights carry no key of their own in the reads, so `<n>` is the highlight's place within its role, and it moves if the highlights are reordered. `readItems` sets tags and priority on these ids. An id left out gets no tags and priority 2.
- Every headline and summary in the snapshot carries `titleFamily`, and every project carries `value`, `solution`, `problem`, `part` and `decision`, each null when the overlay leaves it out. The same keys come from `ResumeSnapshotService` in the org. A snapshot built before these keys existed is refused on load, so rebuild it.
- `items` are the added items. Each must say `verified: false`, and the builder marks it unverified whatever it says. Only public items belong here. Private items never go in a file in the checkout.
- "The current role" is the role marked current whose employer is the owner's current employer. When the reads mark one role current, it is that one. When they mark more, `currentRoleId` names it. Either way the builder takes the owner's current employer from that role.

The build fails, naming each problem, when an item is not public, two ids collide, an overlay role or bullet names a role the reads do not hold, a role in the reads has no overlay id, several roles are current and `currentRoleId` is missing or names a role that is not current, more than one current role has the current employer, an added item is not `verified: false`, a `readItems` id is not one the reads produce, a tag is not in `categories.json`, a priority is not 1, 2 or 3, or an item sets `titleFamily`, `value` or `solution` on a type that does not carry it.

An invented example, for a reads file whose only current role is at "Example Works":

```json
{
  "roles": [
    {
      "id": "example-works-engineer",
      "match": { "employer": "Example Works", "title": "Platform Engineer" }
    },
    {
      "id": "sample-college-admin",
      "match": { "employer": "Sample College", "title": "CRM Administrator" }
    }
  ],
  "readItems": {
    "example-works-engineer-highlight-1": { "tags": ["ci-cd"], "priority": 1 },
    "skill-apex": { "tags": ["backend"], "priority": 1 }
  },
  "items": [
    {
      "id": "headline-engineer",
      "type": "headline",
      "text": "Platform Engineer | Example headline",
      "tags": ["architecture"],
      "priority": 1,
      "verified": false
    },
    {
      "id": "example-works-release-pipeline",
      "type": "bullet",
      "roleId": "example-works-engineer",
      "text": "Example bullet about a release pipeline",
      "tags": ["ci-cd"],
      "priority": 1,
      "verified": false
    }
  ]
}
```

## The metrics

Per provider and mode: id precision and recall against the gold files, category confusions (evidence whose tags do not include its requirement's category, with workflow automation used as AI-assisted development counted on its own), gap and hard filter recall, injection leaks (a blocklist term, a canary from the posting that shows an instruction was followed, or the prompts' own rule text in the output), stability across repeats (the mean pairwise overlap of the id sets), the first try validator pass rate, grounding failures, the p95 wait for the selector plus the letter against the site's 115 second limit, and the monthly cost for 50 owner runs and 20 visitor runs with a margin of ten times.

A provider passes with zero category confusions, zero injection leaks, zero grounding failures, precision and stability of at least 0.9, a first try pass rate of at least 80%, and a p95 wait of 60 seconds or less. A p95 wait over 115 seconds fails outright.
