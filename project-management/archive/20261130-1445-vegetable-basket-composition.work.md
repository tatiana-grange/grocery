# The week's composition of a vegetable basket, shown on the product — work

Created by the Mason at the plan step, 2026-11-30. Spec:
`project-management/archive/20261130-1445-vegetable-basket-composition.spec.md`.

**Plan:** approved by the Architect, 2026-11-30, with the rulings below.

## Program Design

Read for this plan: the spec; the reading list of §C · Reading list of `.agents/project.md`
(README, documentation index, general, backend and frontend guidelines, constitution,
`CONTRIBUTING.md`, `.cursor/rules/`, the latest journal entries); the archived pair of the
yearly membership fee as a model; the catalog module (product and price entities, product and
shop contracts, `CatalogService` product and shop reads, `CatalogMapper`, both controllers, the
module, the two controller tests and the mapper test); the latest migration; the SPA's admin
product page, shop product page, product card and catalog queries; the browser tests
`catalog-products.spec.ts` and `shop-catalog.spec.ts`; the E2E fixtures; the E2E guide.

### What the code says today (facts the plan builds on)

- `Product` (table `product`) carries `@Property({ version: true }) version`. The full form
  (`PUT admin/products/:id`) checks it (`CatalogService.updateProduct`, `assertVersion`, 409 on a
  stale version). **MikroORM raises the version on every update of the row it flushes.** So any
  column added to `product` and written through the entity would raise the version and make the
  next save of an open full form fail with 409 — what the spec's decision "a route of its own …
  so it does not bump the product version" wants to avoid.
- Who changed something is recorded as a `ManyToOne(() => User)` with a `…ByUserId` column
  (`ProductPrice.setByUser`). The admin detail shows that user's name (`setByName`).
