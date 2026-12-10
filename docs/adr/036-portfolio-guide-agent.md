# ADR-036: The Portfolio Guide Agent, in Source and Live Behind the Ask Bubble

## Status

- **Decision:** Accepted
- **Build:** [Live](../../packages/portfolio-site/main/default/bots/Portfolio_Guide_Agent), also [the Ask function](../../web/functions/ask/index.js) and [its switch](../../web/wrangler.toml) (SPAP-143, SPAP-159). The agent is in source and has been active in production since 2026-12-09, when I activated it. It is reached only through the Agent API, from the site's `/ask` edge function behind the Ask bubble's switch, `FEATURE_ASK`, which reads `live`.

Accepted (2026-10-27). Checked against the merged metadata: the bot, the planner bundle, the topics and functions, `PortfolioAgentCareer`, `PortfolioAgentProjects`, `PortfolioAgentCredentials`, `PortfolioAgentText` and the `Portfolio_Guide_Agent_Actions` permission set.

## Context

A January prototype of `Portfolio_Guide_Agent` lived only in the production org. It held six topics, one of which told the agent to give `Owner_Email__c`, and its action ran `PortfolioAgentService`, which only the admin profile could run, so the agent user could not have used it. None of it was in source, so none of it could be reviewed, tested or deployed with the rest of the site.

## Decision

**Put a rebuilt agent in source, read only, and ship it to production inactive at my word.**

- **Shape.** A classic Bot (`Portfolio_Guide_Agent`, agent type `EinsteinServiceAgent`) with a `GenAiPlannerBundle` using the ReAct planner. No agent user is named in source (`botUser` is absent), so I assign one in Setup.
- **Five topics.** About Ryan, Career and Experience, Projects and Case Studies, Skills and Certifications, and Contacting Ryan. About Ryan takes open questions such as "Tell me about Ryan" and reads the career and the skills and certifications records. Contacting Ryan has no action. It points the visitor to the site's contact page and gives no email or phone. Every topic and the bot's role say that Ryan, he and him always mean me, so the agent never asks which Ryan. The first release had four topics, and a general question matched none of them, so the model answered on its own and asked which Ryan (SPAP-163).
- **Three read only invocable actions.** `PortfolioAgentCareer`, `PortfolioAgentProjects` and `PortfolioAgentCredentials`. Each reads only through `QueryDefinitions` (five `Query_Definition__mdt` records equal to their code defaults, ADR-033) in system mode and returns JSON the agent reads. `PortfolioAgentText.clean` removes email and phone shapes from every text, no Contact is read, and no client name is returned.
- **The January topics are replaced.** The six prototype topics, including the one that told the agent to give `Owner_Email__c`, are replaced by the planner's topics. The two January prompt templates (`Portfolio_Architect_Response`, `Contact_Record_Summary`) stay out of source and are not used. I deactivate them in Setup.
- **API 65.0.** The agent metadata types need API version 65.0 (at 64.0 the topics fail with "sortOrder not valid in version 64.0"), so `sourceApiVersion` in `sfdx-project.json` is now 65.0. The whole project deployed at 65.0 to a scratch org.
- **A permission set for the actions.** `Portfolio_Guide_Agent_Actions` grants class access to the three actions and nothing else, because the actions read in system mode and need no object access. I assign it to the agent's user.
- **Shipped inactive, then activated.** The agent deployed to production with the rest of the metadata and stayed inactive until I activated it in Agentforce Builder on 2026-12-09. No page embeds a Salesforce chat and no Messaging channel or deployment is built.
- **Channel.** The Agent API, called from a Cloudflare edge function with the client credentials flow of an External Client App that runs as the site's edge user, as its own app. The session starts with `bypassUser` true, so the agent runs as its own agent user, not the caller (`web/functions/_lib/ask/agent-api.js`).
- **The Ask bubble.** A round Ask button fixed to the bottom right corner of every page, at every screen size, that takes no space in the page. `lwc/portfolioThemeLayout` places `c-ask-bubble` once. It renders nothing until `GET /ask` says on, and nothing on the Salesforce site. It opens a modal chat whose intro says answers come from an AI agent that reads my portfolio data. An empty chat offers four common questions as pills that send the question when clicked. `/ask` checks Turnstile before a chat starts, takes each question from a per visitor and a site wide daily cap in a Cloudflare database, holds a turn limit per chat and one message at a time per chat, removes anything shaped like an email or phone number from replies, and falls back to one sentence pointing to the contact page when a cap is reached, Turnstile fails or the agent is down. The visitor is a daily SHA-256 of a salt, the UTC day and the IP, never the raw IP. The agent session Id never leaves the edge. The switch is `FEATURE_ASK`, a line in `web/wrangler.toml` that reads `live`. Ask is on only when it reads `live` on a production host, and a missing line reads as off.

## Alternatives considered

| Option                                         | Why not                                                                             |
| :--------------------------------------------- | :---------------------------------------------------------------------------------- |
| Leave the prototype in the production org only | It could not be reviewed or tested, and it carried an instruction to give my email. |
| Keep `PortfolioAgentService` as the one action | It is a single wide read, and only the admin profile could run it.                  |
| Give the agent a Contact record snapshot       | A snapshot hands the model every Contact field, email and phone included.           |

## Implications

- **A release turns the agent off and on.** A topic or action reaches the agent only through its planner bundle. A release that changes the agent deploys the bot, the planner bundle, its topics and its actions together, and that deploy, and even its check only validation, fails while the agent is active ("Can't edit an active bot version"). So a release turns the agent off, deploys, restores the agent user and turns it back on, with the agent off for about 17 to 25 seconds in my scratch org. A topic deployed on its own lands as a separate topic that the agent never uses. `scripts/release-agent.js` runs those steps. The production deploy runs it after a verified deploy, when any of the agent's four folders changed since the agent's own tag. The production agent has been active since 2026-12-09, and as of that day no release has run those steps against it while active.
- **Deploying the bot from source clears its agent user.** Source names no user, so after such a deploy the agent cannot be activated until the user is set again. Production's agent user was cleared this way.
- **Replies copy the records.** The topics tell the agent to copy highlights and business value word for word. Before release I compared the agent's replies with the records in a scratch org, and its highlights and business value matched them word for word.
- **The External Client App is not in source.** Its metadata needs a contact email, the run as username and org specific OAuth keys, so it stays out of source, as the Portfolio API app does ([ADR-027](027-platform-native-api-authentication.md)).
- **Tested in a scratch org, and once in production.** `sf agent test run` of four cases (12 of 12 topic, action and output checks) passed on 2026-10-27. Each topic routed to its action, and the contact question gave no email or phone. On 2026-12-07 the suite passed 15 of 15 Testing Center checks and five questions through the Agent API were answered from the records with no email or phone. The suite has not run in production. On 2026-12-09, after I activated the agent, one conversation through the Agent API passed in production: the External Client App's token, a session, a certifications question answered with the seven current certifications in the records, and a clean end.
- **What production has not shown yet.** I activated the agent with its agent user, and the certifications action ran as that user. As of 2026-12-09 the other two actions, the contact topic, the daily caps and the bubble on the live site are not checked in production.
- **The records are the source of truth.** An answer can only repeat what the records hold. The topics forbid adding benefits the records do not state.
- **Related decisions.** [ADR-033](033-queries-in-custom-metadata.md) governs the reads. [ADR-015](015-strategy-pattern-for-generative-ai.md) covers the separate Prompt Builder template the cover letters use.
