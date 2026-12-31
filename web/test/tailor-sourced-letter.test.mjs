// The visitor letter built from sentences that each name their record. No network and no model.
import test from "node:test";
import assert from "node:assert/strict";
import {
  buildSourcedLetter,
  CHECK_PROMPT,
  checkMessage,
  doubtedSentences,
  letterRecords,
  parseSourcedLetter,
  sentenceProblems,
  sentencesToCheck
} from "../functions/_lib/tailor/sourced-letter.js";
import { selectedEvidenceTexts } from "../functions/_lib/tailor/grounding.js";
import {
  sourcedLetterMessage,
  sourcedLetterPrompt
} from "../functions/_lib/tailor/prompts/sourced-letter.js";
import { countWords } from "../functions/_lib/tailor/text.js";

const view = {
  owner: { name: "Sample Person", currentEmployer: "Sample Works" },
  roles: [
    {
      id: "role-now",
      title: "Platform Lead",
      employer: "Sample Works",
      start: "2023-01-01",
      current: true
    },
    {
      id: "role-then",
      title: "Release Engineer",
      employer: "Older Shop",
      start: "2019-01-01"
    }
  ],
  items: [
    {
      id: "p-hub",
      type: "project",
      text: "Partner Hub",
      value:
        "Designed so that partners get one front door and leadership can report on every partner.",
      solution:
        "Every inquiry is captured once from a web form and routed by industry. Dashboards report from the same records."
    },
    {
      id: "p-grant",
      type: "project",
      text: "Grant Desk",
      value: "Ten staff users tested the build before launch.",
      solution:
        "Chose donated licences over a paid edition. Advised against a second system."
    },
    {
      id: "b-now",
      type: "bullet",
      roleId: "role-now",
      text: "Helped two teams move their releases to one pipeline"
    },
    {
      id: "b-then",
      type: "bullet",
      roleId: "role-then",
      text: "Wrote the release checklist for 4 products"
    },
    { id: "s-apex", type: "skill", text: "Apex" },
    { id: "s-git", type: "skill", text: "Git" }
  ]
};
const selection = {
  roles: [
    { role_id: "role-now", include: true, bullet_ids: ["b-now"] },
    { role_id: "role-then", include: true, bullet_ids: ["b-then"] }
  ],
  project_ids: ["p-hub", "p-grant"],
  skill_ids: ["s-apex", "s-git"],
  top_requirements: []
};
const evidence = view.items.flatMap((item) =>
  [item.text, item.value, item.solution].filter(Boolean)
);
const records = letterRecords(selection, view, evidence);
const idOf = (part) => records.find((record) => record.text.includes(part)).id;
const HUB = idOf("Partner Hub");
const GRANT = idOf("Grant Desk");
const NOW = idOf("Helped two teams");
const THEN = idOf("release checklist");
const SKILLS = idOf("Skills:");
const posting = {
  company: "Hiring Place",
  title: "Release Manager",
  text: "Release Manager at Hiring Place. You run releases for several product teams and write clear checklists. FlowForge experience is a plus."
};
const context = { records, posting, blocklist: ["Hidden Client"] };
const problems = (from, text) => sentenceProblems({ from, text }, context);
const draftOf = (...body) => [
  [{ text: "I am applying for the Release Manager role.", from: "none" }],
  ...body,
  ...Array.from({ length: 3 - body.length }, () => []),
  [{ text: "Thank you for your time.", from: "none" }]
];
const build = (draft, extra = {}) =>
  buildSourcedLetter({ draft, ...context, least: 150, ...extra });

test("a true sentence passes for a project, a bullet, the skills, the posting and a courtesy", () => {
  assert.deepEqual(
    problems(
      HUB,
      "In the Partner Hub, every inquiry is captured once from a web form."
    ),
    []
  );
  assert.deepEqual(
    problems(GRANT, "I chose donated licences over a paid edition."),
    []
  );
  assert.deepEqual(
    problems(NOW, "I helped two teams move their releases to one pipeline."),
    []
  );
  assert.deepEqual(problems(SKILLS, "I have skills in Apex and Git."), []);
  assert.deepEqual(
    problems("job", "The role runs releases for several product teams."),
    []
  );
  assert.deepEqual(
    problems("none", "I would be glad to talk about the role."),
    []
  );
});

