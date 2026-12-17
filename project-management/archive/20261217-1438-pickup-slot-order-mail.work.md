# The supplier order, e-mailed to the members who collect it — work

Created by the Mason at the plan step, 2026-12-17. Spec:
`project-management/archive/20261217-1438-pickup-slot-order-mail.spec.md`.

**Plan:** approved by the Architect, 2026-12-17 14:55, with the corrections below ("Corrections at the reading").

## Program Design

Read for this plan: the spec, the reading list of §C · Reading list of `.agents/project.md` (what to
read at the start), and the code of the participation, purchasing, catalog and email modules with
their tests, the slot and supplier screens, the E2E seeder and the mail browser test.

### What the code says today

- **Commits.** `ParticipationService.signUp` and `updateSlot`, and `PurchasingService.send`, each
  open and commit their own transaction. A call placed after it runs after the commit.
- **The automatic run** collects its mails in `AfterCommit` and sends them in `notifyAfterCommit`.
  A supplier that throws never reaches that point, so nothing leaves for a rolled-back order.
- **`markSent`** is called from two places only: `send` and `sendDue`. It stamps `new Date()`.
- **`closedAt`** is set both when an order is received in full and when it is closed by hand. A
  partial reception leaves the order `sent` with no `closedAt`.
- **`nextDistribution(rule, instant)`** already means "the first distribution whose day starts after
  the instant": the spec's bound, with nothing to add.
- **The module graph has no cycle.** Participation imports members, which imports wallet and email.
  None of them imports purchasing. Purchasing can import participation.
- **Member slots are built from admin slots.** `toMemberSlot` spreads `toAdminSlot`, so a supplier
  added to the admin slot would also reach the members. The spec leaves that out.
- **Slot page and slot list.** The edit form opens from the slot page only. The list only creates.
- **`createSupplier` and `updateSupplier`** drop null values; only `contactEmail` has its own line.
- **The E2E seed** holds a supplier with an order already sent (`Fournisseur Mail E2E`) and one with
  pending pre-orders, no address and no sent order (`Fournisseur Achats E2E`).

**No new final state.** No status is added. The lock is computed on each read and can be undone: it
goes away when the last sign-up leaves.

### The two points the spec's Notes asked for

1. **The run's instant and `sentAt`.** `markSent` takes the moment as an input. `runDue(now)` passes
   its `now`; `send` passes `new Date()`. In production the run's `now` is the tick's clock, so
   `sentAt` moves by the seconds the pass takes. In the tests `sentAt` and the slots then live on
   the same fixed calendar. Rejected: a clock injected in `PurchasingService`, which would give the
   run two clocks.
2. **Clearing the contact fields.** In `updateSupplier`, `contactName`, `contactPhone` and `address`
   follow the `contactEmail` rule: `null` clears, a missing field keeps the value. The four go
   through one loop. The form sends an emptied field as `null`.

### Decisions this plan takes

1. **One pure rule, read in both directions.** `findOrdersOfSlot` calls `findSlotsOfOrder` for each
   order. There is one definition, so the send and the sign-up cannot disagree.