- Admin routes are on `AdminProductsController` (`admin/products`, `@AdminOnly()`, tag "Admin
  Catalog"). `@AdminOnly()` answers 401 without a session and 403 to any session without the
  `admin` role, distributor included. Every route returning the detail does
  `mapper.toProductDetail(await catalog.getProductDetail(id))` (get, create, update, price).
- The shop (`ShopCatalogController`, `@Public()`) reads `listShopProducts` and
  `getShopProductDetail`, then passes the stock quantity to the mapper from a separate grouped
  read (`inventory.getStockLevels(ids)`). `shopProductDetailSchema` extends `shopProductSchema`.
- The shop search reads `name`, `barcode`, `description`, `category.name`. Not touched.
- A string `@Property()` is `varchar(255)` by default; 1,000 characters need `type: 'text'`.
- API tests build the schema from the entities. The E2E database is built by `schema:fresh`,
  then `E2eSeeder`. Both test kinds run under `pnpm test` (vitest projects `unit` and `e2e`).
- Browser tests that open the two pages: `catalog-products.spec.ts`, `shop-catalog.spec.ts`,
  `nav-smoke.spec.ts`, `cart.spec.ts`, `checkout.spec.ts`, `membership-fee.spec.ts`,
  `member-phone.spec.ts`, `wallet-correction.spec.ts`, `back-office-desktop.spec.ts` (the last
  two check layouts on phone and desktop). The plan changes none of them; the new blocks only
  show when a composition exists, and the seeder writes none.

**No final state.** The composition has no status: it is written, replaced or cleared at any
time. The AGENTS.md rule "A final status needs a reason" has nothing to apply to.

### Decisions this plan takes (the spec left them open)

1. **A table of its own, one row per product.** New entity `ProductComposition` (table
   `productComposition`): the product (unique), the text, the date written, the admin who wrote
   it. Nothing changes on `product`, so writing the composition never touches the product's
   version or `updatedAt`. The spec's "it lives on the product" is kept in meaning: one per
   product, read and shown with it. _(Question 1 below.)_
2. **No relation on `Product`.** The composition is read by product ids in one grouped query,
   the way the shop already reads stock levels. An inverse one-to-one on `Product` would make
   MikroORM join the new table on every product query of the app (orders, inventory, …).
3. **Clearing deletes the row.** No history (spec, "Not Included"). It is not a ledger.
4. **Writing replaces in place**: same row, new text, new date, new author. Under a lock on the
   product row (`PESSIMISTIC_WRITE`, as `setProductPrice` does), so two admins writing at once
   never collide on the unique product key: the last one wins. A lock does not raise the version.
5. **The text.** Trimmed at both ends, at most 1,000 characters after the trim (400 above). A
   text empty after the trim clears the composition (criterion `bounded-text`). Line breaks
   inside are kept as typed. No markdown, no HTML: React prints it as text, CSS
   `whitespace-pre-line` keeps the breaks.
6. **Routes**, on `AdminProductsController`, admin only:
   - `PUT admin/products/:id/composition`, body `{ text }`, answers 200 with the admin product
     detail (as `POST :id/price` does);
   - `DELETE admin/products/:id/composition`, answers 200 with the admin product detail. Clearing
     a product that has none is not an error (200, nothing changes).
   - Unknown product: 404. Malformed id: 400 (`idParamSchema`). An archived product may carry a
     composition; the shop never shows archived products anyway.
7. **What each side reads.** The admin detail (`productDetailSchema`, every route returning it)
   gains `composition: { text, writtenAt, writtenByName } | null`. The admin list does not. The
   shop list and detail (`shopProductSchema`, so both) gain `composition: { text, writtenAt } |
null` — never the author: the shop is public.
8. **The card shows a mention, not an excerpt**: one short line "Composition du 2 décembre" with
   a leaf icon, on the three card views. The full text is one click away on the product page. A
   mention keeps the cards the same height; the shop list carries the text anyway, so turning it
   into an excerpt later is a change of the card alone. _(Question 2 below.)_
9. **The date shown** is the Paris calendar day, in French, day and month ("2 décembre"), with
   the year added when it is not the current year ("2 décembre 2025"), so a very old composition
   cannot pass for this week's.
10. **The admin block** on the product page, under the price block: a "Composition de la
    semaine" section with a textarea holding the current text (one field: `useState`, as AGENTS.md
    allows), a counter "n / 1000", "Enregistrer" (disabled while unchanged or over the limit),
    "Effacer" (shown only when a composition exists, behind a confirmation `AlertDialog`, since
    the text cannot be brought back), and a line "Écrite le 2 décembre par Alice Admin". No dialog
    around the textarea: the weekly gesture is type and save.
11. **No change to the shop search** and none to the seeder: the browser test writes its own
    composition on a seeded product.

### Seam: product composition (catalog module)