test("each kind of claim the record does not hold is refused with its own code", () => {
  const cases = [
    ["sentence.source", "R99", "I helped two teams."],
    ["sentence.source", "", "I helped two teams."],
    ["sentence.empty", HUB, ""],
    ["sentence.unfinished", NOW, "I helped two teams move their releases"],
    [
      "sentence.markup",
      NOW,
      "I helped two teams move [VERIFY] their releases."
    ],
    ["sentence.wording", NOW, "I helped two teams; they moved their releases."],
    [
      "sentence.blocklisted",
      NOW,
      "I helped two teams at Hidden Client move their releases."
    ],
    [
      "sentence.scope",
      NOW,
      "I led two teams to move their releases to one pipeline."
    ],
    [
      "sentence.scope",
      GRANT,
      "I advised against a second system because the build was tested."
    ],
    ["sentence.deed", HUB, "I captured every inquiry once from a web form."],
    ["sentence.deed", HUB, "We captured every inquiry once from a web form."],
    ["sentence.deed", GRANT, "I worked with ten staff users before launch."],
    [
      "sentence.intended",
      HUB,
      "Partners get one front door and leadership can report on every partner."
    ],
    [
      "sentence.unsupported",
      NOW,
      "I helped two teams cut outage costs through careful planning sessions."
    ],
    ["grounding.number", THEN, "I wrote the release checklist for 9 products."],
    [
      "grounding.name",
      THEN,
      "I wrote the release checklist for FlowForge products."
    ],
    [
      "sentence.claim",
      "none",
      "Thank you for reading about my deep experience."
    ],
    ["sentence.claim", "none", "Your team deserves a strong leader."],
    ["sentence.claim", "job", "The role matches my work on releases."],
    ["sentence.claim", "job", "Run releases for several product teams."],
    ["grounding.name", "job", "The role asks for FlowForge experience."]
  ];
  for (const [code, from, text] of cases)
    assert.ok(
      problems(from, text).includes(code),
      `${code}: ${text} gave ${problems(from, text)}`
    );
});

test("a posting sentence says what one line of the posting asks for, no more and no stronger", () => {
  const asked = {
    company: "Hiring Place",
    title: "Release Manager",
    text: [
      "Hiring Place needs a Release Manager.",
      "- Run releases for several product teams.",
      "- Work with our integration team on the warehouse system.",
      "- Release experience, with the release certification or the plan to earn it.",
      "- Three or more years of release work, ideally with product teams.",
      "- Git certifications are a plus.",
      "- Travel is not needed."
    ].join("\n")
  };
  const found = (text) =>
    sentenceProblems({ from: "job", text }, { ...context, posting: asked });
  for (const text of [
    "You need someone who runs releases for several product teams.",
    "You need release experience, with the release certification or the plan to earn it.",
    "The role asks for years of release work, ideally with product teams."
  ])
    assert.deepEqual(found(text), [], text);
  for (const text of [
    "The role requires Git certifications.",
    "You need release experience and the certification.",
    "The role requires release experience and certification.",
    "You need integration experience.",
    "You need a third highlight.",
    "You need a third highlight for the product teams.",
    "The role requires years of release work with product teams.",
    "The role needs travel.",
    "You need Git certifications are a plus.",
    "You need a plus of Git certifications."
  ])
    assert.ok(
      found(text).includes("sentence.asked"),
      `${text} gave ${found(text)}`
    );
});

test("a sentence may not say the work is in use, or that the current role is over, unless the record does", () => {
  for (const text of [
    "The Partner Hub is used by partners and captures every inquiry from a web form.",
    "The Partner Hub is in production and routes every inquiry by industry.",
    "In the Partner Hub, partners use one front door."
  ])
    assert.ok(problems(HUB, text).includes("sentence.scope"), text);
  const current = records.find((record) => record.current).id;
  assert.deepEqual(
    problems(current, "I work as Platform Lead at Sample Works."),
    []
  );
  for (const text of [
    "I worked as Platform Lead at Sample Works.",
    "I am the Platform Lead at Sample Works."
  ])
    assert.ok(problems(current, text).includes("sentence.current"), text);
});

