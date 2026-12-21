/**
 * @description       : The Related decisions and Alternatives considered for each story page, one
 *                      entry per story key. A service module with no template, read by
 *                      c/storyDecisions. Every related entry names a record in docs/adr. An entry
 *                      with onDocs true opens in the docs viewer at /docs?doc=adr-NNN, which
 *                      works only for the decision records that have a Source_File record, and
 *                      any other entry carries its file name and opens on GitHub. The
 *                      alternatives are grouped by the decision they answer. A group is a
 *                      question, a line saying what I chose and the options I weighed against it,
 *                      each a one line option and a short reason. A story may add a lead line
 *                      above its groups. A story may give a related entry a one sentence
 *                      business outcome in its outcomes map, keyed by the decision number, with
 *                      its own opening word in outcomeLeads, so the sentence shows on that page
 *                      only. The text is mine to edit before release.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 11/20/2026
 **/

const SCHEMA = {
  adr: "029",
  title:
    "Schema Visualizer Scope, Discovery and Caching Without Platform Cache",
  note: "How the data model on this page is found in the org at each build, so the diagram cannot drift from it.",
  onDocs: true
};

const MOBILE_SVG = {
  adr: "020",
  title: "Mobile Performance: Static SVG Fallback Strategy",
  note: "Why a phone sees the list of objects and relationships first, and the graph engine never loads there.",
  onDocs: true
};

const GRAPHQL = {
  adr: "021",
  title: "Native GraphQL (Door 1) vs. Apex REST for UI",
  note: "How the gallery of process maps and dashboards reads its project records. Door 1 is my name for the live design that runs inside Salesforce itself, and this record compares its built in GraphQL with Apex REST.",
  onDocs: true
};

const MATRIX = {
  adr: "030",
  title: "Decision Matrix as Custom Metadata",
  note: "How the matrix on this page stores its options, criteria and scores, and why the totals are worked out in the browser.",
  onDocs: true
};

const JIRA = {
  adr: "008",
  title: "Jira Integration vs. Agile Accelerator",
  note: "Why the roadmap on the Delivery page reads Jira directly.",
  onDocs: true
};

const GITHUB_CACHE = {
  adr: "007",
  title: "GitHub API Server-Side Caching",
  note: "How the recent commits and the roadmap are cached and kept fresh.",
  onDocs: true
};

const GOVERNANCE = {
  adr: "019",
  title: "Executable Governance: Platform Events for Documentation Logic",
  note: "Why the checklist on this page reacts to the pipeline's own events.",
  onDocs: true
};

const GOVERNANCE_EVIDENCE = {
  adr: "045",
  title: "The Governance Evidence Model",
  note: "What each deploy stores, why drills are kept apart from the count, and why the page claims no certification.",
  onDocs: true
};

const JWT = {
  adr: "006",
  title: "JWT Bearer Flow for CI/CD",
  note: "How GitHub Actions signs in to the org to deploy, with no login prompt and no password to rotate.",
  onDocs: true
};

const GLASSOPS = {
  adr: "044",
  title: "GlassOps Makes the Production Deploy",
  note: "Why a merge to main waits for my approval, and how GlassOps records that the change was allowed.",
  onDocs: true
};

const TOKEN_VENDING = {
  adr: "028",
  title: "Evaluator Access via Token Vending",
  note: "How a visitor gets a short lived API token, and the audit row, rate limit and daily cap behind each one.",
  onDocs: true
};

const STATIC_FRONT_END = {
  adr: "041",
  title: "Headless Static Front End on Cloudflare Pages",
  note: "Why the public pages moved off Experience Cloud to static pages, with Salesforce still the system of record.",
  onDocs: true
};