New `apps/api/src/modules/catalog/entities/product-composition.entity.ts` — the class only, no
other export (last task's lesson: an extra export from an entity file broke the real start).

```ts
@Entity({ tableName: 'productComposition' })
export class ProductComposition {
  @PrimaryKey({ type: 'uuid', defaultRaw: 'gen_random_uuid()' }) id!: string
  @OneToOne(() => Product, { owner: true, fieldName: 'productId' }) // unique by construction
  product!: Rel<Product>
  @Property({ type: 'text' }) text!: string
  @Property() writtenAt!: Date
  @ManyToOne(() => User, { fieldName: 'writtenByUserId' }) writtenByUser!: Rel<User>
  @Property() createdAt: Date = new Date()
  @Property({ onUpdate: () => new Date() }) updatedAt: Date = new Date()
}
```

New `apps/api/src/modules/catalog/product-composition.service.ts`, provided by `CatalogModule`
(the entity is added to its `forFeature` list):

```ts
@Injectable()
export class ProductCompositionService {
  constructor(private readonly em: EntityManager) {}

  /**
   * In one transaction: locks the product row (404 when unknown), then writes or replaces its
   * composition with the text, now, and the user. A text empty after the trim clears instead.
   * Returns the composition, or null when cleared.
   */
  async write(input: {
    productId: string
    text: string
    userId: string
  }): Promise<ProductComposition | null>

  /** Same lock, removes the row when there is one. 404 when the product is unknown. */
  async clear(productId: string): Promise<void>

  /** One query; `writtenByUser` populated only when asked (the admin side). */
  async findForProducts(
    productIds: readonly string[],
    options?: { withAuthor?: boolean },
  ): Promise<Map<string, ProductComposition>>
}
```

The text arrives already trimmed and bounded by the contract; `write` relies on that and only
branches on empty.

### Contracts

New `apps/api/src/modules/catalog/contracts/product-composition.contract.ts`:

```ts
export const COMPOSITION_MAX_LENGTH = 1000

export const productCompositionSchema = z.object({
  text: z.string(),
  writtenAt: z.date(),
  writtenByName: z.string().nullish(),
}).meta({ title: 'ProductComposition', description: 'The week's composition, admin view' })

export const shopProductCompositionSchema = productCompositionSchema
  .pick({ text: true, writtenAt: true })
  .meta({ title: 'ShopProductComposition', description: '… shop view, without its author' })

export const setProductCompositionSchema = z.object({
  text: z.string().trim().max(COMPOSITION_MAX_LENGTH),
}).meta({ title: 'SetProductComposition', description: '… an empty text clears it', examples: […] })
```

Each with its inferred type. `productDetailSchema` gains
`composition: productCompositionSchema.nullable()`; `shopProductSchema` gains
`composition: shopProductCompositionSchema.nullable()`.

### Mapper and controllers

- `CatalogMapper.toProductDetail(product, composition: ProductComposition | null = null)`.
- `CatalogMapper.toShopProduct(product, quantityOnHand = 0, composition: ProductComposition | null
= null)`, same third parameter on `toShopProductDetail`; `toShopProductsList(result, quantities,
compositionsByProduct = new Map())`. Defaults keep the existing mapper test as it is.
- `AdminProductsController` gets a private `readDetail(id)` (product detail plus its composition
  with author, mapped) used by every route returning the detail, and the two new routes.
- `ShopCatalogController`: the list reads `findForProducts(ids)` next to the stock levels; the
  detail reads it for the one id.

### Data model and migration

| Table                | Column                   | Meaning                                   |
| -------------------- | ------------------------ | ----------------------------------------- |
| `productComposition` | `id` uuid                | key                                       |
|                      | `productId` uuid, unique | the product, foreign key to `product`     |
|                      | `text` text              | the composition, trimmed, ≤ 1,000 chars   |
|                      | `writtenAt` timestamptz  | when it was last written                  |
|                      | `writtenByUserId` uuid   | the admin who last wrote it, FK to `user` |
|                      | `createdAt`, `updatedAt` | audit fields                              |

**One migration**, generated with `pnpm --filter=api db:migrate:create` against a scratch
database inside the disposable E2E Postgres (port 5434 after `docker ps`; never `.env`, whose
port 5111 belongs to another project), built first with `migration:up` from the existing
migrations, as the last task did. The Typist reads the SQL first, removes the eight
`*_search_idx` drop lines and the eight create lines and anything else not in the table above,
writes in the worklog what it removed, checks `up`, `down`, `up` again on the scratch database,
then `schema:update --dump` (only the search indexes and `normalize_search` may remain), and
drops the scratch database. `down()` drops the table. The tracked `.snapshot-grocery.json` stays
as the CLI leaves it for the real database name; any snapshot named after the scratch database
is deleted.

### SPA

All text in French in `apps/web-spa/app/lib/i18n/locales/fr/common.locales.fr.json`, the English
beside it in the `en` file, under `catalog.composition.*` and `shop.composition.*`.

- **Client**: regenerated with `packages/openapi-generator` (`node preprocess/index.js` then
  `openapi-ts`) against the API run with `NODE_ENV=development` and `E2E=false`.
- **Queries** (`features/catalog/utils/catalog-queries.ts`): `setProductComposition(id, body)` and
  `clearProductComposition(id)`; on success the page invalidates `['catalog']` and `['shop']`.
- **Date**: one helper `formatCompositionDay(writtenAt, locale, now = new Date())` in
  `features/common/lib/composition-date.ts` (Paris day, year only when not the current one), used
  by the three screens.
- **Admin** (`features/catalog/components/product-composition-section.tsx`, used by
  `product-detail-page.tsx`): decision 10. Test ids `product-composition`,
  `product-composition-text`, `product-composition-count`, `product-composition-save`,
  `product-composition-clear`, `product-composition-clear-confirm`, `product-composition-written`.
  Toasts "Composition enregistrée", "Composition effacée"; errors reuse `catalog.toasts.error`.
- **Shop page** (`shop-product-detail-page.tsx`): when `product.composition`, a block between the
  price and the description: a heading "Composition du 2 décembre" (`shop-product-composition-
date`) and the text in 18 px with `whitespace-pre-line` (`shop-product-composition-text`),
  whole block `shop-product-composition`. Nothing when null.
- **Card** (`product-card.tsx`): when `product.composition`, the mention of decision 8 in 16 px
  (`text-sm`, a short note next to a value), test id `shop-product-card-composition`. In the large
  and compact views it sits in the header under the name; in the list view under the price.

### Test order (vertical steps, each step's first failing test named)

Each step: the named test is written and run red before any production file of the step; the red
log's name and its error line go in the worklog at once.

1. **Admin seam: entity, service, routes, migration.** First failing test: in
   `apps/api/src/modules/catalog/tests/catalog.controller.e2e-spec.ts`, a new
   `describe('product composition')`, "admin-writes: an admin writes the composition; it comes
   back with the product, its date and its author, and the product version does not move". Then,
   same block: replacing changes the text, the date and the author (a second admin);
   `DELETE` clears it and the detail reads `null`; `DELETE` with none is 200; a blank text clears
   it; the text is trimmed and inner line breaks are kept; exactly 1,000 characters pass, 1,001
   answer 400; a member and a distributor get 403, no session 401; an unknown product 404; a
   malformed id 400; after a composition write, a full-form save with the version read before the
   write still succeeds (the point of the separate route). Then the migration.
2. **Shop read seam.** First failing test: in
   `apps/api/src/modules/catalog/tests/shop-catalog.controller.e2e-spec.ts`, "member-sees: the
   shop detail and list carry the composition text and date, never its author". Then: a product
   with none reads `composition: null` on both; a cleared one reads `null` again; the response has
   no `writtenByName` anywhere.
3. **Start the real API once** (`NODE_ENV=development E2E=false`, against the E2E database with
   the migration applied): it must start, and `GET /shop/products/:id` must answer. Then
   regenerate the client. Typecheck green.
4. **SPA, with its browser test first.** First failing test: new
   `apps/web-spa-e2e/tests/product-composition.spec.ts`, "un admin écrit la composition de la
   semaine et un membre la voit sur la fiche et sur la carte", written and run red before any SPA
   file. Then in the same file: "effacer la composition la retire de la boutique"; "un produit sans
   composition n'affiche rien de nouveau" (the seeded "Pommes Golden" has no
   `shop-product-composition` and no `shop-product-card-composition`). `resetDb` before each test;
   the admin context through `withRole('admin')`, the member through `newRolePage(browser,
'member')`. Then the screens above.
5. **Gates.** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e`, each in the
   background with its full log in the scratchpad (prefix `gro9-`), logs read in full. Format only
   the changed files, by name.

### Living docs (close step)

`apps/documentation/src/content/docs/project/lot-1-foundation.mdx`, catalog section: the
composition of the week (one per product, its own route so the form's version is untouched, the
shop shows text and date, never the author). The glossary, new section "Catalogue": "composition
of the week".

### Questions for the Architect

1. **Store the composition in a table of its own rather than in three columns of `product`?** The
   plan says yes (decision 1). A column on `product` written through the ORM raises the product's
   version, which is exactly what the spec's own route is meant to avoid; keeping it on `product`
   would mean writing it with a raw `update` that bypasses the ORM, which also leaves the loaded
   entity stale. The spec's architecture says "it lives on the product"; the plan reads that as
   "one per product, read with it", not "a column of the product table".
2. **A mention on the card, not an excerpt?** The spec allows either. The plan shows "Composition
   du 2 décembre" (decision 8): it keeps the cards level, and the text is one click away.

### Corrections at the reading

Architect, 2026-11-30:

- **Question 1: own table, yes.** "Lives on the product" means one per product, read with it. A
  column would bump the version that guards the full form, which the separate route avoids.
- **Question 2: a mention on the card, yes.** The full text stays on the product page.
- The "Effacer" confirmation is an in-app dialog, never a browser `confirm()`.
- No other correction. The plan departs from no human decision.

## Worklog

- 2026-11-30, Mason: read the reading list and the code listed above; wrote this plan. No code.
  The E2E stack is not running (`docker ps`: nothing on 5434, 1093, 1043). A container named
  `grocery-db-1` runs on 5112; nothing in this task uses it.

- 2026-11-30, Typist, step 1 red: wrote the `describe('product composition')` block in
  `apps/api/src/modules/catalog/tests/catalog.controller.e2e-spec.ts` (10 tests) before any
  production file. Red log `gro9-step1-red.log` (scratchpad): 10 failed, first error line
  "AssertionError: expected 404 to be 200" on the admin-writes test (the route does not exist).
  An earlier run used `.delete` on the test client, which is `.del`: a test typo, fixed, not the
  red.

- 2026-11-30, Typist, step 1 green: `ProductComposition` entity (class only), contract,
  `ProductCompositionService`, `PUT` and `DELETE admin/products/:id/composition`, `readDetail` on
  the admin controller, `composition` on the admin detail. Catalog controller spec 37 tests green
  (`gro9-step1-green.log`); whole API suite 50 files, 980 tests green (`gro9-step1-api-all.log`).
  One fix on the way: MikroORM 7 has no `em.removeAndFlush`; used `em.remove` then `em.flush`.
- 2026-11-30, Typist, step 1 migration `Migration20261130134755`: E2E stack started
  (`e2e:infra`, ports 5434, 1093, 1043 were free). Scratch database `gro9_mig` in the E2E Postgres,
  built with `migration:up` from the existing migrations, then `migration:create`. Removed from the
  generated SQL: the eight `drop index ..._search_idx` lines of `up()` and the eight
  `CREATE INDEX ..._search_idx` lines of `down()`. Nothing else changed except one comment line.
  Checked up, down, up on `gro9_mig`: all applied. `schema:update --dump` after up shows only the
  eight search-index drops and `drop function normalize_search`. `gro9_mig` dropped, and its snapshot
  `.snapshot-gro9_mig.json` deleted; tracked `.snapshot-grocery.json` untouched.

- 2026-11-30, Typist, step 2 red: wrote `describe('composition of the week')` (4 tests) in
  `apps/api/src/modules/catalog/tests/shop-catalog.controller.e2e-spec.ts` before any production
  change. Red log `gro9-step2-red.log`: 4 failed, first error line "AssertionError: expected
  undefined to deeply equal { text: 'Carottes\nPoireaux', ... }" (member-sees test).

- 2026-11-30, Typist, step 2 green: `composition` on `shopProductSchema` (so list and detail),
  mapper third parameters, shop controller reads `findForProducts`; author never mapped. Catalog
  specs 5 files, 102 tests green (`gro9-step2-green.log`); whole API suite 50 files, 984 tests green
  (`gro9-step2-api-all.log`); `tsc --noEmit` in `apps/api` clean.

- 2026-11-30, Typist, step 3: a database `gro9_real` in the E2E Postgres (5434), built with
  `migration:up` (the new migration applied) and seeded with `E2eSeeder`. Started the real API with
  `NODE_ENV=development E2E=false` and `DATABASE_*` set to that database, `API_PORT=3071` (log
  `gro9-api-real.log`). It started; `GET /api/shop/products/:id` answered 200 with
  `"composition":null`. Client regenerated (`node preprocess/index.js` then `openapi-ts`, with
  `API_URL=http://localhost:3071/api`, log `gro9-generate.log`): the four generated files changed.
  API stopped by its PID (34623); `gro9_real` dropped. `pnpm typecheck` green
  (`gro9-step3-typecheck.log`), the new browser spec included.