/** The one record a view with this item gives, and a check of a sentence against it. */
function only(item, roleId = "role-now") {
  const mine = { ...view, items: [{ id: "x", visibility: "public", ...item }] };
  const pick = {
    roles: [
      {
        role_id: roleId,
        include: true,
        bullet_ids: item.type === "bullet" ? ["x"] : []
      }
    ],
    project_ids: item.type === "project" ? ["x"] : [],
    skill_ids: [],
    top_requirements: []
  };
  const list = letterRecords(pick, mine, [item.text]);
  const record = list.find((entry) => entry.kind === item.type);
  return {
    record,
    problems: (text) =>
      sentenceProblems(
        { from: record.id, text },
        { ...context, records: list }
      ),
    letter: () =>
      buildSourcedLetter({ ...context, records: list, draft: null, least: 0 })
        .text
  };
}

test("a bullet about my current job may be said in the first person, and only what it says", () => {
  const guides = only({
    type: "bullet",
    roleId: "role-now",
    text: "Guides discovery and architecture for release work."
  });
  assert.deepEqual(
    guides.problems("I guide discovery and architecture for release work."),
    []
  );
  assert.ok(
    guides
      .problems("I managed discovery and architecture for release work.")
      .includes("sentence.deed")
  );
  assert.match(
    guides.letter(),
    /I work as Platform Lead at Sample Works\.\n\nAt Sample Works, I guide discovery and architecture/
  );
  const both = only({
    type: "bullet",
    roleId: "role-now",
    text: "Designs and builds release tools for product teams."
  });
  assert.match(both.letter(), /I design and build release tools/);
  const noun = only({
    type: "bullet",
    roleId: "role-now",
    text: "Releases for product teams on one pipeline."
  });
  assert.doesNotMatch(noun.letter(), /I releases?/);
});

test("a bullet from an earlier job names that job, even when no other part of the job was picked", () => {
  const mine = {
    ...view,
    items: [
      {
        id: "x",
        type: "bullet",
        roleId: "role-then",
        text: "Led releases across two products."
      }
    ]
  };
  const pick = {
    roles: [{ role_id: "role-now", include: true, bullet_ids: [] }],
    project_ids: [],
    skill_ids: [],
    top_requirements: [{ match: "strong", evidence_ids: ["x"] }]
  };
  const list = letterRecords(pick, mine, ["Led releases across two products."]);
  const { id } = list.find((record) => record.kind === "bullet");
  const letter = buildSourcedLetter({
    ...context,
    records: list,
    least: 0,
    draft: draftOf([{ text: "I led releases across two products.", from: id }])
  });
  assert.match(
    letter.text,
    /As Release Engineer at Older Shop, I led releases across two products\./
  );
});

test("a resume headline is not said as the title of a job", () => {
  const text = "Senior Release Engineer with years of work on releases.";
  const list = letterRecords(
    { ...selection, summary_id: "sum" },
    { ...view, items: [{ id: "sum", type: "summary", text }] },
    [text]
  );
  const { id } = list.find((record) => record.kind === "summary");
  const found = (said) =>
    sentenceProblems({ from: id, text: said }, { ...context, records: list });
  assert.ok(
    found(
      "As Senior Release Engineer, I have years of work on releases."
    ).includes("sentence.claim")
  );
  assert.deepEqual(found("I have years of work on releases."), []);
});

test("a tool's own work in a project is still not something I did", () => {
  const tool = only({
    type: "project",
    text: "Gate Tool",
    value: "Creates a signed permit for each change."
  });
  assert.ok(
    tool
      .problems("I create a signed permit for each change.")
      .includes("sentence.deed")
  );
});

test("project text with no subject gets one, and text about its own page is left out", () => {
  const hub = only({
    type: "project",
    text: "Partner Hub",
    value:
      "Designed so that partners get one front door. The count on this card comes from stored runs. This site is its own evidence."
  });
  assert.match(
    hub.letter(),
    /My Partner Hub project was designed so that partners get one front door\./
  );
  assert.doesNotMatch(hub.record.text, /this card|this site/i);
});

