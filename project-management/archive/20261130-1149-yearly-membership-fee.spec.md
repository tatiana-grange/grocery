# Yearly membership fee, added to the first purchase of the year

**Status:** done

---

> 🧑 **REVIEW CAREFULLY** — human decision surface. Read it all before code.

## Context

The general assembly of 11 September 2026 set the membership fee at 5 € for a single person
and 10 € for a household, paid once a year. Today the app knows one fee per member, for good:
one expected amount (a single default, 0 € today, that an admin can change per member) and the
payments an admin records by hand (lot 1). It knows neither the year nor the household.

Decided by the human on 2026-11-30:

- **The membership runs over the calendar year**, January to December.
- **The fee cannot go unpaid: it is added automatically.** The first purchase of the year
  carries the year's membership as a line the member cannot remove.
- **The member chooses "household" or "single person"** when the membership is added, and
  cannot confirm the purchase before choosing. The choice can change from one year to the next.
- **Online, the fee is taken from the wallet when the order is confirmed**, not at the handover
  like the products.
- **At the counter, the same rule holds**: a direct purchase during a distribution, the first of
  the year, carries the membership, and the distributor asks "household or single person"
  before confirming.

## Scope

**Included:**

- The fee per calendar year: one membership per member per year, with its category (household
  or single person) and its amount.
- The two amounts, 5 € and 10 €, set once for the cooperative and changeable by an admin.
- Online checkout: when the member has no membership for the current year, the cart shows the
  membership line, which cannot be removed, and asks for the category. Confirming the order
  debits the wallet for the fee at once.
- The counter: the same line and the same question on the first direct purchase of the year;
  the fee is debited with that purchase.
- A membership already recorded for the year by an admin (cash, cheque, transfer, as today)
  counts: no line is added.
- The member's account shows the current year's membership: paid or not yet, category, amount.
- The admin's member page shows the membership year by year, and keeps recording a payment by
  hand.
- Accounting: the fee taken from the wallet counts as membership fee in the profit-and-loss
  account and the fees export, never as a sale.

**Not Included:**

- Reminders or blocking for a member who does not buy anything in a year.
- Splitting the fee over the months of the year: joining in November costs the full year.
- Refunding a fee: a membership paid for the year stays paid, even if the order is later
  cancelled or the member leaves.
- Any other category than household and single person.

## Acceptance Criteria

- [x] **first-order-carries-fee** — A member with no membership for the current year sees the
  membership line in the cart, at the amount of the chosen category, and cannot remove it.
- [x] **category-required** — The order cannot be confirmed until the member has chosen
  household or single person. The API refuses a checkout that needs a membership and names no
  category.
- [x] **fee-debited-at-checkout** — Confirming the order writes one wallet movement for the fee
  and records the year's membership as paid, in the same transaction as the order.
- [x] **balance-covers-fee** — If the balance does not cover the fee, the checkout is refused
  with the shortfall, and nothing is written.
- [x] **once-a-year** — Once the year's membership is recorded, by checkout, at the counter or by
  an admin, no later purchase that year carries it. Two checkouts at the same moment record it
  once.
- [x] **counter-same-rule** — The first direct purchase of the year at the counter carries the
  membership, asks for the category, and debits it with the purchase.
- [x] **new-year** — On 1 January (Paris time) the next purchase carries the new year's
  membership, and the member chooses the category again.
- [x] **amounts-set-once** — The two amounts are set for the cooperative (5 € and 10 € by
  default) and an admin can change them. A change applies to memberships recorded after it.
- [x] **member-sees-year** — The member's account shows the current year's membership, paid or
  not yet, with its category and amount.
- [x] **admin-sees-years** — The admin's member page lists the memberships year by year and can
  still record a payment by hand for a year.
- [x] **fee-in-accounting** — A fee taken from the wallet appears in the profit-and-loss account
  as membership fee and in the fees export, and never in sales.
- [x] **ledger-append-only** — The fee movement is a new wallet row; nothing is edited. An order
  cancelled later leaves the fee in place.
- [x] **suite-green** — lint, typecheck, API tests, build and the browser suite pass.

## Seams

- **Membership year** — a service that answers, for a member and an instant, whether the
  current Paris calendar year is covered, and records a membership for a year (category,
  amount, how it was paid) under a lock, once.
- **Checkout** — `POST` checkout of the cart gains the category when a membership is due, and
  writes the fee movement with the order.
- **Counter purchase** — the express order route of distribution gains the same.
- **Cart read** — the cart tells whether a membership is due, and its two possible amounts.
- **Fee settings** — read and update of the two amounts, admin only.

## Architecture

**System design:** the membership moves from "one fee per member" to "one membership per member
per calendar year" in the members module. The existing fee row becomes the membership of 2026
for each member, with its payments. The wallet gains a movement reason for a fee taken from the
wallet; the same transaction records the year's membership as paid, linked to that movement, so
accounting reads fees from one place. The orders and distribution modules ask the membership
service whether a fee is due and pass it the category; they never compute amounts themselves.