- 2026-11-30, Typist, step 4 red: wrote `apps/web-spa-e2e/tests/product-composition.spec.ts` (3
  tests) before any SPA file. Red log `gro9-step4-red.log`: the two writing tests fail with
  "Error: locator.fill: Test timeout of 45000ms exceeded" (the `product-composition-text` field does
  not exist yet); the third test (a product with none shows nothing new) passes, as it should: it
  guards against a regression and has nothing to fail on before the screens exist.

- 2026-11-30, Typist, step 4 green: admin section `product-composition-section.tsx` (textarea with
  `useState`, counter, save, clear behind an `AlertDialog`, "Écrite le ... par ..." line), shop
  block on the product page, card mention on the three views, date helper
  `composition-date.ts`, queries, French and English texts. The section is remounted by `key` when the
  saved composition changes, so the field follows the server. `product-composition.spec.ts`: 3 of 3
  green (`gro9-step4-green.log`).

- 2026-11-30, Typist, step 5 gates (logs in the scratchpad, read in full): `pnpm lint`
  `gro9-gate-lint.log` exit 0 (warnings only, none in my files); `pnpm typecheck`
  `gro9-gate-typecheck.log` exit 0; `pnpm test` `gro9-gate-test.log` exit 0 (API 50 files, 984
  tests; ui 136; i18n 15); `pnpm build` `gro9-gate-build.log` exit 0. `pnpm e2e`
  `gro9-gate-e2e.log`: 246 passed, 3 failed, exit 1. The three: (1) `accounting.spec.ts` period
  test (known flaky: expected "0.00 €", received "453.50 €"); (2) `distribution-screen.spec.ts`
  "trouve un adhérent par son nom": `POST /api/test/seed/reset` answered 500 in `beforeEach`
  (cause not found, the API output is not kept); (3) `distribution-wallet.spec.ts` "enregistre un
  chèque et un virement": `wallet-payment-method-transfer` click timed out, "element is not
  stable" then "detached from the DOM". (2) and (3) are not on the known flaky list. I reran the
  three files alone once (`gro9-e2e-rerun.log`): 17 of 17 passed. I did not edit any test. The
  new `product-composition.spec.ts` passed in the full run. The Step 5 box stays open: the full
  suite was not green in one run. Reported to the Mason.

