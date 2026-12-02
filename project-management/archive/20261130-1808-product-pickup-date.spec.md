# The pickup date, shown on the product

**Status:** done — spec approved by the human on 2026-11-30 (the three Architect decisions included); closed by the Mason on 2026-11-30

Tracker: GRO-7 (Plane perso, project GRO).

---

> 🧑 **REVIEW CAREFULLY** — human decision surface. Read it all before code.

## Context

A member who pre-orders a product does not know when they will be able to pick it up. The
product comes with the supplier's next order, but the shop does not say which one.

Decided by the human on 2026-11-30 (GRO-7):

- **The pickup date is computed from the supplier's rhythm**, the one already set for the
  automatic sending of supplier orders: it is the next distribution whose order has not left
  yet.
- **A product in stock says "disponible à la prochaine distribution".**

This is the second of five tickets to land before the app goes live (GRO-9, GRO-7, GRO-5,
GRO-6, GRO-8, then the go-live). The rhythm and its dates are described in
`apps/documentation/src/content/docs/project/automatic-supplier-orders.mdx`, "The rhythm of a
supplier" and "The automatic run".

## Scope

**Included:**

- The shop's product card and product page show a pickup line:
  - a pre-order product: « À retirer le vendredi 4 décembre » (the date of the next
    distribution whose order has not left);
  - a product sold from the shelf: « Disponible à la prochaine distribution », with no date;
  - a product sold both ways: both lines.
- The API computes the date and sends it with the shop product, so the screen does no date
  arithmetic.

**Not Included:**

- Writing the pickup date on the cart, the order or the order e-mails.
- A calendar of the cooperative's distributions, or a date on shelf products.
- Exceptions to a rhythm (a skipped week, holidays), which the rhythm itself does not handle.
- Any change to the rhythm, the supplier form or the automatic run.

## Acceptance Criteria

- [x] **next-open-distribution** — A pre-order product of a supplier whose schedule is on
      shows the next distribution day while its sending moment has not come. Example: weekly
      on Friday, sent on Wednesday at 8:00. On Monday 30 November 2026 the date is Friday
      4 December.
- [x] **after-sending-moves-on** — Once the sending moment has passed, the date moves to the
      distribution after. Same rule, Wednesday 2 December at 9:00: Friday 11 December.
- [x] **order-already-gone-moves-on** — When an order of this supplier has already left for
      that distribution, sent by hand or automatically (the same test the automatic run uses
      to decide "already sent"), the date moves to the distribution after, even before the
      sending moment.
- [x] **no-schedule-no-date** — A pre-order product whose supplier has no schedule, or whose
      schedule is off, shows no pickup line. Nothing else on the product changes.
- [x] **shelf-product-line** — A product sold from the shelf shows « Disponible à la
      prochaine distribution », whatever its supplier's schedule.
- [x] **both-modes** — A product sold both ways shows the pre-order date (when there is one)
      and the shelf line.
- [x] **paris-day** — The date is a Paris calendar day and is shown in French with its
      weekday (« vendredi 4 décembre »).
- [x] **suite-green** — lint, typecheck, API tests, build and the browser suite pass.

## Seams

- **Pickup date of a supplier** — given a supplier and an instant, the day a pre-order placed
  now will be picked up, or nothing when the supplier has no schedule that is on.
- **Shop product read** — the shop's product contract (list and detail) carries the pickup
  day of a pre-order product, or null.

## Architecture

**System design:** the rule reuses the pure schedule functions of the catalog
(`order-schedule.util.ts`) and the "already sent" test of the automatic run
(`SupplierOrderScheduleService`, purchasing module). The shop read computes one date per
supplier, not per product, so a page of products costs one query for the suppliers' last
sent orders, not one per product. The shop contract gains one nullable field, a Paris day
(`YYYY-MM-DD`); the screen only formats it. The catalog module must not end up importing the
purchasing module if purchasing already imports catalog: the Mason places the rule so the
modules keep one direction, and says where in the plan.

---

> 🧑 **REVIEW IF RELEVANT** — decisions, testing, slicing.

## Implementation Decisions

- Architect, 2026-11-30: a schedule that is off gives no date, even when its rhythm is filled
  in. When it is off, nobody sends the order on that rhythm, so the date would be a promise
  nobody keeps.