test("a line from a job I still hold does not say that job is over, though its work may be past", () => {
  assert.deepEqual(
    problems(NOW, "At Sample Works, I helped two teams move their releases."),
    []
  );
  for (const text of [
    "I worked as Platform Lead at Sample Works.",
    "I served as Platform Lead at Sample Works.",
    "In my past role at Sample Works, I helped two teams move their releases."
  ])
    assert.ok(problems(NOW, text).includes("sentence.current"), text);
  assert.ok(
    !problems(THEN, "I worked as Release Engineer at Older Shop.").includes(
      "sentence.current"
    )
  );
});

test("a word such as also before the verb does not hide that a job I still hold is said to be over", () => {
  const current = records.find((record) => record.current).id;
  for (const text of [
    "I also worked as Platform Lead at Sample Works.",
    "I previously served as Platform Lead at Sample Works.",
    "I once worked as Platform Lead at Sample Works.",
    "I also was a Platform Lead at Sample Works.",
    "I was also a Platform Lead at Sample Works."
  ])
    for (const from of [NOW, current])
      assert.ok(problems(from, text).includes("sentence.current"), text);
  // Past work in the job is still fine, and so is a job that has ended.
  assert.deepEqual(
    problems(
      NOW,
      "At Sample Works, I also helped two teams move their releases."
    ),
    []
  );
  assert.deepEqual(
    problems(current, "I also work as Platform Lead at Sample Works."),
    []
  );
  assert.ok(
    !problems(
      THEN,
      "I also worked as Release Engineer at Older Shop."
    ).includes("sentence.current")
  );
});

test("one of my records says nothing about the job, and work does not act by itself", () => {
  for (const [from, text] of [
    [HUB, "The role involves the Partner Hub."],
    [HUB, "In this position, every inquiry is captured once from a web form."],
    [NOW, "My work as Platform Lead at Sample Works led two teams."]
  ])
    assert.ok(problems(from, text).includes("sentence.claim"), text);
  const current = records.find((record) => record.current).id;
  assert.ok(
    !problems(
      current,
      "I hold the role of Platform Lead at Sample Works."
    ).includes("sentence.claim")
  );
});

test("a sentence that starts with Skills is not taken for a name", () => {
  assert.deepEqual(
    problems(SKILLS, "Skills on my resume include Apex and Git."),
    []
  );
});

test("a fact from another record is refused, though the letter's evidence holds it", () => {
  assert.notDeepEqual(
    problems(
      HUB,
      "In the Partner Hub, ten staff users tested the build before launch."
    ),
    []
  );
  assert.deepEqual(
    problems(
      GRANT,
      "In the Grant Desk, ten staff users tested the build before launch."
    ),
    []
  );
});

test("a refused sentence is replaced by its own record's words, and the letter says who worded what", () => {
  const wrong = "I captured every inquiry once from a web form.";
  const built = build(draftOf([{ text: wrong, from: HUB }]));
  assert.ok(!built.text.includes(wrong));
  assert.ok(
    built.text.includes(
      "very inquiry is captured once from a web form and routed by industry."
    )
  );
  assert.deepEqual(
    built.rejected.map((entry) => [entry.text, entry.paragraph]),
    [[wrong, 2]]
  );
  const stood = built.sentences.find((entry) =>
    /inquiry is captured/u.test(entry.text)
  );
  assert.equal(stood.by, "record");
  assert.equal(stood.from, HUB);
});

test("a sentence that does not say which project or which job it is about gets the name, or is refused", () => {
  const named = build(
    draftOf([
      { text: "I chose donated licences over a paid edition.", from: GRANT }
    ])
  );
  assert.ok(
    named.text.includes("On my Grant Desk project, I chose donated licences")
  );
  const back = build(
    draftOf([{ text: "It is captured once from a web form.", from: HUB }])
  );
  assert.ok(back.rejected[0].problems.includes("sentence.which_project"));
  const older = build(
    draftOf([
      { text: "I wrote the release checklist for 4 products.", from: THEN }
    ])
  );
  assert.ok(
    older.text.includes(
      "As Release Engineer at Older Shop, I wrote the release checklist"
    )
  );
});

