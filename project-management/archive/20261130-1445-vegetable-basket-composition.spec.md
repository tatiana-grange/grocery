# The week's composition of a vegetable basket, shown on the product

**Status:** done

Tracker: GRO-9 (Plane perso, project GRO).

---

> 🧑 **REVIEW CAREFULLY** — human decision surface. Read it all before code.

## Context

Some products are vegetable baskets: the price is fixed, but what is inside changes every week
with the harvest. Today a member sees only the product's name and its fixed description, so they
buy a basket without knowing what it holds this week.

Decided by the human on 2026-11-30:

- **An admin writes the week's composition** of the basket, every week, as free text, on the
  product.
- **Members see it on the product** in the shop.

This is the first of five tickets to land before the app goes live (GRO-9, GRO-7, GRO-5, GRO-6,
GRO-8, then the go-live).

## Scope

**Included:**

- Any product can carry a "composition of the week": free text, with the date it was last
  written. Only products that have one show it.
- The admin's product page shows the current composition and lets an admin write, replace or
  clear it, in a few seconds, without opening the full product form.
- The shop's product page and the product card show the composition to members, with its date
  ("Composition du 2 décembre").

**Not Included:**

- A history of past compositions.
- A composition that expires on its own: it stays until an admin replaces or clears it. The
  date shown lets a member see how fresh it is.
- A "basket" product type: the composition is optional on every product.
- Sending the composition by mail or entering it on the supplier's side.

## Acceptance Criteria

- [x] **admin-writes** — An admin writes the composition on a product; it is saved with the
      date and the admin who wrote it.
- [x] **admin-replaces-clears** — Writing again replaces the text and the date; clearing removes
      it, and the shop no longer shows it.
- [x] **member-sees** — In the shop, the product page shows the composition and its date; the
      product card shows that a composition is there (short excerpt or mention).
- [x] **only-admins** — A member or a distributor cannot write the composition (403).
- [x] **no-composition-no-block** — A product with no composition shows nothing new.
- [x] **bounded-text** — The text is trimmed, at most 1,000 characters; an empty text clears it.
- [ ] **suite-green** — lint, typecheck, API tests, build and the browser suite pass.
      _Mason, 2026-11-30: not ticked. Lint, typecheck, `pnpm test` (984 API tests) and build are
      green. The full browser run had 246 passed and 3 failed, none on a screen this task
      touches, and the three passed when rerun alone. `accounting.spec.ts` is a known flake;
      `distribution-screen.spec.ts` (the seed reset answered 500) and `distribution-wallet.spec.ts`
      (a click on an unstable button) are not on the list. The Architect rules on them._

## Seams

- **Product composition** — write or clear the composition of a product (admin only), returned
  with the product.
- **Shop product read** — the shop's product contract carries the composition and its date.

## Architecture

**System design:** the composition is part of the catalog module. It lives on the product (text,
date written, who wrote it), read by the shop like the description. A dedicated admin route
writes it, so the weekly update does not go through the full product form and its version
check.

---

> 🧑 **REVIEW IF RELEVANT** — decisions, testing, slicing.

## Implementation Decisions

- Architect, 2026-11-30: no expiry and no history, to keep the weekly gesture to one field. The
  date is shown so a stale composition is visible.
- Architect, 2026-11-30: a route of its own (`PUT` and `DELETE` on the product's composition),
  not a field of the product form, so it does not bump the product version that guards the full
  form.
- The text is shown as plain text with line breaks kept; no markdown, no HTML.
- All user-facing text is French.

## Testing Strategy

- API: write, replace, clear, the length limit, the 403 for non-admins, the shop read with and
  without a composition.
- Browser: an admin writes the composition, a member sees it on the shop product page.

## Slices & Dependencies

- **Sizing:** one task, one pass.

## Deliverables

- [x] Composition on the product, its route and migration
- [x] Admin and shop screens
- [x] Documentation: the catalog page and the glossary ("composition of the week")
- [x] Journal entry

## References

- `apps/api/src/modules/catalog/entities/product.entity.ts`
- `apps/web-spa/app/features/catalog/components/product-detail-page.tsx`
- `apps/web-spa/app/features/shop/components/shop-product-detail-page.tsx`

## Notes

## Retrospective

Mason, 2026-11-30. Read from this session, the Typist's and the two reviewers' reports, and the
work document. The skill `writing-great-skills` that `retro` names is not installed here. Nothing
below is applied; each waits for its owner.

1. **Automated check — format the staged files at commit time** (severity: high; owner: the
   human; target: the lefthook configuration). The Typist left two changed files unformatted,
   against the AGENTS.md formatting rule, and no tool caught it: `pnpm fmt:check` already fails
   on older files, so its exit code says nothing. A pre-commit `oxfmt --check` on the staged files
   only would catch it without touching anyone else's files.
2. **Information access — keep the API output of the browser run** (severity: high; owner: the
   human; target: `apps/web-spa-e2e/playwright.config.ts` and "Manual checks on the E2E stack" in
   `apps/documentation/src/content/docs/guides/web-spa-e2e.mdx`). The seed reset answered 500 once
   in the full run and the cause could not be found: the API's own output is not kept. Writing
   the API web server's output to a file under `test-results/` would turn the next such failure
   into a stack trace. The two failures not on the flaky list (`distribution-screen.spec.ts`,
   `distribution-wallet.spec.ts`) need the human's ruling on whether they join it.
3. **Coding standards — a field written outside the full form** (severity: medium; owner: the
   human; target: `apps/documentation/src/content/docs/references/backend.mdx`, "Entities").
   MikroORM raises a `version: true` property on every update of the row. A value written by its
   own route beside a versioned form (here the composition) goes in its own table, or the form's
   next save fails with 409. One line saves the next plan from finding this again.
4. **Navigation — commit scopes for browser tests** (severity: low; owner: the human; target: the
   git-workflow skill). The Mason's brief suggested a scope `e2e`, which `commitlint.config.ts`
   refuses; the Typist fell back to `frontend`. One line naming the scope used for
   `apps/web-spa-e2e` would end the guess.