- Architect, 2026-11-30: "the order has left" uses the same test as the automatic run, so the
  shop and the run never disagree on which distribution a new pre-order joins. A manual send
  between two distributions counts for the next one, as the run already treats it.
- Architect, 2026-11-30: the shelf line has no date, because the cooperative has no calendar
  of its own distributions; only suppliers have rhythms.
- An archived supplier's products are not in the shop, so they need no rule.
- All user-facing text is French, through `@grocery/i18n`.

## Testing Strategy

- Unit: the pickup rule on fixed instants, covering the four cases above (before the sending
  moment, after it, order already gone, no schedule or schedule off), around a Paris day
  boundary.
- API: the shop list and detail carry the pickup day for a pre-order product with a schedule,
  null without one, and the list stays at a fixed number of queries for many products of one
  supplier.
- Browser: a member sees the pickup line on a pre-order product's card and page, and the
  shelf line on a shelf product.

## Slices & Dependencies

- **Sizing:** one task, one pass. One field on an existing contract, one pure rule, two
  screens.

## Deliverables

- [x] The pickup rule and its tests
- [x] The shop contract field, list and detail
- [x] Product card and product page lines
- [x] Documentation: the automatic supplier orders page (the date now reaches the shop) and
      the glossary ("pickup date")
- [x] Journal entry

## References

- `apps/api/src/modules/catalog/order-schedule.util.ts` — the pure rhythm functions
  (`nextDistribution`, `previousDistribution`, `readOrderScheduleRule`).
- `apps/api/src/modules/purchasing/supplier-order-schedule.service.ts` — `alreadySent`, the
  test of the automatic run.
- `apps/api/src/modules/catalog/contracts/shop-catalog.contract.ts` — the shop product
  contract.
- `apps/web-spa/app/features/shop/components/product-card.tsx` and
  `shop-product-detail-page.tsx` — the two screens.

## Notes

- Mason, 2026-11-30, for the human (Architect's ruling 2): the automatic run's private
  `alreadySent` now calls the shared `alreadySentSince` from `order-schedule.util.ts`. Same
  behaviour, guarded by the run's existing tests (17 of 17, unchanged); the shop uses the same
  boundary.

## Retrospective

Mason, 2026-11-30. Read from this session, the Typist's and the two reviewers' reports, and the
work document. The skill `writing-great-skills` that `retro` names cannot be called by an agent
here (reserved for the human). Nothing below is applied; each waits for its owner.

1. **Automated check — typecheck before each green commit** (severity: high; owner: the human;
   target: "The Typist brief" in `.agents/workflow.md`, or the chisel section of `AGENTS.md`).
   The Typist committed step 2 green on a test run, then found `tsc` broken (wrong entity manager
   type) and needed a fix commit. Vitest does not typecheck. One line, "run the package's
   typecheck before a green commit", would have caught it before the commit.
2. **Coding standards — name guard tests in the plan** (severity: medium; owner: the human;
   target: the "The plan names the first failing test" rule in `AGENTS.md`). The "fixed
   queries" test of step 3 could not go red: no date query existed before the code. The plan
   flagged the browser guard test as such but not this one. A plan should mark a test that
   guards against a regression (query count, "nothing new shows") as a guard, never as a step's
   first failing test.
3. **Coding standards — `oxfmt` rewraps in touched files** (severity: low; owner: the human;
   target: the Standards brief of the `code-review` skill). Both reviewers flagged a line `oxfmt`
   rewrapped in a file the task touched (over the width on `staging`). One line in the brief, "a
   rewrap by the formatter in a touched file is not a finding", saves a finding per review.
4. **Information access — no unit test runner in the SPA** (severity: low; owner: the human;
   target: a decision, then `apps/documentation/src/content/docs/references/frontend.mdx`). A pure
   formatter like `formatDistributionDay` can only be proved through the browser suite, which
   checks the French month by a regular expression. A small vitest project for
   `apps/web-spa/app/features/**/utils` would test such helpers in milliseconds.

**The human's decision, 2026-12-02.** Proposals 1, 2 and 3 accepted. Each became a rule in the
project section of `AGENTS.md`, outside the chisel block so that `chisel update` keeps it: "Typecheck
before a green commit", "A guard test is not a first failing test", and one sentence at the end of
"Formatting" for the rewraps. Proposal 4 refused: no unit test runner in the SPA.
