# ADR-005: Gamified Testimonial UI

## Status

- **Decision:** Accepted, amended 2026-12-14. The sentence builder is replaced by starters that drop into one review box (Direction C, below).
- **Build:** [Live](../../packages/portfolio-site/main/default/lwc/testimonialSubmit), also [TestimonialControllerTest](../../packages/portfolio-site/main/default/classes/TestimonialControllerTest.cls)

The amendments of 2026-10-23 and 2026-10-28 describe the sentence builder and are kept as history. The amendment of 2026-12-14 is the current decision.

## Context

I need to balance professional verification with my personal brand personality.

## Decision

A visitor gives a name, an optional title, how they know me and a tone (Professional or Casual), then writes one review in one box. Under the box sit starters, short phrases that drop their text into the box when tapped. The box is the only thing saved. Starters are only a start, and someone who just wants to type never has to touch one.

## Rationale

A review in the reviewer's own words reads as more convincing than one assembled from my phrases. A cold read of the live site on 2026-12-11 said the fill in the blanks builder reads as gimmicky and could invite praise nobody really wrote. Starters keep entry quick and a little playful, and the reviewer has to own the words before sending, because what they send is the text in the box and nothing else.

## Alternatives considered

The decision: how a visitor writes a testimonial. I chose starters that drop into one editable box. I looked at four directions before choosing.

| Option                                | Why not                                                                                                                                                                                                                      |
| :------------------------------------ | :--------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Sentence builder (the form until now) | "I'm a [relationship], and Ryan [strength]. The result? [outcome]" gives structured entry, but the cold read found it gimmicky and able to invite praise nobody wrote. Its composed sentence is not the reviewer's own.      |
| Plain box with a nudge                | The safest and smallest change, and every word is the reviewer's. It gives someone who stalls only one hint, and it drops the playful part that made the form mine, so the Casual tone would stop doing anything visible.    |
| Three short questions                 | Easier to start than a blank box, and every word is the reviewer's. Three answers joined must fit 255 characters, which feels cramped, and a longer limit needs a field change. Slower for someone with one sentence to say. |
| Two blanks, then your own result      | Closest to the old feel. It keeps the part of the builder that drew the complaint, the strength is still my phrase, and it costs the most to build because it needs an Apex change.                                          |

## Implications

- The form sends only the box text, through `TestimonialController.submitOwnTestimonial`. `submitTestimonial` is no longer called from the site.
- Starter phrases come from `Testimonial_Fragment__mdt` through `getFragments`, so I still edit them without a code change. A strength starter drops in as "Ryan" plus the phrase and a full stop, and an outcome drops in as the sentence it is.
- No Apex change. The strength and outcome fragment fields and the note stay empty for new reviews.
- A review that is only starter text is allowed. The approval step is the check, because I read every review before it appears.

## Amendment (2026-12-14): starters you rewrite

I picked Direction C. The mode toggle and the fill in the blanks builder are gone, and so is the separate note box.

- **The form.** Name (required, 80), title (optional, 100), how the visitor knows me (Manager, Peer, Client, Recruiter, or Fan or visitor, as radios), a tone (Professional or Casual, as radios), the starters, and one review box with a live count against its limit of 255 characters.
- **Starters.** Each is a real button with `aria-pressed`, at least 44 px, wrapping under a line that says they are optional. Six show at first, with a "More starters" button for the rest. The folded ones stay in the page and open for find in page. A starter is pressed while its text is in the box, and tapping it again takes the text out.
- **When one is tapped.** The text is added to the end of the box. A polite line says "Added to your review." (or "Removed from your review."), and focus moves into the box with the cursor at the end. Nothing is added past 255 characters, and the line says so.
- **The tone.** It chooses which starters show, so Casual still visibly does something. It also travels with the review, because Apex refuses a blank tone and the wall's Professional filter reads it with the relationship. Words already in the box stay when the tone changes.
- **Audience.** A Recruiter, or a Fan or visitor, sees only the outcomes anyone could say, as before.
- **Starters that cannot load.** The form says so in a quiet line and still takes a review.
- **What stays.** The honeypot, the time on page, the field limits, the unapproved save, the approval email, `SubmissionGuard` and the page hiding below 3 approved reviews are all untouched. `Approved__c` is never set by the form.
- **The risk I accepted.** A visitor could tap one starter and send it as it is, which is the "praise nobody wrote" worry in a smaller form. The box starts empty, the hint says to change it, and I see the text before I approve it, so I added no extra guard.