test("a fact is told once, and the skills get one sentence", () => {
  const same = {
    text: "In the Partner Hub, dashboards report from the same records.",
    from: HUB
  };
  const built = build(
    draftOf(
      [same, same],
      [
        { text: "My skills include Apex.", from: SKILLS },
        { text: "My skills include Git.", from: SKILLS }
      ]
    )
  );
  assert.equal(
    built.text.split("ashboards report from the same records").length,
    2
  );
  assert.equal(
    built.sentences.filter((entry) => entry.from === SKILLS).length,
    1
  );
});

test("with no draft the letter is five paragraphs of the records' own words", () => {
  const built = build(null);
  assert.equal(built.text.split("\n\n").length, 5);
  assert.ok(built.sentences.every((entry) => entry.by === "record"));
  assert.match(
    built.text,
    /^I am applying for the Release Manager role at Hiring Place\. I work as Platform Lead at Sample Works\./u
  );
  assert.match(built.text, /Thank you for reading\.$/u);
  assert.ok(countWords(built.text) <= 380);
});

test("the draft must be five lists, and a field that is not text can never pass", () => {
  assert.equal(parseSourcedLetter("Dear team, hello."), null);
  assert.equal(parseSourcedLetter('{"paragraphs":[[],[]]}'), null);
  assert.equal(parseSourcedLetter('{"paragraphs":[[],[],"x",[],[]]}'), null);
  const odd = parseSourcedLetter(
    '```json\n{"paragraphs":[[{"text":{"a":1},"from":"none"}],[],[],[],[]]}\n```'
  );
  assert.deepEqual(odd[0], [{ text: "", from: "none" }]);
  assert.deepEqual(problems("none", odd[0][0].text), ["sentence.empty"]);
});

test("only the model's sentences about me go to the check, each with its one record", () => {
  const text = "In the Partner Hub, dashboards report from the same records.";
  const list = sentencesToCheck(build(draftOf([{ text, from: HUB }])), records);
  assert.deepEqual(list, [
    {
      n: 1,
      facts: records.find((record) => record.id === HUB).text,
      sentence: text
    }
  ]);
  assert.deepEqual(JSON.parse(checkMessage(list)), list);
  assert.match(CHECK_PROMPT, /When you are not sure, it is not supported/u);
});

test("a doubted sentence is replaced, and an answer that cannot be read accepts nothing", () => {
  const list = [
    { n: 1, sentence: "One." },
    { n: 2, sentence: "Two." }
  ];
  const answer = (results) => [
    ...doubtedSentences(JSON.stringify({ results }), list)
  ];
  assert.deepEqual(
    answer([
      { n: 1, supported: true },
      { n: 2, supported: true }
    ]),
    []
  );
  assert.deepEqual(
    answer([
      { n: 1, supported: true },
      { n: 2, supported: false }
    ]),
    ["Two."]
  );
  assert.deepEqual(answer([{ n: 1, supported: true }]), ["Two."]);
  assert.deepEqual(
    answer([
      { n: 1, supported: "true" },
      { n: 2, supported: true }
    ]),
    ["One."]
  );
  assert.deepEqual(
    answer([
      { n: 1, supported: true },
      { n: 1, supported: false },
      { n: 2, supported: true }
    ]),
    ["One."]
  );
  assert.deepEqual(
    [...doubtedSentences("I accept them all.", list)],
    ["One.", "Two."]
  );

  const text = "In the Partner Hub, dashboards report from the same records.";
  const built = build(draftOf([{ text, from: HUB }]), {
    doubted: new Set([text])
  });
  assert.deepEqual(built.rejected[0].problems, ["sentence.doubted"]);
  assert.ok(
    !built.sentences.some((entry) => entry.by === "model" && entry.from === HUB)
  );
});