---

> 🧑 **REVIEW IF RELEVANT** — decisions, testing, slicing.

## Implementation Decisions

- The year is read in Paris time, with the shared Paris time helpers
  (`apps/api/src/common/paris-time.util.ts`).
- The amounts live in the database, with 5 € and 10 € as the seeded defaults; the
  `MEMBERSHIP_FEE_DEFAULT_CENTS` setting goes, after checking nothing else reads it.
- The fee is one movement of its own, not a line of the order: the order keeps only products, so
  handover, stock and sales stay untouched. The cart and the counter show the membership as a
  line for the member, but it is not an order line.
- The online rule that only a negative balance blocks a checkout stays for the products; the fee,
  debited at once, needs the balance to cover it.
- Members of 2026 keep their current fee row as their 2026 membership; the first purchase of 2027
  asks for the category.

## Testing Strategy

- Membership service: due or not for an instant around 1 January in Paris; recorded once under
  two concurrent calls (two entity managers, as the participation tests do).
- Checkout and counter routes: line due, category missing (refused), balance too low (refused,
  nothing written), fee debited, not due the second time, admin-recorded year respected.
- Accounting: a fee from the wallet in the profit-and-loss account and the export.
- Browser: the cart shows the line and the choice, the order goes through, the account shows the
  paid year; the counter asks the category.

## Slices & Dependencies

- **Sizing:** one task, one pass, like lots 6 and 7.

## Deliverables

- [x] Membership per year, its settings and migration
- [x] Checkout and counter with the fee
- [x] Account and admin screens
- [x] Accounting reads the new fees
- [x] Documentation: the lot 1 page and the glossary ("membership", "membership year")
- [x] Journal entry

## References

- `apps/documentation/src/content/docs/project/lot-1-foundation.mdx` — the fee as built in lot 1.
- `apps/documentation/src/content/docs/project/lot-5-wallet.mdx` — the wallet movements and the
  purchase guard.
- `apps/documentation/src/content/docs/project/lot-7-accounting.mdx` — how fees reach the
  profit-and-loss account and the exports.

## Notes

- 2026-11-30, human: approved the spec, the Architect's implementation decisions included (the
  balance covers the fee, no refund, full year with no proration, amounts changeable by an admin,
  a hand-recorded year counts, the fee as a wallet movement of its own, existing rows as 2026).
- 2026-11-30, Architect: checked in the code that ordering never depends on participation, so
  the assembly's other rule (participation no longer required to order) already holds.

## Retrospective

Mason, 2026-11-30, from the `retro` skill. Read from: the Mason's own session, the reports of the
Typist and of the two reviewers (their full transcripts were not opened), the work document, the
commits. Nothing below is applied; each waits for its owner's yes.

1. **Automated check, high. Owner: the human.** A fix exported two constants from
   `membership-fee-setting.entity.ts`. The real API then failed at start-up
   (`Metadata for entity MembershipFeeSetting not found`), because MikroORM discovery wants only classes in an entity
   file. The tests filter the exports, so all 970 stayed green. It was caught only because the
   Typist started the API to regenerate the client. Proposal: one API test that runs the
   app's own entity discovery (the same glob as `mikro-orm.config`), plus a line in
   `backend.mdx`, "Entities": an entity file exports only its entity class.
2. **Information access, high. Owner: the human.** Docker stopped answering for part of the
   afternoon. Every vitest run then hung silently at "RUN" in global setup, and the gates waited
   with no error to read. Proposal: the API test global setup and `pnpm e2e` check
   `docker info` with a short timeout first and stop with a clear message, and AGENTS.md
   ("Working with chisel in this repo") says: when Docker hangs, report it, never restart it.
3. **Coding standards, medium. Owner: the human (AGENTS.md).** The plan named a first failing
   test for the accounting step that could not be red: step 1 already wrote the rows the
   accounting queries read. The Typist found it, the Architect accepted a mutation check
   instead. Proposal, in "The plan names the first failing test": the Mason checks that each
   named test can fail against the code of the steps before it, and when it cannot, the plan
   names the mutation check to use instead.
4. **Tool economy, medium. Owner: the socle (`code-review` skill).** The diff held about 2,700
   lines of regenerated client, mostly reordered by module import order. Both reviewers had to
   be told by hand to skip it. Proposal: the `code-review` briefs take a list of generated paths
   to skim only, read from `.agents/project.md` (a new line in §D, naming
   `packages/openapi-generator/client/`).
5. **Tool economy, low. Owner: the human.** The generated client reorders whole sections when a
   module's imports change, which hides the real contract change in the diff. Proposal: a task
   to sort the generated output by path, so a regeneration shows only what changed.