## Amendment (2026-10-23): the accessible sentence builder (historical)

An earlier version of the form had replaced the sentence with plain labelled fields, and the vibe toggle chose nothing. This amendment brought the sentence back in an accessible form.

- **The sentence.** "I'm a [relationship], and Ryan [strength]. The result? [outcome]" sat inside one `fieldset` whose `legend` read the sentence. Each blank was a labelled select. A polite live region previewed the finished sentence, and an optional note followed.
- **The vibe chooses the fragments.** Strengths and outcomes are `Testimonial_Fragment__mdt` records with a vibe (Professional or Casual), a slot (Strength or Outcome), a sort order and an audience (Worked together or Anyone), so I edit them without a code change. A Recruiter, or a Fan or visitor, sees only the Anyone outcomes. The starters of 2026-12-14 still use these records the same way.
- **Server rules.** `TestimonialController` accepts only a known fragment of the chosen vibe, stores the composed sentence in `Context__c` (so it stays exactly as approved even if a fragment's wording changes later) and keeps the fragment names and the note in fields of their own. `SubmissionGuard` drops spam silently and applies the rate limit of 5 a minute across all visitors. `Approved__c` is never set by the form.
- **The wall.** Approved testimonials show on `/testimonials` with a "Professional / All" filter that uses the API feed's rule: the Professional vibe from a Manager, Client or Peer.

## Amendment (2026-10-24): each new testimonial goes to me for approval

The site guest who saves a testimonial cannot submit it for approval, so `TestimonialController` publishes one `Testimonial_Submission__e` after the save. `TestimonialSubmissionTrigger` runs as the Automated Process user and `TestimonialApprovalSubmitter` submits the record to the Testimonial Approval process on its owner's behalf. I am the site's default owner for guest records. The process allows only the record owner as submitter and assigns the record owner as approver, so no user is named in metadata.

- The approval request email (`Portfolio_Testimonial_Approval_Request`) shows the author, title, relationship, vibe, the quote and the note, with links to the request and the record. I approve or reject by replying with one word, or in Salesforce. Email approval response is turned on in source (`EmailAdministrationSettings`, `enableEmailWorkflowApproval`).
- Final approval sets `Approved__c` (field update `Testimonial_Set_Approved`). Rejection leaves it false, so the restriction rule keeps the testimonial off the site.
- A record that cannot be submitted stays saved and unapproved, and the visitor is thanked as usual. A testimonial saved before this hand off existed is not submitted on its own. I submit or approve it by hand.

## Amendment (2026-10-28): a review in the reviewer's own words (historical)

The sentence builder stayed the default, and a visitor could choose "Write my own" instead. The 2026-12-14 amendment makes the own words box the whole form.

- **Why.** A quote someone wrote reads as more convincing than a sentence assembled from approved phrases, and some reviewers have more to say than three blanks allow. The builder was chosen for engagement and structured data, not for safety: every review is already saved unapproved and goes to me for approval, and `SubmissionGuard` already drops spam and applies the rate limit. Those protections cover free text too.
- **What stays structured.** The relationship is still a required choice, and the vibe still applies, because the wall's Professional filter reads those two fields.
- **Where the words go.** `TestimonialController.submitOwnTestimonial` stores the review in `Context__c`, the field a built sentence used, so the wall, the API feed and the approval email need no change. It sets no fragment fields and no note. The review has the room `Context__c` has, 255 characters, and the guard scans it as it scans a note.
- **Limits on screen.** Every box on the form shows its count against its limit and warns once it is close.