export const STORIES = Object.freeze({
  "business-architecture": {
    related: [SCHEMA, MOBILE_SVG, GRAPHQL],
    decisions: [
      {
        key: "routing",
        question: "How should each partner request reach a team?",
        chose:
          "By the employer's industry. The case records the service the partner asked for, and the industry decides the queue.",
        alternatives: [
          {
            option: "Route by the service the partner asks for.",
            why: "It is the usual answer when each department owns a service. Here the departments offer much the same services, a job posting, a career event or training, each to the employers in its own industries. Each team owns every relationship with the employers in its industries, so the case records the service and the industry decides the queue."
          }
        ]
      },
      {
        key: "record",
        question: "What should hold a partner request?",
        chose:
          "The standard Case object, with the queues, assignment rules, email handling and service tools it already has.",
        alternatives: [
          {
            option: "Build one custom partner request object in place of Case.",
            why: "A single object would be simple to explain. It would lose the queues, assignment rules, email handling and service tools that Case already gives, so I kept Case."
          }
        ]
      },
      {
        key: "money",
        question: "Where should a request for money live?",
        chose:
          "On an opportunity. A monetary request, such as a partner investment or corporate training, is converted to an opportunity and the case closes.",
        alternatives: [
          {
            option: "Keep money requests on the case to the end.",
            why: "One record for every request would be simpler. It would lose opportunity stages, pipeline reporting and contract creation, and leadership had no shared investment numbers, which live naturally in the pipeline."
          }
        ]
      }
    ]
  },
  "nonprofit-solutions": {
    related: [MATRIX],
    outcomes: {
      "030":
        "Moving a weight makes no server call, and the matrix needs no data load and uses no data storage."
    },
    outcomeLeads: { "030": "What it means:" },
    decisions: [
      {
        key: "platform",
        question: "Which platform should the nonprofit run on?",
        chose:
          "NPSP, the Nonprofit Success Pack, with PMM, the Program Management Module, on the ten donated licences. The licence cost and the lack of anyone to look after Salesforce decided it, as the matrix above shows.",
        alternatives: [
          {
            option: "Choose Education Cloud.",
            why: "It has standard assessment and employment objects, but its academic model is built for credit bearing study and is heavier than adult literacy cohorts. It needs a paid licence that Power of Us does not cover and has no volunteer objects, so it scored 152 of 330."
          },
          {
            option: "Choose Nonprofit Cloud.",
            why: "It has native programs, volunteers and outcome management, and it is where Salesforce is investing. Person Accounts, its setup prerequisites and a newer product leave more to keep running when nobody on staff looks after Salesforce, so it scored 260 against 268."
          }
        ]
      },
      {
        key: "learner",
        question: "How should each learner be stored?",
        chose:
          "As a Contact in a Household Account, the NPSP default, with staff keeping the household model they know.",
        alternatives: [
          {
            option: "Store each learner as a Person Account.",
            why: "Nonprofit Cloud and Education Cloud lean on Person Accounts. They would be a change from the household model staff already know, and part of the setup that leaves more to keep running."
          }
        ]
      },
      {
        key: "outreach",
        question: "How should outreach follow ups be recorded?",
        chose:
          "As standard Tasks on the activity timeline, with no object of their own.",
        alternatives: [
          {
            option: "Build a custom outreach object.",
            why: "A custom object is one more thing to keep running, and nobody on staff is assigned to look after Salesforce. Tasks give follow ups and operational actions a place on the timeline without it."
          }
        ]
      },
      {
        key: "outcomes",
        question: "How should assessment and employment outcomes be recorded?",
        chose:
          "In small custom objects on the learner's Contact, because the program packages have no outcome objects.",
        alternatives: [
          {
            option:
              "Use the native outcome features of Nonprofit Cloud instead.",
            why: "They are native there, but they come with Person Accounts and a larger platform to keep running. If the client assigns someone to own Salesforce, I would revisit whether those native features can replace the custom objects."
          }
        ]
      }
    ]
  },
  delivery: {
    lead: "The first two decisions are about the roadmap and the checklist on this page. The last two are about the front end, which ADR-041, the architecture decision record linked below, explains in full.",
    related: [JIRA, GITHUB_CACHE, GOVERNANCE, JWT, GLASSOPS, STATIC_FRONT_END],
    outcomes: {
      "007":
        "A failed refresh inserts nothing, so the last good row stays, and an outage never empties the page.",
      "019":
        'Each item comes from evidence, never from code, and an item with no data shows "No signal yet", never a tick.',
      "041":
        "In Lighthouse lab runs on the live site, mobile LCP (largest contentful paint, the time until the main content is on screen) route medians were 2.22 to 2.92 s for the static pages (Lighthouse 12.6.1, 2026-11-12) against 7.57 to 10.62 s for the Experience Cloud site (Lighthouse 11.4.0, 2026-10-29). In plain terms, the static pages show their content about three times faster on a phone. The tool versions differ and Google Analytics ran only in the older run, so the comparison is of the same kind and not exact."
    },
    outcomeLeads: {
      "007": "What it prevents:",
      "019": "What it prevents:",
      "041": "What it bought:"
    },
    decisions: [
      {
        key: "roadmap",
        question: "Where should the roadmap on this site come from?",
        chose:
          "Straight from Jira, through a Named Credential (a stored sign in to another system), with the result cached in the org.",
        alternatives: [
          {
            option: "Use Agile Accelerator.",
            why: "It is a Salesforce app for tracking agile work, so the roadmap could have lived inside the org. I read Jira directly because I wanted to show the sign in and the data handling a real integration needs."
          }
        ]
      },
      {
        key: "checklist",
        question: "How should the checklist on this page stay current?",
        chose:
          "The page reads the pipeline's recorded events when it is viewed and again when the tab is shown. Nothing stays connected.",
        alternatives: [
          {
            option:
              "Subscribe to the pipeline's events in the visitor's browser.",
            why: "Salesforce lists the streaming component for that as unsupported on its Lightning Web Runtime sites. Each subscribed browser would also use one of the org's 20 concurrent streaming clients, which a public site would exhaust."
          }
        ]
      },
      {
        key: "front-end",
        question: "Where should the public front end run?",
        chose:
          "On static pages served from Cloudflare Pages and built from my org, with Salesforce still the system of record. The same components compile for both hosts.",
        alternatives: [
          {
            option: "Stay on the Experience Cloud site.",
            why: "It was the least change, and the Salesforce site kept working. It left the licensing question open and held mobile LCP at 7.57 to 10.62 s, and every change I measured moved it by less than the run to run spread."
          },
          {
            option:
              "Switch on server side rendering for the Experience Cloud site.",
            why: "Salesforce offered it as the Experience Delivery beta, which would have kept everything in one place. That beta is discontinued as of Winter '27, so there was no mode to switch on, and it would have kept the site inside the Developer Edition org."
          },
          {
            option: "Rewrite the front end in React, Astro or similar.",
            why: "A rewrite would have been the cleaner road to a fast static site. It would give two copies of every component, and the View source tab, the tests and the docs would describe code that no longer runs."
          }
        ]
      },
      {
        key: "prerender",
        question: "Should the static pages be prerendered at build time?",
        chose:
          "No. I built prerendering, measured it and left it switched off.",
        alternatives: [
          {
            option: "Prerender every page at build time.",
            why: "It would let a crawler or a link preview read every section, and I built it. It raised mobile LCP by 541 to 876 ms across the six audited routes, over my limit of 200 ms, so it stays switched off."
          }
        ]
      }
    ]
  },
  glassops: {
    related: [GLASSOPS, JWT],
    decisions: [
      {
        key: "build",
        question: "Should I build my own release pipeline for Salesforce?",
        chose:
          "Yes. GlassOps plans a change, checks it against policy and deploys only under a signed record, all in one open source tool.",
        alternatives: [
          {
            option: "Keep the pipeline I already had.",
            why: "Workflow steps calling the Salesforce CLI worked. But every rule was hand built in a workflow file, tied to one CI system and mine alone to maintain."
          },
          {
            option: "Buy a commercial Salesforce DevOps platform.",
            why: "These platforms are stronger than GlassOps at deployment intelligence, data deployments and release orchestration, and they are the right call for many teams. I wanted the policy to be mine, in the open and independent of whatever runs the deploy, in a plan, check and apply model, and I did not find a Salesforce tool that works that way."
          },
          {
            option: "Adopt an existing open source Salesforce CI toolkit.",
            why: "It automates deployment well but has no governance layer. I kept my own so the policy decision and the deploy run in one tool with nothing else to install."
          }
        ]
      },
      {
        key: "language",
        question: "What should GlassOps be written in?",
        chose:
          "Go. The reasons are under Why I wrote it in Go, in the Approach section above.",
        alternatives: [
          {
            option: "Keep the first version, a TypeScript GitHub Action.",
            why: "It worked as an action, but it ran only inside GitHub Actions. Go gives one binary for any platform with no runtime to install, which keeps the tool independent of any one CI system."
          }
        ]
      },
      {
        key: "gate",
        question:
          "Should GlassOps decide the production deploy, or only watch it?",
        chose:
          "It decides. A merge to main waits for my approval, and the deploy refuses to run without a signed permit for that exact change.",
        alternatives: [
          {
            option: "Keep the shadow gate.",
            why: "It proves the gate works but decides nothing. The deploy would still not depend on it."
          },
          {
            option: "Gate in the pull request only.",
            why: "The pull request already validates check only against production. It cannot cover the state of production at merge time, and it leaves no permit for the deploy."
          },
          {
            option: "Branch protection with a second reviewer.",
            why: "There is no second person on this project. It would only be a click that meant nothing."
          }
        ]
      }
    ]
  },
  governance: {
    related: [
      GOVERNANCE_EVIDENCE,
      GLASSOPS,
      GOVERNANCE,
      STATIC_FRONT_END,
      TOKEN_VENDING
    ],
    decisions: [
      {
        key: "evidence",
        question:
          "How should this page prove that production change is controlled?",
        chose:
          "With a record the pipeline writes itself. Each deploy links the run that can be checked, and the drills the gate denied are shown beside the passes.",
        alternatives: [
          {
            option: "Claim a certification or a framework mapping.",
            why: "A badge would read well and prove little. I hold no audit report, so the page names what an auditor would test and links the record that shows it, and leaves the judgement to the reader."
          },
          {
            option: "Write the deploy history by hand.",
            why: "A page I typed would only prove that I can type. Every row here is written by the pipeline when a run finishes, and it links the run on GitHub that can be checked."
          },
          {
            option: "Show the CI log as the evidence.",
            why: "A log shows that steps ran. It does not name the approver, and it ages out. Since November 21, 2026, the approver and the checks are stored in the org with the permit, so they stay with the deploy."
          },
          {
            option: "Show only the deploys that passed.",
            why: "A control is shown by what it blocks. The page lists the drills the gate denied as well, each with the rule that failed, and keeps them apart from the deploy count."
          }
        ]
      }
    ]
  }
});