2. **Reads after the commit are fresh.** The mail service reads with `disableIdentityMap: true`. The
   request's entity manager may hold an older copy of the slot or the order. This is what keeps
   the "never zero times" promise: whichever of the sign-up and the send commits last reads the
   other one. The option keeps the open transaction (checked in MikroORM 7.1.4's `EntityManager`),
   so the lock check can use it too.
3. **The mails leave from the services, not the controllers,** like the existing admin notices. Any
   later caller of `signUp` gets the mail too.
4. **One e-mail per order and per sign-up.** A member on two slots of the same day gets one e-mail
   for each, because each gives its own times.
5. **All members at once** (`Promise.allSettled`), as the admin notices do. A slow address does not
   hold the others.
6. **The lock is computed for the slot page only.** The list does not need it and would pay two
   queries per row.
7. **The supplier is checked only when it changes.** Unknown: 404. Archived: 409,
   `supplier_archived`. So a slot whose supplier was archived since stays editable.
8. **Refusal order in `updateSlot`:** ended, cancelled, times, places, then supplier. The existing
   answers do not move.
9. **Shared pieces are moved, not copied:** the "mail every admin, never reject" body of
   `SupplierOrderNoticeService.run`, the back-office order address, the quantity unit in French, and
   the list of lines of the order template. Behaviour unchanged, guarded by the existing tests. The
   wallet's notice service mixes members and admins, so it stays as it is.
10. **Quantities are written as in the supplier's e-mail** ("1.5 kg", with a dot), so both mails of
    one order read the same.
11. **`address` is one line of text,** 300 characters at most, in a plain input.

### Schema and migration

| Table      | Column            | Meaning                                                            |
| ---------- | ----------------- | ------------------------------------------------------------------ |
| `slot`     | `supplierId` uuid | nullable, indexed, foreign key to `supplier`, `on delete set null` |
| `supplier` | `address` text    | nullable, where the order is collected                             |

On the entities: `Slot.supplier?: Rel<Supplier>` (`@ManyToOne`, `fieldName: 'supplierId'`,
`@Index()`), as `Supplier.referent` is declared; `Supplier.address?: string`.

**One migration**, generated with `pnpm --filter=api db:migrate:create` against a scratch database in
the disposable E2E Postgres (port 5434, after `docker ps`; never `.env`), built first with
`migration:up`. Expected SQL: one `add column` per table, one index, one foreign key, and the reverse
in `down()`. The Typist reads it first, removes the eight `*_search_idx` drop lines, the eight create
lines and anything else not in the table above, and writes in the worklog what was removed. Then
`up`, `down`, `up`, and `schema:update --dump`. The scratch database and its own snapshot file are
deleted; `.snapshot-grocery.json` is not touched.

### Seam: slots of an order (pure, new `participation/slot-order.util.ts`)

```ts
export interface SupplierSlotFacts {
  id: string
  startsAt: Date
  cancelledAt?: Date | null
}
export type SupplierRhythm = SupplierScheduleColumns & { scheduleEnabled: boolean }

/** The live slots of the first Paris day that has one starting after the send, within the bound. */
export function findSlotsOfOrder<S extends SupplierSlotFacts>(input: {
  sentAt: Date
  supplier: SupplierRhythm
  slots: readonly S[]
}): S[]

/** The sent orders that belong to the slot: the same rule, read the other way. */
export function findOrdersOfSlot<O extends { sentAt?: Date | null }>(input: {
  slotId: string
  supplier: SupplierRhythm
  slots: readonly SupplierSlotFacts[]
  orders: readonly O[]
}): O[]
```

`findSlotsOfOrder`: keep the slots not cancelled with `startsAt > sentAt`. When the rhythm is on and
complete (`readOrderScheduleRule`), keep those whose `toParisDay(startsAt)` is at most
`nextDistribution(rule, sentAt).distributionDay`. Return every slot of the earliest Paris day left.
It never reads the current time.

### Seam: the link read from the database (new `participation/slot-order.queries.ts`)

Plain functions that take the entity manager, like `findAdminAddresses`, so `updateSlot` can call
them inside its transaction.

```ts
/** The slots an order belongs to, with their sign-ups, members and users. Fresh read. */
export async function loadSlotsOfOrder(em: EntityManager, order: SupplierOrder): Promise<Slot[]>

/** The orders that left and belong to the slot, oldest first. Fresh read. */
export async function loadOrdersOfSlot(em: EntityManager, slotId: string): Promise<SupplierOrder[]>
```

`loadOrdersOfSlot`: no supplier on the slot gives an empty list. Otherwise the supplier's orders with
`sentAt` before the slot's start, then the supplier's live slots that start after the oldest of them
and no later than this slot. Later slots cannot change the answer. Three queries at most.

### Seam: the e-mails to members (new `participation/slot-order-mail.service.ts`)

```ts
@Injectable()
export class SlotOrderMailService {
  constructor(em: EntityManager, email: EmailService)

  /** After a send has committed: every member of the order's slots. Never rejects. */
  async notifyOrderSent(orderId: string): Promise<void>
  /** After a sign-up has committed: this member, each order of the slot still `sent`. Never rejects. */
  async notifySignUp(input: { slotId: string; memberId: string }): Promise<void>
  /** After a supplier was attached: every member of the slot, the same orders. Never rejects. */
  async notifySupplierAttached(slotId: string): Promise<void>
}
```

All three end in one private `deliver({ order, slots })`. It renders and sends one mail per sign-up,
to `realAddress(member.user)`, and collects `{ slot, member, reason: 'no_address' | 'mail_error' }`.
If the list is not empty, it sends one alert for that order. Provided and exported by
`ParticipationModule`, which now imports `EmailModule`. The JSDoc says why it reads purchasing's
`SupplierOrder` entity, as `PickupDayService` does.

**Callers.**

- `PurchasingService.send`: after the transaction, outside the `try` that handles `OrderMailError`.
- `SupplierOrderScheduleService`: `AfterCommit` gains `sentOrderIds: string[]`, filled after each
  `markSent`; `notifyAfterCommit` calls `notifyOrderSent` for each, before the admin summary.
- `ParticipationService.signUp`: after the transaction, for both routes.
- `ParticipationService.updateSlot`: after the transaction, only when the supplier changed to another
  supplier.
- `PurchasingModule` imports `ParticipationModule`.

```ts
markSent(
  order: SupplierOrder,
  input: { mode: SupplierOrderSentMode; sentTo: string | null; sentAt: Date },
): void
```

### Seam: slot routes (contract, service, mapper)

- `slotInputSchema` gains `supplierId: z.string().uuid().nullish()`. Left out or null: no supplier.
- `adminSlotSchema` and `adminSlotDetailSchema` gain
  `supplier: { id, name, isArchived } | null` (schema titled `SlotSupplier`). The shared
  `slotBaseShape` does not, so `memberSlotSchema` is unchanged.
- `adminSlotDetailSchema` gains `isSupplierLocked: boolean`.
- `SLOT_EDIT_REFUSALS` gains `supplier_locked` and `supplier_archived`. The 404 says "Supplier not
  found".
- Mapper: a private `toSlotBase(slot)` feeds `toAdminSlot` and `toMemberSlot`. `toAdminSlotDetail`
  takes the lock as a second argument.
- `ParticipationService.isSupplierLocked(em, slotId)`: false with no supplier or no sign-up; true when
  an order of the slot locks it (question 1 below says which orders). Used by `updateSlot` in its
  transaction, before any field is assigned, and by the slot page.
- `supplier` is populated in the slot list, the slot page, `createSlot`, `updateSlot` and
  `cancelSlot`. It is populated **after** `lockSlot`, never in the locking query: Postgres refuses
  `FOR UPDATE` on the optional side of a join.

### Supplier contract

`supplierSchema` and `createSupplierSchema` (so the update too) gain `address`; `toSupplier` returns
it.

### The two templates

| Template                           | Render function                        | Subject                               |
| ---------------------------------- | -------------------------------------- | ------------------------------------- |
| `pickup-order-member.tsx`          | `renderPickupOrderMemberEmail`         | `Commande à récupérer : {supplier}`   |
| `pickup-order-unreached-admin.tsx` | `renderPickupOrderUnreachedAdminEmail` | `Commande non transmise : {supplier}` |

- **Member:** name, supplier, role and times of the slot, the lines, then contact name, phone and
  address. A blank field shows no line. No price, no CSV.
- **Admin:** supplier, each slot with the members not reached and why, "Transmettez-leur la commande
  vous-même", and the button "Voir la commande".
- **The times:** new `formatParisRangeInFrench(startsAt, endsAt)` in `common/paris-time.util.ts`:
  "vendredi 18 décembre 2026, de 09:00 à 12:00". A slot that crosses midnight gives both days.

**Moved pieces:** `mailAdmins({ em, email, logger, label, build })` in `members/admin-mail.ts`;
`buildSupplierOrderUrl(orderId)` in `common/web-app-url.util.ts`; `describeQuantityInFrench(saleMode,
quantity)` in `catalog/catalog.util.ts`; `OrderLines` in `email/templates/_components/order-lines.tsx`.

### SPA

- **Slot form:** a `NativeSelect` after the places (`slot-form-supplier`), first option "Aucun
  fournisseur". Options: `suppliersQueryOptions()` plus the slot's own supplier when it is archived.
  Until the options load, the field is disabled, so a save cannot drop the supplier by accident.
  Locked: disabled, with the reason under it (`slot-form-supplier-locked`), and the current supplier
  is sent back unchanged. The `slot` prop becomes `AdminSlotDetail`.
- **Slot list:** a "Fournisseur" column (`row-supplier`), "—" when none; the two `colSpan` go to 7.
- **Slot page:** a line under the times (`slot-detail-supplier`), only when there is one.
- **Supplier form:** three inputs, `supplier-contact-name`, `supplier-contact-phone`,
  `supplier-address`.
- **Refusals:** `getParticipationRefusalMessage` gains the two codes.
- **Text:** French and English locale files. Lock: « La commande de ce fournisseur est déjà partie aux
  inscrits : le fournisseur ne peut plus changer. En cas d'erreur, annulez ce créneau et créez-en un
  autre. »
- **Client:** regenerated as `guides/generating-types.mdx` describes ("A reliable way to
  regenerate"), against a throwaway API on the E2E Postgres, at steps 1 and 3.

### Test order

In each step the first failing test is written and run red before any production file of the step, and
the red log's name and error line go in the worklog at once. Logs: scratchpad, prefix `gro5-`. Before
each green commit: the tests of the step and the typecheck of each package touched.

**Step 1 — A slot has a supplier, a supplier has its contact fields.**

- First failing test, API: `participation.controller.e2e-spec.ts`, "attach-supplier: an admin creates
  a slot with a supplier, and the list and the slot page show its name".
- Then: change it, clear it with null, clear it by leaving the field out; unknown supplier 404;
  archived supplier refused on create and on edit; a slot whose supplier was archived since is still
  edited. In `catalog.controller.e2e-spec.ts`: the three fields are set, kept when left out, cleared
  by null.
- Guard (passes before the code): the member routes carry no `supplier` key.
- Then the migration, the client, and the screens. First failing browser test: new
  `apps/web-spa-e2e/tests/pickup-slot-order.spec.ts`, "l'admin rattache un créneau à un fournisseur";
  then "l'admin renseigne puis efface le contact et l'adresse d'un fournisseur".

**Step 2 — The order reaches the members when it is sent.**

- First failing test, unit: new `participation/tests/slot-order.util.spec.ts`, "next-slot-day: slots on
  18 and 25 December, an order sent on 16 December goes to the 18 December slot only".
- Then: two slots in one day; a slot earlier on the day of the send is out, a later one is in;
  cancelled; started; rhythm on with a slot on the distribution day, and only after it; a send on a
  distribution day counts for the next one; rhythm off, and incomplete: no bound; a slot at 00:30
  Paris belongs to the new day. The same cases through `findOrdersOfSlot`, with several weeks of
  orders.
- Templates: the two entries of `email-catalogue.ts` and both samples (the folder test goes red on a
  template with no entry); the member mail with every contact field, then with none; names are
  escaped; no "€". `formatParisRangeInFrench` in winter, in summer and across midnight.
- `runDue`: new `purchasing/tests/supplier-order-pickup-mail.service.spec.ts` on fixed instants, first
  "manual-and-automatic: an order sent by the run on 2 December reaches the members of the 4 December
  slot, and `sentAt` is the run's instant". It is red today for both reasons. Then:
  bounded-by-distribution; two orders give two mails; a supplier refusal mails no member.
- Manual send, in `purchasing.controller.e2e-spec.ts`: each member their own mail, with one address in
  `to` and no `cc`; sent-without-supplier-address; failure-isolated, with one member refused among
  three. The clock is real there, so slots are placed with `parisInstantAt` on a Paris day a few days
  ahead, never "now plus N hours".

**Step 3 — Late sign-up, late attach, and the lock.**

- First failing test, API: `participation.controller.e2e-spec.ts` (with `EmailService` replaced, as the
  purchasing tests do), "late-sign-up: a member who signs up after the send gets the order".
- Then: through the admin route; nothing once received or closed; still sent after a partial
  reception; late-attach; no mail when the attached supplier has no order for the slot;
  supplier-locked on change and on removal, with label and places still editable; free again when
  nobody is signed up; still locked after the reception; `isSupplierLocked` on the slot page; a failed
  mail leaves the sign-up and the edit saved, with a success answer.
- Guard: unrelated-edit-silent.
- Client, then the browser test: first failing, "la commande part aux inscrits, puis à celui qui
  s'inscrit après". It uses `Fournisseur Achats E2E`: attach, the member signs up, the admin
  aggregates and sends, the mail is in MailDev; the distributor signs up and gets it. Then "le
  fournisseur est verrouillé", on the form.

**Step 4 — The alert.**

- First failing test, in `supplier-order-pickup-mail.service.spec.ts`: "admins-alerted: one alert for
  the order, naming the slot, the member whose e-mail failed and the member with no address, with the
  link to the order".
- Then: one alert, not one per slot or member; one per order when two orders fail; the same at a
  sign-up and at an attach; none when everybody is reached; an alert that fails rejects nothing.
- `mailAdmins` and `buildSupplierOrderUrl` are moved here; `supplier-order-notice.service.spec.ts`
  guards that, unchanged.

**Step 5 — Gates.** The five gate commands, long ones in the background, logs read in full. `docker ps`
before `pnpm e2e`. Format the changed files by name.

### Living docs (close step)

`automatic-supplier-orders.mdx` (new section "The order for the members who collect it"),
`lot-6-participation.mdx` (the supplier, the two codes, and the "Not in lot 6" lines about e-mails and
supplier collection), `glossary.mdx` ("Collection slot"), `INDEX.md`, and the journal.

### Questions for the Architect

1. **Old orders and a supplier with no rhythm.** With no rhythm there is no bound. So the first slot
   ever made for such a supplier owns every order sent before it, even one received months ago.
   Two effects:
   - _The lock._ Read literally, the supplier locks at the first sign-up, though nobody on the slot
     got an order. **Recommended:** an order locks the slot only if it was still open at the first
     sign-up still there: `closedAt` is empty, or later than the oldest sign-up. An order received
     after the members got it still locks, as the spec says. This narrows the line "the lock holds
     after the order is received", which is in a 🧑 zone, so it needs a ruling. The alternative is the
     literal rule.
   - _The e-mail._ Old orders left `sent` and never closed would all be mailed at a sign-up.
     **Recommended:** keep the spec's rule and say in the docs to close finished orders. The app
     cannot tell a forgotten order from a late one.
2. **Three existing spec helpers build services by hand**
   (`supplier-order-schedule.service.spec.ts`, two constructors; `participation.service.spec.ts`,
   one). The services gain a dependency, so those lines need one more argument or the typecheck fails.
   **Recommended:** allow it, with no change to any test case or assertion. The spec says no existing
   test is edited to make it pass; the alternative is calling the mails from the controllers, which
   does not cover the automatic run.
3. **A mail server that does not answer would hold the member's click.** Nodemailer waits 2 minutes
   for a connection by default, and the alert would then wait again. The sign-up is saved, but the
   screen may time out first. **Recommended:** set a 10 second connection and greeting timeout in
   `EmailService`, in step 2. It touches every mail, and the spec does not mention it.
4. **A supplier changed at the very moment its order leaves.** The edit and the send lock different
   rows, so members could get the order of a supplier the slot has just left. **Recommended:** accept
   it and add it to the spec's known limits. The window is a fraction of a second.

## Corrections at the reading

Architect, 2026-12-17 14:55. These win over the plan above where they differ.

1. **Old orders and the lock (question 1): the recommended rule.** An order locks when `closedAt` is
   empty, or later than the oldest sign-up still on the slot. The human's decision is that the
   supplier no longer changes "once the order has gone to the members of a slot": an order finished
   before anyone signed up never went to them. The spec's criterion and decision are corrected and
   signed. Test both sides: closed before the oldest sign-up, closed after it. The e-mail keeps the
   spec's rule, and the docs tell admins to close finished orders.
2. **Constructor arguments in the three helpers (question 2): yes.** Only those lines. No test case
   and no assertion changes.
3. **Mail timeouts (question 3): yes, 10 seconds for the connection and the greeting.** It is its own
   commit, with its reason, since it touches every mail. Quote nodemailer's own default values from
   its source in the worklog first: I did not find the file to check them. Leave the socket timeout
   alone. `5_email.mdx` says it.
4. **Supplier changed while its order leaves (question 4): accepted,** added to the spec's limits.
5. **Browser test data.** `Fournisseur Achats E2E` is also used by `admin-purchasing-send-mail.spec.ts`,
   which aggregates and sends its orders. Before using it, check in `fixtures.ts` and `reset.ts` that
   the data is reset between the spec files. If it is not, seed a supplier of its own. Existing specs
   stay unchanged.

## Worklog

- 2026-12-17, Mason: read the documents and the code listed above and wrote this plan. No code, no
  test run. `docker ps`: only `mioon-db-1` (5111) and `mioon-maildev-1` (1025, 1080), not touched.

- 2026-12-17, Mason, after the approval. Browser test data (correction 5), checked in `fixtures.ts`,
  `reset.ts` and `test-seed.service.ts`: the reset is not automatic between files, but it truncates
  every business table and replays the seed whenever a spec calls `resetDb`. Every spec that uses
  `Fournisseur Achats E2E` calls it in a `beforeEach`, and the suite runs with one worker. So the
  supplier can be reused, as long as the new spec also calls `resetDb` and `clearMailbox` before each
  test. The specs that never reset do not read this supplier.
- 2026-12-17, Mason. Nodemailer's defaults (correction 3), from
  `nodemailer/lib/smtp-connection/index.js`: `CONNECTION_TIMEOUT = 2 * 60 * 1000`,
  `SOCKET_TIMEOUT = 10 * 60 * 1000`, `GREETING_TIMEOUT = 30 * 1000`, `DNS_TIMEOUT = 30 * 1000`.
  Only `connectionTimeout` and `greetingTimeout` change, to 10 seconds.
- 2026-12-17, Typist, mail timeouts (correction 3). Red: `gro5-timeouts-red.log`, "gives up on a mail
  server that does not answer after 10 seconds", error line `expected undefined to be 10000`. Green:
  `gro5-timeouts-green.log`, 12 of 12 in `email.service.spec.ts`; API typecheck clean.
- 2026-12-17, Typist, step 1 API red. `gro5-s1-red.log` (`participation.controller.e2e-spec.ts`, group
  "the supplier of a slot"): the first failing test "attach-supplier: an admin creates a slot with a
  supplier, and the list and the slot page show its name" fails with `expected undefined to deeply
equal { …(3) }`. 7 red, and 1 pass: the guard "the member routes carry no supplier" (passes before
  the code, so it is a guard, not a red). `gro5-s1-catalog-red.log` (`catalog.controller.e2e-spec.ts`):
  "sets the contact name, phone and address, ..." fails with `expected { …(16) } to match object`;
  "refuses an address longer than 300 characters" fails with `expected 201 to be 400`.
- 2026-12-17, Typist, step 1 API green. `gro5-s1-green2.log`: participation and catalog folders, 9 files,
  223 tests passed. API typecheck clean. Not in the plan: the address limit of 300 characters is a
  constant `SUPPLIER_ADDRESS_MAX_LENGTH` in the supplier contract, with a test in the catalog spec;
  `updateSupplier` goes through one list `CLEARABLE_CONTACT_FIELDS` (name, e-mail, phone, address).
  Only `supplier_archived` was added to `SLOT_EDIT_REFUSALS` (`supplier_locked` is step 3).
- 2026-12-17, Typist, step 1 migration `Migration20261217140200`. Scratch database `gro5_scratch` in the
  E2E Postgres (5434), built with `migration:up` first, `DATABASE_*` set in the shell. The generated
  file held, besides the plan's table: 8 `drop index` lines in `up()` (`category_name_search_idx`,
  `user_email_search_idx`, `user_name_search_idx`, `user_phoneNumber_search_idx`,
  `product_barcode_search_idx`, `product_description_search_idx`, `product_name_search_idx`,
  `member_membershipNumber_search_idx`) and the 8 matching `CREATE INDEX ... gin
(normalize_search(...))` lines in `down()`. All 16 removed, nothing else. What stays: `alter table
supplier add address text null`; `alter table slot add supplierId uuid null`, the foreign key
  `slot_supplierId_foreign` on delete set null, the index `slot_supplierId_index`; and the reverse in
  `down()`. I added two comments and formatted it with oxfmt. up, down, up all ran (logs
  `gro5-mig-up-3538.log`, `gro5-mig-down-3538.log`; the first up log was overwritten by a name clash).
  `schema:update --dump` afterwards (`gro5-schema-dump.log`): only the 8 `drop index` lines and
  `drop function normalize_search`, the known difference. The scratch database is dropped and
  `.snapshot-gro5_scratch.json` deleted; `.snapshot-grocery.json` untouched.
- 2026-12-17, Typist, step 1 client and browser red. Client regenerated and committed on its own
  (`30ab6e3`). `gro5-s1-browser-red.log`: new `apps/web-spa-e2e/tests/pickup-slot-order.spec.ts`, first
  failing test "l'admin rattache un créneau à un fournisseur" fails with `locator.selectOption: Test
timeout of 45000ms exceeded. - waiting for getByTestId('slot-form-supplier')`; the second,
  "l'admin renseigne puis efface le contact et l'adresse d'un fournisseur", fails with `locator.fill:
Test timeout ... waiting for getByTestId('supplier-contact-name')`. A first run failed because the
  Playwright browser was missing (`chromium_headless_shell-1234`, expected by the repo's Playwright);
  I ran `pnpm exec playwright install chromium` (`gro5-pw-install.log`). That run is not a red.
- 2026-12-17, Typist, step 1 screens green. `gro5-s1-browser-green.log`: both new browser tests pass.
  Neighbours `gro5-s1-browser-neighbours.log` (participation-admin, participation-member,
  catalog-suppliers, admin-purchasing-send-mail): 20 of 20. Whole API suite `gro5-s1-api-full.log`: 51
  files, 1017 tests passed. Typecheck of `api`, `web-spa` and `web-spa-e2e` clean; oxlint clean on the
  changed files. Not in the plan: a new text `catalog.suppliers.errors.address` (the 300-character
  limit read from the generated schema), and the slot form keeps the slot's own supplier in its
  options while the list loads, so the select shows what the slot holds. The slot form prop stays
  `AdminSlot` for now (`AdminSlotDetail` comes with the lock in step 3).
- 2026-12-17, Typist, step 2 red. `gro5-s2-util-red.log`: new `participation/tests/slot-order.util.spec.ts`,
  first failing test "next-slot-day: slots on 18 and 25 December, an order sent on 16 December goes to
  the 18 December slot only" (the whole file is red) with `Error: Cannot find module '../slot-order.util'`.
- 2026-12-17, Typist, step 2 util green: `gro5-s2-util-green.log`, 23 of 23 in `slot-order.util.spec.ts`.
- 2026-12-17, Typist, step 2 templates red. `gro5-s2-templates-red.log`: `email-templates.spec.ts` fails to
  load with `TypeError: Cannot read properties of undefined (reading 'orderUrl')` (the two entries of
  `email-catalogue.ts` and the samples do not exist), and the four `formatParisRangeInFrench` tests
  in `common/paris-time.util.spec.ts` fail with `TypeError: formatParisRangeInFrench is not a function`.
  Existing test files touched, additions only: `email-catalogue.ts` (two entries and two import names),
  `email-templates.spec.ts` (two import names and one new `describe`), `paris-time.util.spec.ts` (one
  import name and one new `describe`).
- 2026-12-17, Typist, step 2 templates green. `gro5-s2-templates-green.log`: email, common and the purchasing
  mapper specs, 8 files, 163 tests passed; API typecheck clean. Moved as the plan says, behaviour
  unchanged: `describeQuantityInFrench` (returns `{ quantity, unit }`) in `catalog.util.ts` and
  `OrderLines` in `_components/order-lines.tsx`, both used by the supplier mail too. The member
  template says « Récupérer la commande fait partie de ce créneau » and shows the lines `Contact`,
  `Téléphone`, `Adresse` only when filled: wording the plan leaves open.
- 2026-12-17, Typist, step 2 send red. (a) `gro5-s2-manual-red.log`, new group "send e-mails the members who
  collect the order" in `purchasing.controller.e2e-spec.ts`: "manual-and-automatic: each member gets
  their own mail, ..." fails with `expected [] to deeply equal [ 'alice@membres.example', …(1) ]`;
  "sent-without-supplier-address" and "failure-isolated" fail the same way. Two tests of the group
  pass before the code and are guards, not reds: "sends nothing to the members when no slot of the
  supplier is coming" and "a send that fails at the supplier e-mails no member". Slots are placed
  with `parisInstantAt` on the Paris day three days ahead. (b) `gro5-s2-run-red.log`, new
  `purchasing/tests/supplier-order-pickup-mail.service.spec.ts`, first failing test
  "manual-and-automatic: an order sent by the run on 2 December reaches the members of the 4 December
  slot, and sentAt is the run's instant": the whole file fails to load with `Error: Cannot find
module '../../participation/slot-order-mail.service'`. That red is the missing module only; the two
  behaviours of the first test (the mail, `sentAt` equal to the run's instant) are shown red only by
  the existing code path once the module exists. I did not add an empty class to get a finer red.
- 2026-12-17, Typist, step 2 send green. `gro5-s2-green.log`: purchasing and participation folders, 11 files,
  204 tests passed (the 3 manual-send reds now pass, the new run spec passes whole). Whole API suite
  `gro5-s2-api-full.log`: 53 files, 1071 tests passed. API typecheck clean, oxlint clean.
  Neighbour browser specs `gro5-s2-browser-neighbours.log` (send-mail and supplier-order-schedule): 8 of 8.
  Existing test file changed: `supplier-order-schedule.service.spec.ts`, one import line and one
  added argument `new SlotOrderMailService(forkEm, email)` in each of its two constructors,
  nothing else (correction 2). Not in the plan: `SlotOrderMailService` has only `notifyOrderSent`
  for now, and a member who is not reached is only logged (`logger.warn`), as asked for before step 4;
  `loadOrdersOfSlot` is left for step 3. `markSent` is called with `{ mode, sentTo, sentAt }`: the
  manual send passes `new Date()` and the run passes its `now`.
- 2026-12-17, Mason, check of steps 1 and 2. Read: the migration SQL (it matches the plan's table, up
  and down, with no search index line left), the whole diff of the API and the screens, and the new
  tests. The first `runDue` test had been red only for a missing module, so I broke the code twice to
  prove it. With the real clock instead of the run's `now` (`gro5-mut-clock.log`): red, `expected
'2026-12-17T14:25:00.594Z' to be '2026-12-02T07:00:00.000Z'`. With no order handed to the mails
  (`gro5-mut-nomail.log`): red, `expected [] to deeply equal [ 'mia@membres.example', …(1) ]`. Code
  restored, 5 of 5 green (`gro5-mut-original.log`).
- 2026-12-17, Mason, side effect outside the repo. The Typist's `playwright install chromium` removed
  two browser builds that Playwright judged unused from the shared cache of this machine:
  `chromium_headless_shell-1248` and `ffmpeg-1013`. Another project that needs them has to run its own
  `playwright install` again.
- 2026-12-17, Typist, step 3 API red. `gro5-s3-red2.log` (`participation.controller.e2e-spec.ts`, new group
  "the order of a slot: late sign-ups, late attach and the lock"): the first failing test "late-sign-up: a
  member who signs up after the send gets the order" fails with `expected [] to have a length of 1 but got +0`.
  10 red on the behaviour (mails, lock 409, `isSupplierLocked` undefined); 5 pass before the code and are
  guards, not reds: "sends nothing once the order is received or closed", "late-attach sends nothing when the
  supplier has no order for the slot", "unrelated-edit-silent (guard)", "keeps the label and the places editable
  while the supplier is locked", "a failed mail leaves the sign-up and the edit saved". (`gro5-s3-red.log` is a
  first run whose `edit` helper moved the slot times by a millisecond; ignore it.) Existing lines of that file
  touched, additions only: the `vi` import, the new imports, and the `beforeEach` that now builds the app with
  `EmailService` replaced by a mock (`sendEmail`), as the purchasing tests do.
- 2026-12-17, Typist, step 3 API green. `gro5-s3-green.log`: the participation folder, 4 files, 135 tests
  passed. Whole API suite `gro5-s3-api-full.log`: 53 files, 1086 tests passed. API typecheck clean, oxlint
  clean. Existing test line changed: `participation.service.spec.ts`, the constructor call
  `new ParticipationService(forkEm, new SlotOrderMailService(forkEm, {} as EmailService), () => NOW)`
  plus two import lines, nothing else (correction 2). Not in the plan: `ParticipationService` gains
  `getSlotDetailForAdmin(slotId)` (the slot and its lock) so the three controller routes that return the
  slot page (detail, admin sign-up, admin removal) share one path to `toAdminSlotDetail(slot, locked)`; the
  mail service takes the slot's recipients in one list so a late sign-up mails one member only;
  `loadOrdersOfSlot` returns the orders of every status (the lock reads them all) and the mail keeps those
  still `sent`; the member who signs up is mailed after the commit and the answer waits for it.
- 2026-12-17, Typist, step 3 client. Regenerated against a throwaway API on the E2E Postgres (built with
  `pnpm --filter=api build`, port 3999, stopped by its pid; logs `gro5-s3-build.log`, `gro5-s3-throwaway.log`,
  `gro5-s3-generate.log`). The diff is large because the three client files also changed the order of the
  routes (the module order moved when purchasing began to import participation, step 2); the real change is
  `isSupplierLocked` on `AdminSlotDetail`. The refusal codes are not in the client.
- 2026-12-17, Typist, step 3 browser red. `gro5-s3-browser-red2.log`: "le fournisseur est verrouillé" fails
  with `waiting for getByTestId('slot-form-supplier-locked')` (element not found). "la commande part aux
  inscrits, puis à celui qui s'inscrit après" passes before the form is touched, because the whole path
  is API work done above: it is not a red. To show it can fail I removed the `notifySignUp` call from
  `signUp` for one run (`gro5-s3-browser-mutation.log`): `Error: Aucun mail pour distributor@e2e.local en
15000ms`. Code restored. In that test the member signs up through the API helper `signUpAs`, and the
  distributor through the screen, because the helper's `Role` type has no distributor.
- 2026-12-17, Typist, step 3 form and browser green. The slot form takes `AdminSlotDetail`, disables the
  supplier select when `isSupplierLocked`, shows the reason under it (`slot-form-supplier-locked`, French and
  English text of the plan) and sends the slot's own supplier back unchanged. `supplier_locked` is in
  `getParticipationRefusalMessage`. `gro5-s3-browser-green.log` (new spec and the four neighbours:
  participation-admin, participation-member, catalog-suppliers, admin-purchasing-send-mail): 23 passed, 1
  failed: "le fournisseur est verrouillé" could not click the save button, which was outside the window
  (the dialog got taller with the two notices and did not scroll). Not in the plan: the dialog now has
  `max-h-[calc(100svh-2rem)] overflow-y-auto`. `gro5-s3-browser-green2.log` (new spec, participation-admin,
  participation-member): 17 of 17. Typecheck of `web-spa` and `web-spa-e2e` clean, oxlint clean on the
  changed folders. The form text is in both locale files (`adminParticipation.form.supplierLocked`,
  `participation.refusal.supplier_locked`).
- 2026-12-17, Typist, step 4 red. `gro5-s4-red.log` (`supplier-order-pickup-mail.service.spec.ts`, new group
  "the alert to the admins"): the first failing test "admins-alerted: one alert for the order, naming the
  slot, the member whose e-mail failed and the member with no address, with the link to the order" fails with
  `TypeError: Cannot read properties of undefined (reading 'to')` (no alert leaves). 4 red (the
  admins-alerted test, one alert for several slots, one alert for each order: `expected [] to have a length
of 2 but got +0`, an alert that fails: `expected [] to have a length of 1 but got +0`); 1 passes before the
  code and is a guard: "sends no alert when every member was reached". The "same at a sign-up and at an
  attach" cases go in `participation.controller.e2e-spec.ts` (next entry).
- 2026-12-17, Typist, step 4 red, sign-up and attach. `gro5-s4-red-participation.log`
  (`participation.controller.e2e-spec.ts`): "admins-alerted at a sign-up" fails with `TypeError: Cannot read
properties of undefined (reading 'subject')` and "admins-alerted at an attach" with `... (reading
'content')`: no alert leaves. "sends no alert when every member was reached" passes before the code (guard).
- 2026-12-17, Typist, step 4 green. `gro5-s4-green.log`: the pickup mail spec, `supplier-order-notice.service.spec.ts`
  (byte for byte unchanged, `git diff` empty) and the participation folder, 6 files, 156 tests passed. Whole API
  suite `gro5-s4-api-full.log`: 53 files, 1094 tests passed. API typecheck clean, oxlint clean. Moved,
  behaviour unchanged: the "mail every admin, never reject" body to `mailAdmins` in `members/admin-mail.ts`
  (the notice service keeps its private `run`, which now calls it) and `buildSupplierOrderUrl` to
  `common/web-app-url.util.ts`. `deliver` sends one alert per order and per event with
  `renderPickupOrderUnreachedAdminEmail`; slots are sorted by start and members by name. The
  `logger.warn` stopgap per member is removed, since the alert replaces it; the error log of a failed member
  mail stays, and so does the one of a failed alert (inside `mailAdmins`). Not in the plan: with no admin
  address at all, the unreached members are no longer in the log (only "admin has no e-mail address").
  Existing test file changed, additions only: the new group in `supplier-order-pickup-mail.service.spec.ts`
  and three tests in `participation.controller.e2e-spec.ts`.
- 2026-12-17, Mason, check of steps 3 and 4. Read: the whole diff. Broke the code three times to prove
  the rules (`participation.controller.e2e-spec.ts`, one red each): mailing at every edit turns
  "unrelated-edit-silent" red (`gro5-mut-silent.log`); locking on every order turns "does not lock the
  supplier for an order closed before the oldest sign-up" red (`gro5-mut-lock-before.log`); locking on
  open orders only turns "stays locked after the order was received" red (`gro5-mut-lock-after.log`).
- 2026-12-17, Mason, gates on `8e85998`: all five green. API 1094 tests, browser 257 passed, no rerun
  (`gro5-gate1-*.log`). Then the review fixes: 460 tests green in the four folders touched
  (`gro5-review-fixes.log`), typecheck of the three packages clean.
- 2026-12-17, Mason, gates on `dc07143`, the last commit that touches code or documentation pages: lint,
  typecheck, test (API 1095), build (documentation included, 91 pages) and e2e (257 passed) all green, no
  rerun (`gro5-gate2-*.log`). Later commits touch `project-management/` only.

## Implementation Checkboxes

- [x] Step 1 API: the slot's supplier, the supplier's contact fields, red then green
- [x] Step 1 migration: generated, cleaned, up/down/up, dumped
- [x] Step 1 client and screens, browser tests red then green
- [x] Step 2 the slot rule, unit tests
- [x] Step 2 the two templates and the French time range
- [x] Step 2 the mails at the automatic and the manual send
- [x] Step 3 late sign-up, late attach and the lock, API
- [x] Step 3 client and form lock, browser tests
- [x] Step 4 the alert to the admins
- [x] Step 5 gates: lint, typecheck, test, build, e2e
- [x] `code-review` on the full diff, findings answered
- [x] Close: criteria, living docs, journal, retro, archive

## Notes & Snippets

Nothing yet.

## Diff-Review Findings

`code-review` on `staging...8e85998`, 2026-12-17, two fresh reviewers at the frontier tier
(Standards, Spec). The Mason's answer follows each finding. The Mason typed the fixes, as a
review retouch (commit `2b14468`).

### Standards

1. **Test sign-ups whose status is not checked** (hard, `api-testing.mdx`). _Fixed:_ the `signUpAs`
   helper checks the 201 itself, and the one removal used as setup checks its 200.
2. **`detailOf` has no verb and no return type; three browser helpers have no return type** (hard,
   `general.mdx`). _Fixed:_ `readSlotDetail(): Promise<AdminSlotDetail>`, and the types added.
3. **`updateSlot` is long, with a variable changed from inside the transaction.** _Fixed:_ the
   supplier step is `resolveNextSupplier`, and the transaction returns what it found.
4. **A test name promises a second lock that the test never checks.** _Fixed:_ renamed.
5. **The list style copied in the alert template.** _Fixed:_ `EmailList`, used by both mails.
6. **The contact fields named twice in `updateSupplier`, and twice in the supplier form.** _Fixed:_
   one list in the service, one object in the form.
7. **`UnreachedMember` repeats `Recipient`; `isSupplierLocked` is public for nothing.** _Fixed._
8. **`localDate`, `slotRow` and `aggregateAndSend` look like helpers of other browser specs;
   `makeNamedMember` is in three API specs.** _Answered, kept:_ sharing them means editing existing
   specs, which this task leaves unchanged.
9. **The lock sentence appears twice per language.** _Answered, kept:_ one is the form's help text, the
   other the answer to a refusal. They live in two groups of keys and may part.
10. **`'no_address' | 'mail_error'` declared again.** _Answered, kept:_ the existing type is
    purchasing's, about the supplier's mail. Participation must not import purchasing's services, and
    the typecheck links the mail service and its template.

### Spec

1. **The lock can be undone by two admin actions** (medium): adding an earlier slot of the same
   supplier, and switching on or changing the rhythm. Example: no rhythm, order sent on 16 December
   and mailed to the 25 December slot. A Friday rhythm switched on puts the limit at 18 December: the
   25 December slot unlocks, and a later sign-up there gets nothing. The code follows the spec's
   "computed, never stored"; the human's sentence "can no longer change" says more. The two meet only
   by storing the link. _Answered: accepted as a known limit by the human, 2026-12-17 16:06, and added to the spec._ Recommended: accept it as a known
   limit, since both cases are rare. The other way is to store which order went to which slot. Fixed
   meanwhile: the comments and the documentation list every input that can undo the lock.
2. **The slot form offers the first 100 suppliers only.** _Answered, kept:_ the limit of the shared
   supplier query, there before this task. To be raised when the cooperative nears 100 suppliers.
3. **If the database fails before the mails are prepared, no alert leaves.** _Answered, kept:_ the
   alert needs the same database. The error is logged; the documentation says so.
4. **The mail timeouts were not in the spec.** _Answered:_ correction 3 of the Architect.
5. **The 300-character address and the scrolling dialog were not asked for.** _Answered, kept:_ the
   first is in the approved plan; without the second, "Save" was off the screen.
6. **A sign-up and an attach at the same moment can mail a member twice.** _Answered, kept:_ the same
   "twice, never zero times" as the accepted limit. Added to the documentation.
7. **The alert of a manual send has no test.** _Fixed:_ a test in `purchasing.controller.e2e-spec.ts`. The
   code was there already, so it is a guard.
8. **"No price" is checked on data with no price.** _Answered, kept:_ the template has no price field,
   so the typecheck forbids passing one.
