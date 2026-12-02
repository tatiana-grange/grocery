# The pickup date, shown on the product — work

Created by the Mason at the plan step, 2026-11-30. Spec:
`project-management/archive/20261130-1808-product-pickup-date.spec.md`.

**Plan:** approved by the Architect on 2026-11-30, with the two rulings under "Questions for the Architect".

## Program Design

Read for this plan: the spec; the reading list of §C · Reading list of `.agents/project.md`
(README, documentation index, general, backend and frontend guidelines, constitution,
`CONTRIBUTING.md`, `.cursor/rules/`, the latest journal entries); the archived pair of the
vegetable basket composition as a model; `order-schedule.util.ts` and its spec;
`SupplierOrderScheduleService` and its spec's header; the supplier entity and contract; the
catalog and purchasing modules; the shop contract, `CatalogMapper` shop methods,
`CatalogService.listShopProducts` and `getShopProductDetail`, `ShopCatalogController`; the shop
controller test's setup; the SPA's product card, shop product page, stock notice, the date
helpers `composition-date.ts` and `next-order-format.ts`; the French locale file; the E2E seeder's
catalogue; the browser tests `product-composition.spec.ts` and `supplier-order-schedule.spec.ts`;
the documentation page `automatic-supplier-orders.mdx` and the glossary's headings.

### What the code says today (facts the plan builds on)

- **Which way the modules point.** Purchasing imports catalog files: the `Supplier` and `Product`
  entities, `order-schedule.util.ts`, `catalog.util.ts`, the product contract. Catalog imports
  nothing from purchasing. At the Nest level, `CatalogModule` imports `InventoryModule` only, and
  `PurchasingModule` imports `InventoryModule` and `EmailModule`, never `CatalogModule`.
  (Inventory already imports a purchasing entity, `ReceptionLine`, for the stock ledger.)
- **The run's "already sent" test** (`SupplierOrderScheduleService`, private `alreadySent`): an
  order of the supplier whose `sentAt` is at or after 00:00 Paris on the day of the distribution
  before the one being handled. Manual and automatic sends both set `sentAt` (`markSent`).
- **The run's "sending moment" test** (`findDueDistributions`): `now >= next.sendingAt`, where
  `next = nextDistribution(rule, now)`, the first distribution whose day starts after today
  (Paris).
- **A schedule that is off keeps its rule columns** (`Supplier.scheduleEnabled`, comment on the
  entity). `readOrderScheduleRule` returns null for an incomplete rule.
- **The shop reads** (`listShopProducts`, `getShopProductDetail`) populate `category` and
  `prices`, not `supplier`; `product.supplier.id` is readable without a populate. They filter
  `archivedAt: null` on the product only. Archiving a supplier archives its active products or is
  refused (`CatalogService`, supplier archive), so the spec's "an archived supplier's products are
  not in the shop" holds.
- **The shop controller** already adds per-page facts with one grouped read each (stock levels,
  compositions) and passes them to the mapper. The mapper's shop methods take them as positional
  defaults (`quantityOnHand = 0`, `composition = null`); no test calls them directly.
- **The SPA** formats Paris calendar days with `formatDistributionDay(day, locale)` in
  `features/catalog/utils/next-order-format.ts` ("ven. 4 déc.", `timeZone: 'UTC'` on
  `${day}T12:00:00Z`, so the day never shifts).
- The E2E seeder's producer "Ferme des Prés" has no schedule. Its products: "Panier de légumes du
  producteur" (`pre_order`), "Carottes en vrac" (`both`), "Pommes Golden" (`in_store`), among
  others.

**No final state.** The pickup date is computed on each read; nothing is stored, no status. The
AGENTS.md rule "A final status needs a reason" has nothing to apply to. **No schema change, no
migration.**

### Decisions this plan takes (the spec left them open)

1. **Where the rule lives.** The pure rule goes in `catalog/order-schedule.util.ts`, beside
   `nextDistribution`. The run's boundary ("since 00:00 Paris on the previous distribution day")
   moves there too, as `alreadySentSince`, and the run's private `alreadySent` calls it. Behaviour
   of the run is unchanged; its existing tests guard that. The shop and the run then share one
   boundary by construction, not by copy. _(Question 2.)_
