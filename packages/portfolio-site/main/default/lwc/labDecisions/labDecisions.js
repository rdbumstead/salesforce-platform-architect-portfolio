/**
 * @description       : The alternatives behind the API Lab and the AI Lab, shown under the lab.
 *                      Each decision is named as a question, says what I chose, then lists what I
 *                      weighed against it and why not. The lab attribute picks the set, "api" or
 *                      "ai". Every option here comes from the decision record named in the
 *                      source line, and none is written for this page. The lists are code, so a
 *                      record change means a change here.
 * @author            : Ryan Bumstead
 * @githubRepo        : https://github.com/rdbumstead
 * @portfolio         : https://ryanbumstead.com
 * @trailhead         : https://www.salesforce.com/trailblazer/rbumstead
 * @Created           : 12/11/2026
 **/
import { LightningElement, api } from "lwc";

export const HEADING = "Alternatives considered";

export const DECISIONS = Object.freeze({
  api: [
    {
      key: "access",
      question: "How should an evaluator get access to the API?",
      chose:
        "I chose a token vending endpoint. An evaluator asks for a short lived token, and the secret never leaves the org.",
      source: "ADR-028",
      options: [
        {
          name: "No external access, with the API Lab on the site only",
          why: "It loses the verify it yourself with curl evidence. The README already promises it."
        },
        {
          name: "Publish a shared demo secret",
          why: "A published secret is a defect, not a demo."
        },
        {
          name: "Manual credential requests by email",
          why: "They are unobservable, they do not scale, and they demonstrate nothing about the platform."
        },
        {
          name: "One External Client App per evaluator",
          why: "It is manual Setup work for each reviewer and cannot be automated from Apex."
        },
        {
          name: "Self registration as an Experience Cloud user",
          why: "It is heavier than the problem needs, it requires a login screen, and a curl user still gets no Bearer token without a browser flow."
        }
      ]
    },
    {
      key: "version",
      question: "How should the API version be chosen?",
      chose: "I chose the X-API-Version request header.",
      source: "ADR-026",
      options: [
        {
          name: "The version in the URL path, such as /v1/profile",
          why: "It ties the resource identity, the URL, to the representation version, the schema. The header gives cleaner URLs and easier routing in a later AWS Lambda layer."
        }
      ]
    }
  ],
  ai: [
    {
      key: "providers",
      question:
        "How should the site write a cover letter and still answer when a provider fails?",
      chose:
        "I chose one interface with Agentforce first, Gemini second and a local template last.",
      source: "ADR-015",
      options: [
        {
          name: "One AI provider with no fallback",
          why: "A provider outage would show the visitor an error instead of a letter."
        },
        {
          name: "Gemma 4 31B as the Gemini model, which was my first choice",
          why: "It always reasons before it answers. A trivial prompt took 28.7 seconds, and a full cover letter prompt did not finish inside the 60 second callout timeout, so every live letter fell back to the template. A different Gemini model answered one grounded letter in about 11 seconds."
        },
        {
          name: "The page calling the API through the Portfolio_API Named Credential for Gemini",
          why: "A request that arrives as a callout from the same org may not call out again, so every live letter failed with a callout loop error and came from the local template. The page now dispatches in process from Gemini on."
        }
      ]
    },
    {
      key: "proxy",
      question: "Should an edge proxy sit in front of the AI calls?",
      chose:
        "I deferred it and kept the calls in Apex, with the fallback chain above.",
      source: "ADR-016",
      options: [
        {
          name: "Build the Worker proxy now, in front of the AI calls",
          why: "It would add a second system to run before traffic needs it. The Apex fallback chain already answers when a provider fails."
        }
      ]
    }
  ]
});

export default class LabDecisions extends LightningElement {
  @api lab = "api";

  get heading() {
    return HEADING;
  }

  get decisions() {
    const set = DECISIONS[String(this.lab).toLowerCase()] || [];
    return set.map((decision) => ({
      ...decision,
      sourceLabel: `Record: ${decision.source}`,
      options: decision.options.map((option, index) => ({
        ...option,
        // The full stop and the space after it live in the text itself. Two spans on separate
        // lines in a template run together, because the compiler drops the space between tags.
        label: `${option.name}. `,
        key: `${decision.key}-${index}`
      }))
    }));
  }

  get hasDecisions() {
    return this.decisions.length > 0;
  }
}