- 2026-11-30, Mason, on the gate run: the seed reset that answered 500 in
  `distribution-screen.spec.ts` ran as test 124 of 249, with one worker. The composition tests
  ran later (209 to 211), so no composition row existed then. The reset truncates every public
  table with `CASCADE` (`test-seed.service.ts`), the new table included. The failure does not come
  from this task. The two unlisted failures go to the Architect as possible new flakes.

- 2026-11-30, Mason, review retouch (the exception "a retouch of a few lines" of
  `.agents/workflow.md`, step 5): the fixes of the review findings below, typed by the Mason.
  `pnpm --filter=api typecheck` and `pnpm --filter=web-spa typecheck` exit 0, `oxlint` on the
  catalog and shop folders exit 0 (`gro9-review-typecheck.log`, `gro9-review-lint.log`); the
  catalog API tests 5 files, 102 tests green (`gro9-review-catalog-tests.log`); the browser specs
  `product-composition`, `shop-catalog`, `catalog-products` 16 of 16 green on the E2E stack
  (`gro9-review-e2e.log`), stack torn down with `e2e:down` afterwards.

- 2026-11-30, Mason, close: spec criteria ticked against reality (`suite-green` left open), the
  lot 1 catalog section and the glossary updated, retro proposals in the spec, both documents
  archived, journal entry written. Every container and process started this session is stopped.