2. **How the shop gets the "already sent" fact.** A new catalog service, `PickupDayService`, reads
   the last `sentAt` of each supplier in one grouped query on `SupplierOrder`, importing that
   entity class. `CatalogModule` does **not** import `PurchasingModule` or any purchasing service;
   there is no Nest module import and no runtime import cycle (`supplier-order.entity.ts` imports
   `supplier.entity.ts`, which imports nothing from purchasing). The one new arrow is a catalog
   file reading one purchasing entity, the way inventory already reads `ReceptionLine`.
   _(Question 1, with the alternatives weighed.)_
3. **One date per supplier, a fixed number of queries.** Per request, at most two extra queries,
   whatever the number of products or suppliers: one for the suppliers' schedules, one for their
   last sent orders. Products sold only from the shelf ask nothing. A page with no pre-order
   product, or with no supplier whose schedule is on, runs fewer.
4. **"Sending moment has passed" uses `>=`**, as the run does: at 8:00 sharp on Wednesday the date
   is already the distribution after. Between the sending moment and the run's next tick (up to
   five minutes), the shop already shows the later date while the run may still gather that
   pre-order; the member then gets the product earlier than told, never later.
5. **Moving on happens once, never twice.** After the next distribution, the one after it always
   has its sending moment on or after the next distribution day, which has not started, and its
   "already sent" window opens on that same future day. So the rule checks the next distribution
   and, if its order has left, returns the one after. The JSDoc says why; a unit test pins it.
6. **`scheduleActiveSince` plays no part.** A schedule switched on after this distribution's
   sending moment already has `now >= sendingAt`, so the date moves on, as the run skips it.
7. **Contract field: `preOrderPickupDay`**, nullable, on `shopProductSchema` (so list and
   detail). Named for the pre-order because a shelf product never has a date. It is null for an
   `in_store` product, for a supplier with no schedule or a schedule that is off, and for an
   incomplete rule. The shelf line needs no field: the screen reads `orderingMode`.
8. **The mapper takes one object for the shop extras** instead of a growing list of positional
   parameters (RO-RO, general guidelines): `{ quantityOnHand, composition, pickupDay }`. The
   in_store guard sits in the mapper, one place. The misplaced JSDoc above
   `toShopProductComposition` (it describes `quantityOnHand`) moves back to `toShopProduct`.
9. **No clock injection.** The controller passes `new Date()`; the service takes `now` as a
   parameter, as `runDue` does, so its tests use fixed instants. The controller test makes only
   clock-proof assertions (decision in the test order below).
10. **The date shown** is "vendredi 4 décembre": long weekday, day, long month, no year. A
    pickup date is at most about nine weeks ahead (a monthly rule moved on once), so it cannot be
    mistaken for another year. `formatDistributionDay` gains a `style: 'short' | 'long'` option
    (default `'short'`, so the supplier list is unchanged) and the shop uses `'long'`; no second
    formatter.
11. **Where the lines sit.** Card, large and compact views: in the header, under the name and the
    composition mention, so the header absorbs the extra lines and prices and buttons stay level
    across cards. List view: under the price, with the composition mention. Product page: right
    under the price and stock notice, before the composition block. Card text `text-sm` (16 px, a
    short note next to a value), page text `text-base` (18 px, a sentence the member reads).
    Lucide `CalendarDays` before the date line, `Store` before the shelf line. For a product sold
    both ways, the date line first, then the shelf line.
12. **The SPA query is not refreshed on the sending moment.** A shop page left open across
    Wednesday 8:00 shows the old date until its next fetch. Acceptable for a read-only line.

### Seam: pickup date of a supplier (pure, `catalog/order-schedule.util.ts`)

```ts
/**
 * From this instant on, a sent order of the supplier counts as the order of `distribution`:
 * 00:00 Paris on the previous distribution day. The automatic run's "already sent" test.
 */
export function alreadySentSince(rule: OrderScheduleRule, distribution: ScheduledDistribution): Date

/**
 * The distribution a pre-order placed at `now` joins: the next one, unless its order has left
 * (sending moment reached, or an order sent at or after `alreadySentSince`); then the one after.
 * Moving on once is enough: see decision 5.
 */
export function pickupDistribution(input: {
  rule: OrderScheduleRule
  now: Date
  /** The supplier's latest `sentAt`, or null when no order has ever left. */
  lastSentAt: Date | null
}): ScheduledDistribution

/** The pickup day (YYYY-MM-DD, Paris), or null when the schedule is off or incomplete. */
export function supplierPickupDay(input: {
  supplier: SupplierScheduleColumns & { scheduleEnabled: boolean }
  now: Date
  lastSentAt: Date | null
}): string | null
```

