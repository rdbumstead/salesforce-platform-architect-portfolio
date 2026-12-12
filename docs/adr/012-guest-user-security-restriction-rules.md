# ADR-012: Guest User Security (Restriction Rules)

## Status

- **Decision:** Accepted
- **Build:** [Live](../../packages/portfolio-site/main/default/restrictionRules/Block_Unapproved_Testimonials.rule-meta.xml), also [TestimonialGuestAccessTest](../../packages/portfolio-site/main/default/classes/TestimonialGuestAccessTest.cls)

Accepted, made real on 2026-10-23 (see the amendment below).

## Context

Standard sharing rules are additive and prone to accidental over-exposure.

## Decision

Implement Restriction Rules on the Testimonial\_\_c object.

## Rationale

Enforces a "Block First" policy for unapproved content at the kernel level, adhering to Zero Trust principles.

## Alternatives considered

The decision: how unapproved testimonials are kept from the guest user. I chose a restriction rule on `Testimonial__c`.

| Option                 | Why not                                                                                                                                                 |
| :--------------------- | :------------------------------------------------------------------------------------------------------------------------------------------------------ |
| Standard sharing rules | They are additive and prone to accidental over-exposure. A restriction rule enforces a "Block First" policy for unapproved content at the kernel level. |

## Implications

Operates as a hard filter on record visibility specifically for the Guest User profile.

## Amendment (2026-10-23): the rule now does the filtering

Until 2026-10-23 the guest could not read any testimonial, so `Block_Unapproved_Testimonials` filtered nothing. The testimonial wall needs the guest to read approved rows, so a guest sharing rule, `Guest_Read_Testimonials`, shares every testimonial read only with the guest, and the restriction rule alone hides the unapproved ones.

That this holds is proven, not assumed: `TestimonialGuestAccessTest.theGuestNeverReadsAnUnapprovedTestimonial` runs as the real site guest over the seeded rows. With the restriction rule deployed inactive it fails, because the guest reads the pending row, and with the rule active it passes. `TestimonialController.getApprovedTestimonials` also filters on `Approved__c = true`, so the wall would stay correct even without the rule, and the rule protects every other path a guest could take to the object.

## Amendment (2026-11-14): skills and projects are filtered at the sharing layer

The skill network and the project gallery read `Skill__c` and `Project__c` through GraphQL as the guest in user mode, so the Apex filter on `Is_Verified__c` does not reach them. For these two objects I chose a criteria based guest sharing rule over a restriction rule. External access to both is Private, and `Guest_Read_All_Skills` and `Guest_Read_All_Projects` share a row with the guest only when `Is_Verified__c` is true. The rules keep their older API names so a deploy updates them in place. The join objects and `Project_Asset__c` are master detail to a skill or a project, so they follow their parents. The guest gets no read on `Is_Verified__c`. The guest shares are written after a record commits, so `GuestVerifiedSharingTest` proves the guest never reads an unverified row, and a check against committed records in a scratch org showed a verified row is shared and an unverified one is not. The static build reads the same GraphQL as the build user, who sees every row, so the build drops the rows that reach an unverified skill or project after each query (`web/build/verified.mjs`), and the static pages match what the guest reads.