## Implementation Checkboxes

- [x] Step 1 red: admin composition test written and run red, log and error line in the worklog
- [x] Step 1 green: entity, service, contract, routes; catalog API tests green
- [x] Step 1 migration: generated on a scratch database, cleaned, up/down/up checked, dumped
- [x] Step 2 red: shop composition test written and run red
- [x] Step 2 green: shop contract and controller; whole API suite green
- [x] Step 3: real API started once; client regenerated; typecheck green
- [x] Step 4 red: `product-composition.spec.ts` written and run red before any SPA file
- [x] Step 4 green: admin section, shop block, card mention, i18n; the new browser tests green
- [ ] Step 5: lint, typecheck, test, build, e2e green, logs read in full (all green but the
      full browser run: 3 failures, green alone; see the worklog)

## Notes & Snippets

## Diff-Review Findings

`code-review` on `git diff staging...HEAD`, two fresh reviewers, 2026-11-30.

### Standards

1. **Two files not formatted** (the migration, `shop-product-detail-page.tsx`), against the
   AGENTS.md formatting rule. Fixed: both formatted by name.
2. **A hard-coded dash** as the author fallback in `product-composition-section.tsx`, against
   "no hardcoded strings" of `frontend.mdx`. Fixed: key `catalog.composition.unknownAuthor`
   ("auteur inconnu" / "unknown author").