`pickupDistribution`: `next = nextDistribution(rule, now)`; if `now >= next.sendingAt` or
`lastSentAt >= alreadySentSince(rule, next)`, return `nextDistribution(rule, next.startsAt)`
(walks from the day after `next`); else `next`.

`SupplierOrderScheduleService.alreadySent` becomes
`sentAt: { $gte: alreadySentSince(rule, distribution) }`, nothing else changes in the run.

### Seam: the supplier facts for the shop (`catalog/pickup-day.service.ts`)

```ts
@Injectable()
export class PickupDayService {
  constructor(private readonly em: EntityManager) {}

  /**
   * The pickup day of each supplier whose schedule is on, keyed by supplier id. Suppliers with
   * no day are absent. At most two queries, whatever the number of ids.
   */
  async findPickupDays(supplierIds: readonly string[], now: Date): Promise<Map<string, string>>
}
```

1. Deduplicate the ids; none → empty map, no query.
2. `em.find(Supplier, { id: { $in }, scheduleEnabled: true, archivedAt: null }, { fields: [the
six schedule columns, scheduleEnabled] })`. Keep those whose `readOrderScheduleRule` is not
   null; none → empty map.
3. One grouped query on `SupplierOrder`: supplier id and `max(sentAt)`, where the supplier is in
   the kept ids and `sentAt` is not null, grouped by supplier (MikroORM query builder,
   `.execute()`; the Typist reads the column names off the entity).
4. For each kept supplier, `supplierPickupDay({ supplier, now, lastSentAt })`.

Provided by `CatalogModule` (providers list). Nothing exported.

### Seam: shop product read (contract, mapper, controller)

`contracts/shop-catalog.contract.ts`, inside `shopProductSchema`:

```ts
/** Null for a shelf-only product, and when the supplier has no schedule that is on. */
preOrderPickupDay: z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}$/)
  .nullable()
  .meta({
    description:
      'The Paris calendar day (YYYY-MM-DD) a pre-order placed now is picked up: the next ' +
      "distribution of the supplier whose order has not left. Null for a product sold only " +
      'from the shelf, or when the supplier has no schedule that is on.',
    examples: ['2026-12-04'],
  }),
```

`CatalogMapper`:

```ts
interface ShopProductExtras {
  quantityOnHand?: number
  composition?: ProductComposition | null
  /** The supplier's pickup day; ignored for an `in_store` product. */
  pickupDay?: string | null
}
toShopProduct(product: Product, extras: ShopProductExtras = {}): ShopProduct
toShopProductDetail(product: Product, extras: ShopProductExtras = {}): ShopProductDetail
toShopProductsList(
  result: ProductsListResult,
  extras: {
    quantityOnHandByProduct?: ReadonlyMap<string, number>
    compositionByProduct?: ReadonlyMap<string, ProductComposition>
    pickupDayBySupplier?: ReadonlyMap<string, string>
  } = {},
): ShopProductsList
```

`preOrderPickupDay: product.orderingMode === 'in_store' ? null : (extras.pickupDay ?? null)`.

`ShopCatalogController` injects `PickupDayService`:

- list: `findPickupDays(ids of the page's products whose orderingMode is not 'in_store', mapped
to product.supplier.id, new Date())`, next to the stock and composition reads;
- detail: the same with the one product (an empty list when it is `in_store`).

### SPA

- **Client**: regenerated with `packages/openapi-generator` (`node preprocess/index.js` then
  `openapi-ts`) against the real API started with `NODE_ENV=development` and `E2E=false`, as the
  last task did (step 4 below).
- **Formatter**: `formatDistributionDay(day, locale, style = 'short')` in
  `features/catalog/utils/next-order-format.ts`; `'long'` gives `weekday: 'long', month: 'long'`.