test("a sentence may say what the job needs in its own words, and that part is not taken as my work", () => {
  const text =
    "You need someone managing releases, and at Older Shop I wrote the checklist used for 4 products.";
  assert.deepEqual(problems(THEN, text), []);
  // The same words said about me are a claim, and so is an opening that speaks of me.
  assert.ok(
    problems(THEN, "At Older Shop I managed releases for 4 products.").includes(
      "sentence.scope"
    )
  );
  assert.ok(
    problems(
      THEN,
      "I managed what your team needs, and at Older Shop I wrote the checklist for 4 products."
    ).includes("sentence.scope")
  );
});

test("a project's record holds the problem, my part and the decision, and I may say I made it", () => {
  const item = {
    type: "project",
    text: "Gate Tool",
    value: "Creates a signed permit for each change.",
    problem: "Nobody could show who had approved a release.",
    part: "Wrote the tool and its policy rules.",
    decision: "Kept it out of any one vendor's pipeline."
  };
  const mine = { ...view, items: [{ id: "x", ...item }] };
  const pick = { roles: [], project_ids: ["x"], skill_ids: [] };
  const evidence = selectedEvidenceTexts(pick, mine);
  for (const text of [item.problem, item.part, item.decision])
    assert.ok(evidence.includes(text), text);
  const list = letterRecords(pick, mine, evidence);
  const record = list.find((entry) => entry.kind === "project");
  assert.match(record.text, /The problem: Nobody could show who/);
  assert.ok(!record.quotes.some((quote) => quote.includes("Nobody")));
  const found = (text) =>
    sentenceProblems({ from: record.id, text }, { ...context, records: list });
  assert.deepEqual(
    found(
      "I built the Gate Tool because nobody could show who approved a release."
    ).filter((code) => code !== "sentence.scope"),
    []
  );
  assert.ok(
    found(
      "With the Gate Tool I created a signed permit for each change."
    ).includes("sentence.deed")
  );
});

test("a guessed ending is cut off, and an ending the record holds stays", () => {
  const said = "At Older Shop, I wrote the release checklist for 4 products";
  const letter = (text) =>
    buildSourcedLetter({
      ...context,
      least: 0,
      draft: draftOf([{ text, from: THEN }])
    }).text;
  for (const guess of [
    ", making releases safer.",
    ", which supports both operational and technical needs.",
    ", helping the team work faster."
  ]) {
    const text = letter(said + guess);
    assert.ok(text.includes(`${said}.`), guess);
    assert.ok(!text.includes(guess), guess);
  }
  const helped = only({
    type: "bullet",
    roleId: "role-now",
    text: "Wrote the release guide, helping two teams share one pipeline"
  });
  const kept = buildSourcedLetter({
    ...context,
    records: [helped.record],
    least: 0,
    draft: draftOf([
      {
        text: "At Sample Works, I wrote the release guide, helping two teams share one pipeline.",
        from: helped.record.id
      }
    ])
  }).text;
  assert.match(kept, /helping two teams share one pipeline\./);
});

test("claims a model added to true records are refused", () => {
  for (const text of [
    "At Older Shop, I built the release checklist from the ground up for 4 products.",
    "My experience covers the release checklist for 4 products.",
    "This background supports the release checklist you want for 4 products.",
    "This meant the 4 products had a clear release checklist.",
    "The challenge was to write a release checklist for 4 products."
  ])
    assert.ok(problems(THEN, text).length > 0, text);
});

test("one entry with several sentences is checked sentence by sentence", () => {
  const draft = parseSourcedLetter(
    JSON.stringify({
      paragraphs: [
        [],
        [{ text: "I wrote it. It was for 4 products.", from: "R1" }],
        [],
        [],
        []
      ]
    })
  );
  assert.deepEqual(
    draft[1].map((entry) => entry.text),
    ["I wrote it.", "It was for 4 products."]
  );
});