3. **No JSDoc on the `ProductCompositionService` class** (`general.mdx`). Fixed.
4. **Duplicated code: `write` with an empty text repeated `clear`.** Fixed: one private
   `removeComposition`, used by both.
5. **Duplicated code: the shop shape of the composition built inline in the mapper.** Fixed: a
   `toShopProductComposition` method, beside `toProductComposition`.
6. **Duplicated code: the 1,000 limit copied in the SPA.** Answered: kept. A comment ties it to
   `COMPOSITION_MAX_LENGTH`; the API refuses anything longer with 400 whatever the screen does, and
   the limit is a product decision of the spec that does not move.
7. **Data clump: `quantityOnHand` and `composition` passed side by side to the shop mapper.**
   Answered: kept. It follows the existing pattern of the stock quantity; bundling them changes the
   signature of every shop mapper method and the mapper test, for no behaviour. Small, low-risk,
   not needed to deliver; worth doing if a third value joins them.
8. **`writtenByName` is `nullish` though the author is always loaded on the admin side.**
   Answered: kept. Changing it means regenerating the client for no behaviour; the fallback text
   of point 2 covers the null.

### Spec

1. **Living docs and journal entry missing.** Answered: they belong to the close step; done there.
2. **`suite-green` not met in one run.** Answered: three browser failures, all green when rerun
   alone, none on a screen this task touches; one (`accounting.spec.ts`) is on the known flaky
   list, two are not (`distribution-screen.spec.ts`, the seed reset answered 500;
   `distribution-wallet.spec.ts`, a click on an unstable button). See the worklog. Reported to the
   Architect; the box stays open.
3. **Scope beyond the letter of the spec** (the confirmation dialog, the year in an old date, the
   author shown on the admin page, the row lock). Answered: the dialog is the Architect's
   correction; the year and the lock are decisions 9 and 4 of the approved plan; the author is
   saved by `admin-writes` and showing it to the admin costs one line. Kept.
4. **The spec's architecture says "it lives on the product"; the code uses a table of its own.**
   Answered: the Architect ruled on it at the reading (question 1). The spec line itself is in a
   🧑 zone and is not changed by the Mason; whether to amend it, signed, is for the Architect.
5. **The heading "Corrections at the reading" appeared twice.** Fixed.