- **Component**: new `features/shop/components/pickup-lines.tsx`, one export,
  `PickupLines({ product, size }: { product: ShopProduct; size: 'sm' | 'base' })`. Renders, in
  order: the date line when `product.preOrderPickupDay` (test id `shop-pickup-date`), the shelf
  line when `orderingMode` is `in_store` or `both` (test id `shop-pickup-shelf`); nothing when
  neither. Wrapper test id `shop-pickup`, only rendered when a line exists.
- **Card** (`product-card.tsx`): `<PickupLines size="sm" />` per decision 11, in the three views.
- **Page** (`shop-product-detail-page.tsx`): `<PickupLines size="base" />` under the price block.
- **i18n**, `common.locales.fr.json` and `common.locales.en.json`, under `shop.pickup`:

  | Key                    | French                                   | English                              |
  | ---------------------- | ---------------------------------------- | ------------------------------------ |
  | `shop.pickup.preOrder` | `À retirer le {{date}}`                  | `Pick up on {{date}}`                |
  | `shop.pickup.shelf`    | `Disponible à la prochaine distribution` | `Available at the next distribution` |

  `{{date}}` is `formatDistributionDay(day, i18n.language, 'long')`: « vendredi 4 décembre ».

### Test order (vertical steps, each step's first failing test named)

Each step: the named test file is written and run red before any production file of the step;
the red log's name and its first error line go in the worklog at once. Logs in the scratchpad,
prefix `gro7-`.

1. **The pure rule.** First failing test: in
   `apps/api/src/modules/catalog/tests/order-schedule.util.spec.ts`, new
   `describe('pickupDistribution')`, "next-open-distribution: weekly on Friday, sent Wednesday
   8:00; on Monday 30 November 2026 the pickup is Friday 4 December". Then, same rule:
   - Wednesday 2 December 07:59 Paris → 4 December; 08:00 sharp → 11 December; 09:00 → 11
     December (after-sending-moves-on);
   - last order sent Friday 27 November 00:30 Paris (Thursday 26 November 23:30 UTC) → 11
     December; sent Thursday 26 November 23:30 Paris (22:30 UTC) → 4 December: the Paris day
     boundary of the "already sent" window (order-already-gone-moves-on, paris-day);
   - an order sent Saturday 28 November, after Friday's distribution → 11 December (a manual send
     between two distributions counts for the next one);
   - order gone and sending moment passed together → still 11 December, never 18 (decision 5);
   - the monthly flour rule of the existing spec: on 30 November → 4 December; on 2 December
     09:00 → 1 January 2027.
     Then `describe('alreadySentSince')`: for 4 December, 00:00 Paris on 27 November
     (`2026-11-26T23:00:00.000Z`). Then `describe('supplierPickupDay')`: schedule on → `'2026-12-04'`;
     schedule off with the rule filled → null; on with an incomplete rule → null
     (no-schedule-no-date). Then the run's `alreadySent` switches to `alreadySentSince`, and the
     existing `purchasing/tests/supplier-order-schedule.service.spec.ts` must stay green unchanged
     (no red for that refactor: it is guarded by the run's existing tests, which already cover
     "already sent").
2. **The supplier facts, against a real database.** First failing test: new
   `apps/api/src/modules/catalog/tests/pickup-day.service.spec.ts` (real database through
   `createTestOrm`, as `supplier-order-schedule.service.spec.ts` does; fixed instants, never the
   clock), "order-already-gone-moves-on: an order of the supplier sent on Friday 27 November
   moves the pickup from 4 to 11 December". Then: no sent order → 4 December; an order sent
   Thursday 26 November → 4 December; a draft order (no `sentAt`) → 4 December; a supplier whose
   schedule is off is absent; two suppliers with different rules get each their day; an empty id
   list runs no query.