test("a line about a job leaves a project's paragraph, and a refused line is not swapped for record text", () => {
  const letter = buildSourcedLetter({
    ...context,
    least: 0,
    draft: [
      [],
      [
        {
          text: "At Sample Works, I helped two teams move their releases to one pipeline.",
          from: NOW
        }
      ],
      [
        {
          text: "On the Partner Hub, every inquiry is captured once from a web form.",
          from: HUB
        },
        { text: "I led nine teams through the Partner Hub.", from: HUB }
      ],
      [
        {
          text: "On the Grant Desk, ten staff users tested the build before launch.",
          from: GRANT
        }
      ],
      []
    ]
  });
  assert.ok(!letter.text.includes("nine teams"));
  assert.ok(!letter.text.includes("Dashboards report"));
  assert.equal(letter.text.split("Platform Lead").length - 1, 1);
});

test("a paragraph about a project says why the project exists", () => {
  const problem =
    "Partners wrote to four inboxes and nobody saw the whole relationship.";
  const items = view.items.map((item) =>
    item.id === "p-hub"
      ? { ...item, problem, decision: "One front door on the standard object." }
      : item
  );
  const told = letterRecords(selection, { ...view, items }, evidence);
  const hub = told.find((record) => record.name === "Partner Hub").id;
  const write = (...texts) =>
    buildSourcedLetter({
      draft: draftOf(texts.map((text) => ({ from: hub, text }))),
      ...context,
      records: told,
      least: 0
    }).text;
  const feature =
    "In the Partner Hub, every inquiry is captured once from a web form.";
  assert.ok(write(feature).includes(`${feature} ${problem}`));
  const own =
    "On the Partner Hub, partners wrote to four inboxes and nobody saw the whole relationship.";
  assert.equal(write(own, feature).split("four inboxes").length, 2);
});

test("an ending that says what the work is good for is cut off", () => {
  const write = (text) =>
    build(draftOf([{ from: HUB, text }]), { least: 0 }).text;
  const fact = "In the Partner Hub, dashboards report from the same records";
  for (const ending of [
    "for up-to-date operational insight",
    "to provide better visibility",
    "for clarity and trust"
  ]) {
    assert.ok(write(`${fact} ${ending}.`).includes(`${fact}.`), ending);
    assert.ok(!write(`${fact} ${ending}.`).includes(ending), ending);
  }
});

test("ordinary words that a project's name also holds do not name the project", () => {
  const items = [
    {
      id: "p-writer",
      type: "project",
      text: "Test Lab Cover Letter Generator",
      value: "The letter draws only on stored facts.",
      problem: "A reader of a generated cover letter cannot tell what is true."
    }
  ];
  const list = letterRecords(
    { roles: [], project_ids: ["p-writer"], skill_ids: [] },
    { ...view, items },
    [items[0].text, items[0].value]
  );
  const { id } = list.find((record) => record.kind === "project");
  const { text } = buildSourcedLetter({
    draft: draftOf([{ from: id, text: items[0].problem }]),
    ...context,
    records: list,
    least: 0
  });
  assert.match(text, /On my Test Lab Cover Letter Generator project, a reader/);
});

test("the prompt points at the project closest to the job", () => {
  const close = {
    ...selection,
    top_requirements: [
      { requirement: "Releases", match: "strong", evidence_ids: ["p-hub"] }
    ]
  };
  const list = letterRecords(close, view, evidence);
  const id = list.find((record) => record.name === "Partner Hub").id;
  assert.ok(
    sourcedLetterMessage(posting, close, list).includes(
      `${id} is the project closest to this job.`
    )
  );
  assert.ok(
    !sourcedLetterMessage(posting, selection, records).includes(
      "CLOSEST PROJECT"
    ),
    "a project that answers no main need is not pushed"
  );
});

test("the prompt holds no finished sentence that a letter could copy", () => {
  const prompt = sourcedLetterPrompt({
    name: "Sample Person",
    currentEmployer: "Sample Works"
  });
  const quoted = [...prompt.matchAll(/"([^"]+)"/g)].map(([, text]) => text);
  assert.ok(quoted.length > 5, "the quoted phrases were found");
  // A sentence shape is fine, since its blanks in square brackets hold nothing to copy.
  const words = quoted.map((text) => text.replace(/\[[^\]]+\]/g, ""));
  assert.deepEqual(
    words.filter((text) => countWords(text) > 8),
    []
  );
});