3. **The shop read.** First failing test: in
   `apps/api/src/modules/catalog/tests/shop-catalog.controller.e2e-spec.ts`, new
   `describe('pickup day')`, "a pre-order product of a supplier whose schedule is on carries its
   pickup day, on the list and on the detail". The clock is real here, so the assertions hold
   whatever the day: the value is a `YYYY-MM-DD` calendar day, a Friday (the rule's weekday),
   after today in Paris and at most 14 days ahead, the same on list and detail, and equal to
   `supplierPickupDay` called by the test with the supplier's columns, `new Date()` and no sent
   order. The schedule is written on the supplier through the entity manager. Then:
   - no schedule, and a schedule off with its rule filled → `preOrderPickupDay: null`, every
     other field as before (no-schedule-no-date);
   - an `in_store` product of that supplier → null; a `both` product → the day;
   - **fixed queries**: spy on the app's connection (`app.get(MikroORM).em.getConnection()`,
     method `execute`; the Typist first checks that the spy counts more than zero on a plain list
     request, otherwise the test is vacuous; if `execute` is not where every query passes, it uses
     the connection's `logQuery`). Count the queries of `GET /shop/products` with one pre-order
     product of one scheduled supplier, then add eleven more pre-order products of that supplier,
     two more scheduled suppliers with a product each, and sent orders for all three: the count is
     the same.
4. **Start the real API once** (`NODE_ENV=development E2E=false`, against a database in the E2E
   Postgres on 5434, migrated and seeded with `E2eSeeder`, after `docker ps`): it must start, and
   `GET /api/shop/products` must answer with `preOrderPickupDay`. Then regenerate the client.
   `pnpm typecheck` green. Stop the API by its PID and drop the database.
5. **The screens, with their browser test first.** First failing test: new
   `apps/web-spa-e2e/tests/shop-pickup-date.spec.ts`, "un membre voit la date de retrait d'un
   produit en précommande sur la carte et sur la fiche", written and run red before any SPA file.
   The admin sets "Ferme des Prés" to every Friday, sent Wednesday at 8 h, through the supplier
   schedule form (the steps of `supplier-order-schedule.spec.ts`); the member's card of "Panier de
   légumes du producteur" and its page show `shop-pickup-date` matching
   `/^À retirer le vendredi \d{1,2}(er)? \S+$/`, and no `shop-pickup-shelf`. Then, same file:
   - "un produit sur stock dit « Disponible à la prochaine distribution »": "Pommes Golden", card
     and page, no schedule set; no `shop-pickup-date`;
   - "un produit vendu des deux façons montre les deux lignes": after the schedule, "Carottes en
     vrac" shows both, the date first;
   - "sans rythme, un produit en précommande n'a pas de ligne de retrait": "Panier de légumes du
     producteur" with the seeded supplier has no `shop-pickup`. This one guards against a
     regression and may pass before the screens exist; the red comes from the three above.
     `resetDb` before each test; admin through `withRole('admin')`, member through
     `newRolePage(browser, 'member')`. Then the formatter option, `PickupLines`, the card, the page,
     the two locale files.
6. **Gates.** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e`, each in the
   background with its full log in the scratchpad, logs read in full. `docker ps` before `pnpm
e2e`. Format only the changed files, by name, a few at a time.

### Living docs (close step)

- `apps/documentation/src/content/docs/project/automatic-supplier-orders.mdx`: a new section "The
  pickup date in the shop", after "The automatic run": the date a pre-order joins, the two ways it
  moves on (sending moment, an order already gone, same test as the run), no date when the
  schedule is off, the shelf line with no date, one date per supplier per page. One line in "The
  rhythm of a supplier" pointing to it. The front matter `description` gets "and the pickup date
  the shop shows"; quoted if it holds a colon. Documentation build run.
- `glossary.mdx`, section "Purchasing": "pickup date".
- `INDEX.md`: the page's line follows its new description.

### Questions for the Architect

1. **The shop reads `SupplierOrder` through the entity class: accept?** This keeps the Nest
   modules one way (catalog never imports `PurchasingModule` or a purchasing service; purchasing
   keeps importing catalog files), and there is no import cycle at run time. It is still the first
   catalog file to import a purchasing file. Alternatives weighed and rejected:
   - _a port in catalog, implemented in purchasing, bound by a global module_: no file arrow from
     catalog to purchasing, but every test module that imports `CatalogModule` (catalog,
     distribution and others) would need the binding too, for one query;
   - _a raw SQL query on the `supplierOrder` table from catalog_: no import, but the coupling hides
     in a string and a rename breaks only at run time;
   - _a "last order sent at" column on the supplier, written by `markSent`_: no cross read, no
     extra query, but a migration, a backfill and a change in purchasing's write path, which the
     spec keeps out ("Any change to … the automatic run").
2. **The run's private `alreadySent` calls the shared `alreadySentSince`.** A two-line refactor
   in the run file, behaviour unchanged and covered by its existing tests. The spec excludes "any
   change to … the automatic run"; the plan reads that as "no change in what it does". Without it,
   the shop would copy the boundary instead of sharing it.

No conflict with the spec's 🧑 zones: every acceptance criterion is kept as written.

**Rulings — Architect, 2026-11-30.**

1. Accepted: `PickupDayService` reads the `SupplierOrder` entity class. Catalog never imports
   `PurchasingModule` or a purchasing service; inventory already reads `ReceptionLine` the same
   way. The JSDoc of the service says why it reads a purchasing entity.
2. Accepted: the run's `alreadySent` calls the shared `alreadySentSince`. The spec's exclusion
   "any change to … the automatic run" means no change in what the run does; a refactor that keeps
   its behaviour, guarded by its existing tests, is within it. The close report names it for the
   human.

## Worklog

- 2026-11-30, Mason: read the reading list and the code listed above; wrote this plan. No code.
  `docker ps`: nothing on 5434, 1093, 1043. A container named `grocery-db-1` runs on 5112; this
  task does not use it.

- 2026-11-30, Typist: step 1 red. Wrote the `pickupDistribution`, `alreadySentSince` and
  `supplierPickupDay` tests in `order-schedule.util.spec.ts` before any production file. Ran them:
  10 failed, 35 old ones passed. Log: `gro7-step1-red.log`. First error line: `TypeError:
pickupDistribution is not a function` (first failing test: "next-open-distribution: weekly on
  Friday ...").
- 2026-11-30, Typist: step 1 green. Added `alreadySentSince`, `pickupDistribution` and
  `supplierPickupDay` to `order-schedule.util.ts`. The run's `alreadySent` now calls
  `alreadySentSince` (its unused imports removed). Util spec: 45 of 45 pass
  (`gro7-step1-green.log`). The run's spec, unchanged: 17 of 17 pass (`gro7-step1-run.log`; the
  "refused" error lines in it are the failed-send cases it tests on purpose).
- 2026-11-30, Typist: step 2 red. Wrote `pickup-day.service.spec.ts` (real database) before the
  service. Ran it: the file fails to load. Log: `gro7-step2-red.log`. First error line: `Error:
Cannot find module '../pickup-day.service' imported from .../pickup-day.service.spec.ts`.
- 2026-11-30, Typist: step 2 green. Added `PickupDayService` (JSDoc says why it reads the
  purchasing entity `SupplierOrder`) and listed it in `CatalogModule` providers. The grouped
  query needed a raw fragment, `max(so."sentAt")`: the first two tries failed (a column name
  that does not exist, then a bad `max(` reading). Spec: 8 of 8 pass (`gro7-step2-green.log`).
  No migration.
- 2026-11-30, Typist: step 3 red. Added `describe('pickup day')` (four tests) to
  `shop-catalog.controller.e2e-spec.ts` before any production file of the step. Ran it: 3 failed,
  22 old ones passed. Log: `gro7-step3-red.log`. First error line: `TypeError: .toMatch() expects
to receive a string, but got undefined` (first test, the date is not on the response yet). The
  fourth test, "fixed queries", already passes before the code: the spy counts more than zero on
  a plain list (checked inside the test, `expect(before).toBeGreaterThan(0)`), but with no date
  query yet the count cannot grow. So its red cannot come from this step; it guards against a
  query per product or per supplier. I kept `execute` on the app's connection: it counts.
- 2026-11-30, Typist: step 3 green. Contract field `preOrderPickupDay` on `shopProductSchema`;
  the mapper's shop methods take one extras object, the `in_store` guard sits in `toShopProduct`
  and the misplaced JSDoc is back above `toShopProduct`; `ShopCatalogController` asks
  `PickupDayService` once per request (list: ids of the page's non-shelf products; detail: the one
  product). Shop spec: 25 of 25 pass (`gro7-step3-green.log`). The whole API suite is run in the
  background (`gro7-step3-api-suite.log`): every package's tests ran, the API part 51 files and
  1006 tests, all passed.
- 2026-11-30, Typist: step 4. `docker ps` first: nothing on 5434, 1093, 1043 (other projects
  run on other ports; I touched none). Started the E2E stack (`e2e:infra`), made the scratch
  database `gro7_real` in its Postgres, ran `migration:up` and `E2eSeeder` on it (log
  `gro7-step4-migrate.log`; `migration:up` left a stray `.snapshot-gro7_real.json`, deleted).
  Started the real API with `NODE_ENV=development E2E=false`, `API_PORT=3071` and `DATABASE_NAME`
  set to that database, never `.env` (log `gro7-api-real.log`). It started, and
  `GET /api/shop/products` answered 200 with `preOrderPickupDay: null` on the 14 seeded products;
  the log shows the one extra query on the supplier schedules (the seeded producer has none, so
  no order query). Client regenerated (`gro7-generate.log`): `types.gen.ts` and `zod.gen.ts`
  changed, only by the new field. API stopped by its PID (39252, and its parents 39224 and
  39233); `gro7_real` dropped. `pnpm typecheck` green (`gro7-step4-typecheck.log`, exit 0). The E2E
  stack stays up for steps 5 and 6 and is torn down at the end.
- 2026-11-30, Typist: step 5 red. Wrote `apps/web-spa-e2e/tests/shop-pickup-date.spec.ts` (four
  tests) before any SPA file. Ran it alone: 3 failed, the fourth ("sans rythme ...") passed as the
  plan said it may, plus the auth setup (2 passed). Log: `gro7-step5-red.log`. First error line:
  `Error: expect(locator).toHaveText(expected) failed` ... `Error: element(s) not found` on
  `shop-pickup-date` of the card of "Panier de légumes du producteur". The schedule form steps
  worked: the failure comes from the missing screen line.
- 2026-11-30, Typist: step 5 green. `formatDistributionDay` got the `style` option (default
  `'short'`); new `pickup-lines.tsx`; `PickupLines` in the card (large, compact and list views)
  and under the price on the product page; `shop.pickup` in both locale files. The new browser
  spec: 5 passed, which is the four tests plus the auth setup (`gro7-step5-green.log`).
- 2026-11-30, Typist: step 6 gates, logs read in full in the scratchpad. `pnpm lint`
  `gro7-gate-lint.log` exit 0 (warnings only, none in my files). `pnpm typecheck`
  `gro7-gate-typecheck.log` exit 0. `pnpm test` `gro7-gate-test.log` exit 0 (API 51 files, 1006
  tests; ui 136; i18n 15). `pnpm build` `gro7-gate-build.log` exit 0. `pnpm e2e`
  `gro7-gate-e2e.log`: 253 passed, exit 0, no flaky test needed a rerun. `docker ps` before it:
  nothing foreign on 5434, 1093, 1043. After the run the E2E stack was torn down (`e2e:down`);
  no process of mine is left (ports 3060, 5273, 3071 free). Not done by me, left for the close
  step: the living docs listed above, and the documentation build.

- 2026-11-30, Mason, review retouch (the exception "a retouch of a few lines" of
  `.agents/workflow.md`): the fixes of the review findings below, typed by the Mason.
  `isPreOrderable` in `catalog.util.ts`; `ShopProductsListExtras` and two JSDoc lines in the
  mapper; `PickupLinesProps`; the both-modes list check in the API test; the French months in the
  browser test's date line. `pnpm typecheck` exit 0 (`gro7-review-typecheck.log`); `oxlint` on the
  catalog and shop folders exit 0 (`gro7-review-lint.log`); catalog API tests and the run's spec, 7
  files, 141 tests green (`gro7-review-api.log`); browser specs `shop-pickup-date`,
  `shop-catalog`, `product-composition`, 15 passed on the E2E stack (`gro7-review-e2e.log`;
  `docker ps` first, nothing foreign on 5434, 1093, 1043; stack torn down with `e2e:down`).
  Then `pnpm lint`, `pnpm test` (API 51 files, 1006 tests; ui 136; i18n 15) and `pnpm build`
  again, all exit 0 (`gro7-close-lint.log`, `gro7-close-test.log`, `gro7-close-build.log`). The
  full browser suite was not rerun after the retouch: the retouch changed no screen output, and
  the three browser specs that show the shop passed.
- 2026-11-30, Mason, close: living docs written (`automatic-supplier-orders.mdx`, new section
  "The pickup date in the shop"; glossary "Pickup date"; `INDEX.md` line), documentation build
  exit 0 (`gro7-docs-build.log`, 91 pages). Spec criteria ticked against the gate logs, retro
  proposals and the note on the run's refactor in the spec, both documents archived, journal entry
  written. Nothing started this session is left running.

## Implementation Checkboxes

- [x] Step 1 red: `pickupDistribution` tests written and run red, log and error line in the worklog
- [x] Step 1 green: `alreadySentSince`, `pickupDistribution`, `supplierPickupDay`; the run uses
      `alreadySentSince`; util and run specs green
- [x] Step 2 red: `pickup-day.service.spec.ts` written and run red
- [x] Step 2 green: `PickupDayService`; its spec green
- [x] Step 3 red: shop `describe('pickup day')` written and run red
- [x] Step 3 green: contract field, mapper extras, controller; whole API suite green
- [x] Step 4: real API started once; client regenerated; typecheck green
- [x] Step 5 red: `shop-pickup-date.spec.ts` written and run red before any SPA file
- [x] Step 5 green: formatter option, `PickupLines`, card, page, locales; the new browser tests green
- [x] Step 6: lint, typecheck, test, build, e2e green, logs read in full

## Notes & Snippets

## Diff-Review Findings

`code-review` on `staging...HEAD`, 2026-11-30, two reviewers at the frontier tier (Standards,
Spec). Mason's answer for each finding. Fixes typed by the Mason as a review retouch (a few
lines).

### Standards

1. **Shelf line at 16 px on cards** (frontend.mdx, text sizes). _Answered, kept._ On a card it
   is a short note beside the price and the stock line, like the date line and the stock notice.
   On the product page both lines are 18 px.
2. **No JSDoc on `toShopProductDetail` and `toShopProductsList`**, whose signatures changed.
   _Fixed:_ one line each.
3. **Inline object types** for the list extras and the `PickupLines` props (prefer interfaces).
   _Fixed:_ `ShopProductsListExtras` in the mapper (this also answers the "data clumps" smell:
   the per-product and per-page extras now sit side by side, named), `PickupLinesProps` in the
   component.
4. **Comment repeating the code** in the shop controller ("Shelf-only products ask nothing").
   _Fixed:_ removed; "one date per supplier of the page, never per product" stays.
5. **`logger.error` rewrapped in the run.** _Answered, kept:_ `oxfmt` rewrapped the line when
   the Typist formatted the file it changed; the line was over the width on `staging`. Reverting it
   would leave the file unformatted.
6. **"An in-store product has no pickup day" written three times** (smell: duplicated code).
   _Fixed:_ `isPreOrderable(orderingMode)` in `catalog.util.ts`, used by the mapper and both
   controller routes. The SPA's `onShelf` is the opposite fact (the shelf line) and stays.
7. **The supplier checked twice** (service filter, then `supplierPickupDay`). _Answered, kept:_
   the service filter spares the order query for suppliers with no rule; `supplierPickupDay` is
   the pure rule and keeps its own guard, which its unit tests prove.
8. **Pickup day as a plain string** (primitive obsession, low). _Answered, kept:_ the same
   `YYYY-MM-DD` string as `distributionDay` in the supplier contract.

### Spec

1. **Living docs and journal missing.** Expected at the close; written at the close.
2. **paris-day: the month word is not checked**, no unit test of the `'long'` style. _Fixed in
   part:_ the browser test's date line now names the twelve French months. The SPA has no unit
   test runner, so the formatter stays covered by the browser test.
3. **both-modes: the API test checks the detail only.** _Fixed:_ it also checks the list carries
   the same day.
4. **`logger.error` rewrap in a file out of scope.** Same answer as Standards 5.
5. **`archivedAt: null` in the service's supplier query.** _Answered, kept:_ matches "An archived
   supplier's products are not in the shop", costs nothing.
6. **The "already sent" query exists twice** (the run counts, the shop takes the latest send),
   and catalog now imports a purchasing file. _Answered:_ the Architect's ruling 1 accepted the
   entity read; the boundary itself is shared (`alreadySentSince`), so the two can only drift if
   someone changes what "sent" means in one query. The documentation page says the shop and the
   run share the boundary.
7. **Texts in the SPA's `common.locales.*.json`, not literally `@grocery/i18n`.** _Answered:_ that
   is how `@grocery/i18n` is used across the SPA; every shop text lives there.
