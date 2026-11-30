# Yearly membership fee, added to the first purchase of the year — work

Created by the Mason at the plan step, 2026-11-30. Spec:
`project-management/tasks/20261130-1149-yearly-membership-fee.spec.md`.

**Plan:** approved by the Architect, 2026-11-30, with the rulings below.

## Program Design

Read for this plan: the spec; the reading list of §C · Reading list of `.agents/project.md`
(README, documentation index, general, backend and frontend guidelines, constitution,
`CONTRIBUTING.md`, `.cursor/rules/`, the latest journal entries); the code of `members` (fee
and payment entities, service, mapper, contract, controller, factory), `wallet` (entry, service,
purchase guard, contract), `orders` (cart, checkout), `distribution` (express order, reversal,
member screen), `accounting` (queries, profit and loss, exports), `common/paris-time.util.ts`,
`common/refusal.ts`, the participation service test (two entity managers, injected clock), the
E2E seeder and fixtures, and the SPA's cart page, express sale form, account page and admin fee
panel.

### What the code says today (facts the plan builds on)

- `MembershipFee` (table `membershipFee`) is one row per member: a unique `memberId`, an
  `expectedAmountCents`, a `version`. `MembershipPayment` (table `membershipPayment`) points at
  it by `feeId`: `kind` (`payment` or `adjustment`), signed `amountCents`, `method` (`cash`,
  `transfer`, `other`), `paidAt`, `note`, a non-null `recordedByUser`. Append-only.
- The fee state (`unpaid`, `partly_paid`, `paid`) is derived from the sum of payments against
  the expected amount (`MembersMapper.deriveFeeState`). A member with no row reads `unpaid`.
- A fee row is created at three places: `MembersService.createMember` (status active),
  `MembersService.validateMember`, and the test factory `createMemberData` (every member, any
  status, expected amount 0 by default). The first two seed the amount from
  `config.members.membershipFeeDefaultCents`. **Nothing else reads
  `MEMBERSHIP_FEE_DEFAULT_CENTS`** (checked with `git grep`: `env.config.ts`, `.env.example`,
  `apps/web-spa-e2e/.env.e2e`, a comment in the entity, the two service lines).
- Routes: `PUT admin/members/:id/fee` (set the expected amount, against the member version),
  `GET admin/members/:id/fee/payments`, `POST admin/members/:id/fee/payments`. `GET members/me`
  and `GET admin/members/:id` carry a `fee` summary; the detail also carries `payments`. The
  list carries `feeState` and filters on it (`memberIdsByFeeState`, raw SQL).
- Wallet: `WalletEntry` is append-only, signed, one `reason` from `WALLET_ENTRY_REASONS`.
  `WalletService.charge(em, input)` appends a negative row inside the caller's transaction.
  `PurchaseGuard.assertOnlinePurchase` refuses only a negative balance;
  `assertCounterPurchase(em, memberId, totalCents)` refuses when the balance does not cover the
  total, with `insufficient_balance` and a `shortfallEur`.
- Checkout (`OrdersService.checkout`, `POST cart/checkout`) takes no body and no lock: it reads
  the cart, makes one order per ordering type, empties the cart, in one transaction.
- The counter's direct purchase is `DistributionService.createExpressOrder`
  (`POST distribution/members/:memberId/express-orders`). It locks the member row
  (`PESSIMISTIC_WRITE`), builds an express order and its handover, writes stock issues, charges
  `handover_charge`, all in one transaction. Reversing that handover credits the handover total
  and cancels the order. **That reversal is the only way an order becomes `cancelled` today.**
- Accounting reads fees only from `membershipPayment` (`FEE_PAID_IN_PERIOD` on `paidAt`); the
  fees export joins `membershipPayment → membershipFee → member → user`. Sales come only from
  handover lines.
- API tests build the schema from the entities, not from migrations. The E2E database is built
  by `schema:fresh` too, then `E2eSeeder` runs.
- Existing tests that read the fee: `members.controller.e2e-spec.ts` ("membership fee" block,
  and `fee: { state: 'unpaid' }` after a validation), `members.mapper.spec.ts`, and two browser
  tests: `members-detail.spec.ts` ("fixer la cotisation attendue puis enregistrer un paiement",
  test ids `member-fee-expected`, `member-fee-save`, `member-fee-summary`,
  `member-fee-record-open`, `member-fee-amount`, `member-fee-record-confirm`, text
  `10.00 / 25.00`) and `accounting.spec.ts` (fees `10.00 €` for the current year, the fees
  export header `date,recordedAt,paymentId,membershipNumber,memberName,kind,method,amountEur,note`).

**The plan keeps every existing test as it is, browser and API.** Each existing route keeps
working on the current year when no year is given, the factory gives every member a membership
for the current year by default, and the fees export keeps its header.

### Decisions this plan takes (the spec left them open)

1. **Keep the table and the class, add the year.** `MembershipFee` stays, in table
   `membershipFee`, and now means "the membership of one member for one calendar year". It gains
   `year` and `category`; the unique key moves from `memberId` to `(memberId, year)`. No rename:
   renaming the table touches accounting, seeds and every query for no change in meaning. The
   living docs call it "membership year".
2. **A year is covered when a membership row exists for (member, Paris year)**, whatever its
   paid state. This is what makes the spec's "members of 2026 keep their current fee row as
   their 2026 membership" true: today most rows have an expected amount of 0 and no payment.
   It also covers a year an admin recorded with a partial payment. _(Question 1 below.)_
3. **No row is created any more at validation or at admin creation.** A row would cover the year
   without any payment. The first purchase, or an admin, records the year.
4. **The category is nullable.** Rows migrated as 2026 have none; every row recorded from now on
   has one. The SPA shows "—" for a missing category.
5. **The amount is stored on the year's row** (`expectedAmountCents`), copied from the
   cooperative's amount for the category at the moment it is recorded. A later change of the
   amounts leaves recorded years alone (criterion `amounts-set-once`).
6. **The per-member amount override of lot 1 stays, per year.** `PUT admin/members/:id/fee`
   gains an optional `year` (default: the current Paris year) and changes that year's amount.
   It answers 404 when that year has no membership. _(Question 2 below.)_
7. **An admin records a year by hand** with `POST admin/members/:id/fee/payments`, which gains an
   optional `year` (default current) and an optional `category`. When the year has no row, a
   `payment` creates it: the category is then required (400 when missing), the amount is the
   current amount of that category. An `adjustment` needs an existing row (404 otherwise). The
   member row is locked first, the same lock the checkout and the counter take, so a hand
   recording and a purchase at the same moment never write two rows. `year` must be an integer
   from 2020 to the current Paris year plus one.
8. **The fee paid from the wallet** writes, in the purchase's transaction: one `walletEntry`
   with the new reason `membership_fee` (negative, no handover, no payment method, no note,
   `recordedByUser` the acting user); the year's `membershipFee` row (year, category, amount);
   one `membershipPayment` of kind `payment`, the new method `wallet`, `paidAt` now, the acting
   user as `recordedByUser`, and a new nullable unique link `walletEntry`. The acting user is the
   member for an online checkout and the distributor at the counter.
9. **Payment methods split.** `MEMBERSHIP_PAYMENT_METHODS` becomes `cash`, `transfer`, `other`,
   `wallet`. A new `MANUAL_MEMBERSHIP_PAYMENT_METHODS` (`cash`, `transfer`, `other`) is what the
   admin's hand recording accepts: `wallet` is only ever written by a purchase.
10. **Refusals.** A due year with no category: 409 `membership_category_required`. A balance
    that does not cover: 409 `insufficient_balance` with `shortfallEur`, `balanceEur`,
    `totalEur`, as the counter does today. Online the total is the fee alone (the products are
    still charged at the handover); at the counter it is the products plus the fee.
11. **Order of the checks at checkout**: member found; negative balance refused (unchanged);
    cart read and invalid lines dropped; nothing left refused (unchanged); then the member row is
    locked and the year read; category required; fee covered; then orders, cart emptied, fee
    written; one flush. Any refusal leaves nothing written.
12. **A category sent when nothing is due is ignored.** That is the second of two checkouts at
    the same moment: the first recorded the year under the lock, the second sees it covered and
    goes through without a fee.
13. **Only the checkout and the counter's direct purchase carry the fee.** Handing over an order
    placed online never does: the order was placed with the checkout, which already settled the
    year at that time. An order checked out in December and handed over in January carries
    nothing.
14. **Reversing an express sale credits only the products** (unchanged code). The fee row, its
    payment and its wallet movement stay (criterion `ledger-append-only`).
15. **The member list's fee state is the current year's.** No row for the current year reads
    `unpaid`, as a member with no row does today.
16. **The fee amounts** live in a new single-row entity `MembershipFeeSetting` (table
    `membershipFeeSetting`: `householdAmountCents`, `singleAmountCents`, audit fields), read
    with get-or-create (defaults 1000 and 500), like `MembershipIntakeSetting`. The migration
    inserts the row with 1000 and 500. Both amounts are whole cents, at least 1: a zero fee would
    write a zero wallet row, which the ledger forbids.
17. **The express sale's answer carries the fee**, the receipt page does not. The handover
    contract gains a nullable `membershipFee` (year, category, amount in euros), set only by the
    express-order route. The wallet history shows the `membership_fee` movement. Linking a fee
    to a handover would add a column for a screen nobody asked for.
18. **`MEMBERSHIP_FEE_DEFAULT_CENTS` goes** from `env.config.ts`, `apps/api/.env.example` and
    `apps/web-spa-e2e/.env.e2e`. Both files are tracked templates with no secret; only the one
    line goes.
19. **Test data.** `createMemberData` gives every member a membership for the current Paris year
    by default, with no category and the amount `expectedFeeCents ?? 0`, as today's row. A new
    option `withCurrentMembership: false` leaves the year uncovered. The E2E seeder adds one
    member, "Nina Newcomer" (`newcomer@e2e.local`), active, no membership for the year, with a
    30.00 € `payment_received` on her wallet.

### The final states, and every input that reaches them

The workflow asks for this list (AGENTS.md, "A final status needs a reason").

**"The year is covered"** (a `membershipFee` row exists for the member and the year). It is
final: the spec says a membership paid for the year stays paid, with no refund. No code path
deletes a row or changes its year or its member. Inputs that can create it:

1. The online checkout, when the year was not covered (`OrdersService.checkout`).
2. The counter's direct purchase, when the year was not covered
   (`DistributionService.createExpressOrder`).
3. An admin recording a `payment` by hand for a year with no row
   (`POST admin/members/:id/fee/payments`).
4. The migration: every existing row becomes 2026.
5. Test data only: `createMemberData` and the E2E seeder.

Not inputs, checked: member validation and admin creation (they no longer write a row, decision
3); `PUT admin/members/:id/fee` (it changes the amount of an existing row, never creates one);
an adjustment (needs an existing row); the reversal of an express sale (touches only the
handover, the stock, the order status and a `handover_reversal` credit); termination and
reactivation (they never touched fee rows).

**The `membership_fee` wallet movement** is final like every wallet row (append-only). Only
inputs 1 and 2 write it. `correctPayment` refuses it (it corrects only `payment_received`).
`refund` is a separate negative row an admin may write; it never points at the fee.

### Seam: the membership year (members module)

New `apps/api/src/modules/members/membership-year.service.ts`, exported by `MembersModule`,
which now imports `WalletModule` (no cycle: `WalletModule` imports only `EmailModule`).

```ts
export type Clock = () => Date // same shape as the participation service's

export interface MembershipAmounts {
  householdCents: number
  singleCents: number
}

export interface MembershipDueStatus {
  year: number
  isDue: boolean
  amounts: MembershipAmounts
}

/** What a purchase must charge for the year; null when the year is covered. */
export interface DueMembership {
  memberId: string
  year: number
  category: MembershipCategory
  amountCents: number
}

@Injectable()
export class MembershipYearService {
  constructor(
    private readonly em: EntityManager,
    private readonly wallet: WalletService,
    @Optional() private readonly clock: Clock = () => new Date(),
  ) {}

  /** The Paris calendar year at the clock's now. */
  currentYear(): number

  /** Read-only: is the current year uncovered for this member, and the two amounts. */
  async readDueStatus(em: EntityManager, memberId: string): Promise<MembershipDueStatus>

  /**
   * Inside the caller's transaction. Locks the member row (PESSIMISTIC_WRITE), then reads the
   * current year. Covered: returns null. Not covered: refuses `membership_category_required`
   * without a category, else returns the year, the category and its current amount. Writes
   * nothing.
   */
  async resolveDue(
    em: EntityManager,
    input: { memberId: string; category?: MembershipCategory },
  ): Promise<DueMembership | null>

  /**
   * Inside the same transaction, after the caller checked the balance: writes the
   * `membership_fee` wallet row, the year's row and its `wallet` payment, linked. Persists,
   * does not flush.
   */
  recordWalletPayment(
    em: EntityManager,
    due: DueMembership,
    recordedByUserId: string,
  ): { fee: MembershipFee; payment: MembershipPayment; entry: WalletEntry }

  /** The cooperative's two amounts (get-or-create with 1000 and 500). */
  async readAmounts(em?: EntityManager): Promise<MembershipAmounts>

  /** Admin: change the two amounts. Recorded years keep theirs. */
  async updateAmounts(input: MembershipAmounts): Promise<MembershipAmounts>
}
```

New in `apps/api/src/common/paris-time.util.ts`:

```ts
/** The Paris calendar year of an instant: 2026-12-31T23:30:00Z is 2027. */
export function parisYear(instant: Date): number
```

The members-module routes that need the year (`PUT :id/fee`, `GET`/`POST :id/fee/payments`,
`members/me`, the detail, the list filter) take it from `MembershipYearService.currentYear()`.
`MembersService.recordFeePayment` and `setExpectedFee` gain the year; `recordFeePayment` locks
the member row and creates the year's row when decision 7 says so.

New in `PurchaseGuard` (wallet):

```ts
/** Online: the fee is debited at once, so the balance must cover it. Same refusal and fields
 *  as the counter. Returns the balance. */
async assertFeeCovered(em: EntityManager, memberId: string, feeCents: number): Promise<number>
```

### Data model and migration

`MembershipFee` (table `membershipFee`):

| Change                    | Column                    | Meaning                                          |
| ------------------------- | ------------------------- | ------------------------------------------------ |
| new                       | `year` integer, not null  | the Paris calendar year this membership covers   |
| new                       | `category` text, nullable | `household` or `single`; null on migrated rows   |
| unique `memberId` dropped | —                         | a member now has one row per year                |
| new unique                | `(memberId, year)`        | one membership per member per year, the backstop |

`MembershipPayment` (table `membershipPayment`): new `walletEntryId` uuid, nullable, unique,
foreign key to `walletEntry`. Set only on a `wallet` payment.

New `MembershipFeeSetting` (table `membershipFeeSetting`): `id`, `householdAmountCents`
integer, `singleAmountCents` integer, `createdAt`, `updatedAt`.

`WalletEntry`: no column change; `reason` gains the value `membership_fee` (a text column, the
enum lives in the contract).

**One migration**, generated at step 1 with `pnpm --filter=api db:migrate:create` against the
disposable E2E database (port 5434 after `docker ps`; never `.env`, whose port 5111 is another
project's). The Typist reads the SQL first, removes the sixteen `*_search_idx` drop and create
lines and anything not listed above, writes in the worklog what it removed, then edits it by
hand to:

1. add `year` as `integer not null default 2026`, then drop the default (every existing row
   becomes the 2026 membership, the spec's decision; the literal 2026, not "the year the
   migration runs");
2. add `category` nullable; drop the old unique on `memberId`; add the unique on
   `(memberId, year)`;
3. add `walletEntryId` with its unique and its foreign key;
4. create `membershipFeeSetting` and insert one row with 1000 and 500;
5. write a `down()` that reverses each step (the down fails if a member has two years, which is
   right: it cannot be undone without losing data).

The Typist runs the migration up on the E2E database and checks with `mikro-orm schema:update
--dump` that the schema matches the entities, apart from the search indexes.

### Contracts

`members/contracts/member.contract.ts`:

```ts
export const MEMBERSHIP_CATEGORIES = ['household', 'single'] as const
export const membershipCategorySchema = z.enum(MEMBERSHIP_CATEGORIES).meta({ title: 'MembershipCategory', … })
export const MANUAL_MEMBERSHIP_PAYMENT_METHODS = ['cash', 'transfer', 'other'] as const
export const MEMBERSHIP_PAYMENT_METHODS = [...MANUAL_MEMBERSHIP_PAYMENT_METHODS, 'wallet'] as const
export const MEMBERSHIP_REFUSAL_CODES = ['membership_category_required'] as const

// feeSummarySchema gains: year (int), category (nullish), isRecorded (boolean).
// It now describes the current year; same fields as before otherwise.

export const membershipYearSchema = z.object({
  year: z.number().int(),
  category: membershipCategorySchema.nullish(),
  expectedAmountCents: z.number().int().nonnegative(),
  paidAmountCents: z.number().int(),
  state: membershipFeeStateSchema,
  payments: z.array(memberPaymentSchema),
}).meta({ title: 'MembershipYear', … })

// memberDetailSchema gains `memberships: z.array(membershipYearSchema)`, newest year first.
// `payments` stays: the current year's payments (what it meant before, for the one fee).

// setFeeSchema gains `year` optional; recordFeePaymentSchema gains `year` optional and
// `category` optional, and its `method` becomes the manual methods only.

export const membershipFeeAmountsSchema = z.object({
  householdAmountCents: z.number().int().positive(),
  singleAmountCents: z.number().int().positive(),
}).meta({ title: 'MembershipFeeAmounts', … })

/** What a purchase shows: whether the year is due and the two amounts, in euros. */
export const membershipDueSchema = z.object({
  year: z.number().int(),
  isDue: z.boolean(),
  householdEur: z.number().positive(),
  singleEur: z.number().positive(),
}).meta({ title: 'MembershipDue', … })

/** The fee a purchase took. */
export const chargedMembershipSchema = z.object({
  year: z.number().int(),
  category: membershipCategorySchema,
  amountEur: z.number().positive(),
}).meta({ title: 'ChargedMembership', … })
```

`GET admin/members/:id/fee/payments` gains an optional `year` query (default current).

Orders: `cartSchema` gains `membership: membershipDueSchema`. New `checkoutInputSchema`
`{ membershipCategory: membershipCategorySchema.optional() }`; the route must still accept a
call with no body, as the existing API tests send (the Typist checks how the body arrives when
none is sent and makes the schema accept it; the existing tests stay untouched).
`checkoutResultSchema` gains `membership: chargedMembershipSchema.nullish()`.

Distribution: `distributionMemberScreenSchema` gains `membership: membershipDueSchema`.
`createExpressOrderSchema` gains `membershipCategory` optional. `handoverSchema` gains
`membershipFee: chargedMembershipSchema.nullish()`. `HANDOVER_REFUSAL_CODES` gains
`membership_category_required`.

Wallet: `WALLET_ENTRY_REASONS` gains `membership_fee`, and its description says it is negative.

New routes, admin only, in a new `MembershipFeeSettingsController`
(`admin/membership-fee-settings`, tag "Admin Members"): `GET` and `PUT`, both
`membershipFeeAmountsSchema`. No id in the path.

### SPA

All text in French in `common.locales.fr.json`, with the English beside it in
`common.locales.en.json`.

- **Shared:** `features/common/components/membership-category-choice.tsx`: the membership line
  ("Adhésion 2027"), no remove button, and two choices "Foyer — 10,00 €" and "Personne seule —
  5,00 €" (the `SegmentedControl` of `@grocery/ui`). Test ids `membership-line`,
  `membership-category-household`, `membership-category-single`, `membership-line-amount`.
- **Cart** (`features/cart/components/cart-page.tsx`, `utils/cart-queries.ts`): when
  `cart.membership.isDue`, show the line above the total, add the chosen amount to the total
  shown, keep the checkout button disabled until a category is chosen, send it. Branch on the
  refusal `code`: `membership_category_required` refetches the cart and asks again;
  `insufficient_balance` says the shortfall; any other 409 keeps today's message.
  `checkout-confirmation.tsx` shows the fee taken when `membership` is set
  (`checkout-membership`).
- **Counter** (`features/distribution/components/express-order-form.tsx`): the same line and
  choice when `member.membership.isDue`, the total includes it, submit disabled until chosen,
  `membership_category_required` in the refusal texts. The success toast names the fee.
- **Account** (`features/account/components/account-page.tsx`): "Adhésion 2027 : réglée —
  Foyer, 10,00 €" or "pas encore réglée — elle sera ajoutée à votre premier achat de l'année"
  (`account-membership`).
- **Admin member page** (`member-fee-panel.tsx`, `member-detail-page.tsx`): the current year's
  panel keeps every existing test id and behaviour (amount, save, summary, record dialog); the
  record dialog asks the category when the year has no membership; below it, the earlier years
  (`member-membership-year-<year>`: category, amount, paid, state). The amount field and save
  are hidden when the current year has no membership.
- **Amounts** (`features/admin-members/components/membership-amounts-dialog.tsx`, opened from
  the members list page): two fields, `useState` (two fields, as AGENTS.md allows). Test ids
  `membership-amounts-open`, `membership-amounts-household`, `membership-amounts-single`,
  `membership-amounts-save`.
- **Wallet history:** the label of `membership_fee` ("Adhésion").
- The generated client is regenerated with `packages/openapi-generator`
  (`node preprocess/index.js` then `openapi-ts`) against the API run with
  `NODE_ENV=development` and `E2E=false`.

### Test order (vertical steps, each step's first failing test named)

Each step: the named test file is written and run red before any production file of the step;
the red log name and its error line go in the worklog at once.

1. **Membership year, settings, migration.** First failing test:
   `apps/api/src/modules/members/tests/membership-year.service.spec.ts` (database, injected
   clock): "a member with no row for the Paris year is due; at 2026-12-31T23:30:00Z the year is
   2027". Then in the same file: covered by a 2026 row at 2026-12-31T22:30:00Z (23:30 Paris)
   but due at 23:30Z; `resolveDue` refuses `membership_category_required` without a category;
   returns the category's amount; `recordWalletPayment` writes the three linked rows; two
   concurrent `resolveDue` + `recordWalletPayment` on two entity managers write one row and one
   wallet movement (warm the pool as the participation test does); `readAmounts` defaults to
   1000 and 500; `updateAmounts` leaves recorded years alone. A `parisYear` case in
   `paris-time.util.spec.ts`. Then the factory option, the removal of the row at validation
   and creation, `MEMBERSHIP_FEE_DEFAULT_CENTS`, and the migration.
2. **Online checkout.** First failing test: in `orders.controller.e2e-spec.ts`, "checkout
   refuses membership_category_required when the year is not covered, and writes nothing".
   Then: the cart read says due with both amounts; balance below the fee refused
   `insufficient_balance` with the shortfall, nothing written (no order, cart kept, no wallet
   row, no year); fee debited, year recorded, payment linked, result carries the fee; a second
   checkout carries nothing; a year an admin recorded carries nothing; a category sent when not
   due is ignored. Plus a `purchase-guard.spec.ts` case for `assertFeeCovered`.
3. **Counter.** First failing test: in `distribution.controller.e2e-spec.ts`, "an express sale
   for a member with no membership this year is refused membership_category_required". Then:
   the member screen says due; balance covering the products but not products plus fee refused
   with the shortfall, nothing written; the sale debits products and fee, the answer carries the
   fee and the balance after both; the next sale carries nothing; reversing the sale credits only
   the products and the year stays covered.
4. **Member and admin reads, hand recording, amounts.** First failing test: in
   `members.controller.e2e-spec.ts`, "GET members/me says the current year is not recorded for a
   member with no membership". Then: the detail lists the years newest first; a hand `payment`
   for an uncovered year without a category is 400, with a category creates the year at the
   current amount; an `adjustment` on an uncovered year is 404; `wallet` refused as a hand
   method; `PUT :id/fee` with a year; the list filter reads the current year; amounts GET/PUT,
   admin only (403 for a member), positive only.
5. **Accounting.** First failing test: in `profit-and-loss.controller.e2e-spec.ts`, "a fee taken
   from the wallet counts as membership fee and not as a sale". Then in
   `exports.controller.e2e-spec.ts`: the fees export lists it with method `wallet`, the same
   header as before; the wallet-movements export lists the `membership_fee` row.
6. **SPA.** Regenerate the client, then the screens above. No unit test seam on the SPA; the
   browser tests of step 7 are its tests. Typecheck and lint green.
7. **Browser tests.** First failing test: new `apps/web-spa-e2e/tests/membership-fee.spec.ts`,
   "the newcomer's cart shows the membership line and checkout waits for a category", written
   and run red before the seeder change. Then: choose "Personne seule", the order goes through,
   the account shows the paid year; at the counter the distributor sells to the newcomer, is
   asked the category, the sale goes through with the fee; an admin changes the amounts and the
   newcomer's cart shows the new amount. `resetDb` before each test. The newcomer gets a
   storage state like the other roles (`auth.setup.ts`, the `Role` type in `fixtures.ts`); no
   existing spec changes.
8. **Gates.** `pnpm lint`, `pnpm typecheck`, `pnpm test`, `pnpm build`, `pnpm e2e`, each in the
   background with its full log in the scratchpad, logs read in full.

### Living docs (close step)

The lot 1 page (the fee is now a membership per calendar year), the glossary ("membership",
"membership year", "membership category"), the lot 5 page (the `membership_fee` movement and
the online fee rule) and the lot 7 page (fees now also come from the wallet).

### Questions for the Architect

1. **Does a membership row cover its year even when it is not fully paid?** The plan says yes
   (decision 2). Without it, every 2026 member whose row says 0 € and no payment would be asked
   in December 2026, against the spec's "keep their current fee row as their 2026 membership",
   and an admin's partial payment would leave the year open to a second, automatic fee.
2. **Keep the per-member, per-year amount override of lot 1?** The plan keeps it (decision 6).
   It costs nothing, the existing browser test "fixer la cotisation attendue puis enregistrer un
   paiement" uses it, and dropping it would mean editing that test, which needs the human.

### Corrections at the reading

Architect, 2026-11-30:

- **Question 1: yes.** A row for the year covers it, paid or not. It is the only reading that
  keeps the 2026 rows as the 2026 membership, and from 2027 a row exists only through a payment
  (decision 3), so an unpaid covered year can come only from the migration or an admin.
- **Question 2: yes, keep the override, per year.** No existing test changes.
- **The setting line in `.env.example` and `.env.e2e`:** remove it, as decision 18 says. They are
  tracked templates with no secret.
- No other correction. The plan departs from no human decision.

Architect, 2026-11-30, on the blocker report:

- **Step 5 red run: accepted.** The test was green from the start because step 1 already writes
  the fee as a payment row. Removing `wallet` payments from the fee query turned it red, and the
  change was undone: that proves the test can fail. Tick the step and write this in the worklog.
- **An unpaid 2026 row covers 2026:** stands, from the human's decision that the existing rows
  become the 2026 membership. "Recorded as paid" in `fee-debited-at-checkout` is about the year a
  checkout records, which always has its wallet payment.

## Worklog

- 2026-11-30, Mason: read the reading list and the code listed above; wrote this plan. No code.
- 2026-11-30, Typist (session 1): read the reading list, the spec and this plan. Branch
  `feat/yearly-membership-fee`. The E2E stack (`grocery-e2e-db` on 5434, `grocery-e2e-maildev`) is
  already up and belongs to this project.
- Step 1, red: `scratchpad/step1-red.log`. Error lines: `Error: Cannot find module
'../membership-year.service' imported from .../members/tests/membership-year.service.spec.ts`
  and `TypeError: parisYear is not a function` (`paris-time.util.spec.ts`). Test files written
  before any production file of the step.
- Step 1, green: `scratchpad/step1-green.log` (members tests and `parisYear`, 56 tests) and
  `scratchpad/api-all-after-step1.log` (whole API suite, 50 files, 941 tests, all green).
- Step 1, migration `Migration20261130110341`: generated with `migration:create` against a scratch
  database `grocery_mig` inside the disposable E2E Postgres (5434), built by `migration:up` from
  the existing migrations, so the diff is exactly this change. Removed from the generated SQL: the
  eight `drop index …_search_idx` lines of `up()` and the eight `CREATE INDEX …_search_idx` lines of
  `down()`. Hand-edited as the plan says (year default 2026 then dropped, setting row 1000/500,
  `down()` reversed). Also changed: the old unique came back in `down()` as a constraint, not a
  unique index. Checked on `grocery_mig` with a member, a fee and a payment inserted first: up
  makes the row 2026 with no category; down then up again works; `schema:update --dump` after up
  shows only the search indexes and `normalize_search`. `grocery_mig` is mine; I drop it at the end.
  The tracked `.snapshot-grocery.json` is untouched (the CLI wrote `.snapshot-grocery_mig.json`,
  which I deleted).
- Small choices inside the plan, for the Mason to see: (a) `readAmounts` returns 1000 and 500 when
  the setting row does not exist and writes nothing, instead of creating it: a read (`GET /cart`)
  must not write, and two readers could create two rows. `updateAmounts` creates the row. The
  migration inserts it anyway. (b) `MembershipPayment.walletEntry` is `ManyToOne` + `@Unique`, the
  same shape as `WalletEntry.correctsEntry`. (c) `resolveDue` takes the member lock with a plain
  `select … for update` so it holds even when the caller already loaded the member. (d)
  `createMemberData` has two overloads so `withCurrentMembership: false` returns no `fee` and
  existing tests keep their types. (e) `MembersService` already reads the current year (fee
  lookups, list state, SQL filter) so the existing tests stay green at this step; step 4 adds
  the year parameters. (f) The `.env` templates lost only the setting line; the headings above it
  (`# Members`, `# Cotisation par défaut`) stay, as the plan says only the line goes.
- Step 2, red: `scratchpad/step2-red.log`. First failing test, error line: `AssertionError: expected
201 to be 409` for "checkout refuses membership_category_required when the year is not covered,
  and writes nothing" (`orders.controller.e2e-spec.ts`). Four more of the six new tests are red too
  (`expected undefined to deeply equal …` on the cart and the result, `expected 201 to be 409` on
  the shortfall); the admin-recorded-year test is green already, as a guard. 26 older tests green.
- Step 2, green: `scratchpad/step2-green.log` (orders and wallet tests) and
  `scratchpad/api-all-after-step2.log` (whole API suite, 50 files, 950 tests, all green).
- Step 2, answer to the plan's "how the body arrives when none is sent": `TypedBody` answers 400
  to a request with no `Content-Type: application/json` (the existing checkout tests send none), so
  it cannot be used here. I added `apps/api/src/common/optional-typed-body.ts` (`OptionalTypedBody`):
  same parse and same 400 shape as `TypedBody`, a missing body reads as `undefined` so the schema's
  `.default({})` applies, and the OpenAPI body is `required: false`. Not in the plan; no existing
  test changed. Also: `CartController` now injects the request `EntityManager` to read the due
  status, and `assertFeeCovered` calls `assertCounterPurchase` (same refusal, same fields).
- Step 3, red: `scratchpad/step3-red.log`. First failing test, error line: `AssertionError: expected
201 to be 409` for "an express sale for a member with no membership this year is refused
  membership_category_required" (`distribution.controller.e2e-spec.ts`). All six new tests are red;
  the 61 older ones in that file are green.
- Step 3, green: `scratchpad/api-all-after-step3.log` (whole API suite, 50 files, 956 tests, all
  green). Small addition: the two contract mappers of a due status and a charged fee live in one
  shared file, `members/membership-due.util.ts`, which the orders and distribution mappers both
  use (the orders mapper's own copy was removed). `HandoverResult` gets an optional `membership`;
  only `createExpressOrder` sets it.
- Step 4, red: `scratchpad/step4-red.log`. First failing test, error line: `AssertionError:
expected { expectedAmountCents: +0, …(2) } to deeply equal { year: 2026, category: null, …(4) }`
  for "GET members/me says the current year is not recorded for a member with no membership"
  (`members.controller.e2e-spec.ts`). Nine of the ten new tests are red; the 21 older ones in that
  file are green.
- Step 4, green: `scratchpad/step4-green.log` (members tests, 61) and
  `scratchpad/api-all-after-step4.log` (whole API suite, 50 files, 967 tests, all green). Notes:
  `MembersMapper.toFeeSummary`, `toMemberSelf` and `toMemberDetail` now take the year (and the
  detail takes every membership); `MembersService` gained `currentYear()` and `listMemberships()`;
  the hand recording runs in one transaction with the same `select … for update` as a purchase.
  The year in `setFeeSchema` and `recordFeePaymentSchema` is `membershipYearNumberSchema` (integer,
  2020 to the Paris year plus one, checked when the request is parsed); the query form
  `membershipYearNumberQuerySchema` is for `GET :id/fee/payments?year=`.
- Step 5, NO RED TEST: the plan's first test, "a fee taken from the wallet counts as membership fee
  and not as a sale" (`profit-and-loss.controller.e2e-spec.ts`, a real express sale with the fee,
  then the P&L), passed on its first run, and so did the exports test (`exports.controller.e2e-spec.ts`:
  the fee in `membership-fees` with method `wallet`, the `membership_fee` row in
  `wallet-movements`, same headers). Log: `scratchpad/step5-first.log`, 46 tests green. Reason: the
  accounting queries already read fees from `membershipPayment` whatever its method, and sales only
  from handover lines, and step 1 writes the wallet fee as a `membershipPayment` row. So step 5
  needs no production change. By the rule "a step with no red test is reported, not ticked", the
  box stays open. To show the new test guards something I broke the code once: adding
  `and mp."method" <> 'wallet'` to the fee query in `profit-and-loss.service.ts` makes it fail,
  `scratchpad/step5-red.log`, error line `AssertionError: expected +0 to be 500`. The change was
  reverted (`git checkout`). A helper in `accounting-test-data.ts` (`insertFeePayment`) now takes
  the method `wallet` and an optional `walletEntry`. Question for the Mason: accept step 5 as done
  on that evidence, or rule otherwise.
- Step 6: the API ran with `NODE_ENV=development E2E=false` on 3060 against the E2E database
  (built by an older `schema:fresh`, enough to boot and serve `/api/docs.json`; the process and
  its `pnpm` parent were stopped by their PIDs afterwards). Client regenerated
  (`node preprocess/index.js`, then `openapi-ts`); the diff is large because the generator
  reorders its output, the content change is the new types and the two new SDK calls
  (`membershipFeeSettingsControllerGet`, `membershipFeeSettingsControllerSet`). The checkout body
  comes out optional in the client (`body?: CheckoutInput`), as `OptionalTypedBody` intends.
  `pnpm typecheck` in `apps/web-spa` and `oxlint` are green; the browser tests of step 7 are this
  step's tests. French and English texts added side by side (`membership`, `cart.checkout.*`,
  `distribution.express.successWithMembership`, `distribution.refusal.membership_category_required`,
  `members.account.membership*`, `adminMembers.fee.*`, `adminMembers.membershipAmounts`,
  `wallet.reason.membership_fee`). The account page's old "Cotisation : état" sentence is replaced
  by the membership sentence (`account-membership`); no existing browser test read it. The members
  list page opens the amounts dialog from its header actions.
- Step 7, red: `scratchpad/step7-red.log` (the same text is in the Playwright task output). First
  failing test, error line: `Error: ENOENT: no such file or directory, open
'.../apps/web-spa-e2e/.auth/newcomer.json'` for "le panier de la nouvelle adhérente montre la
  ligne d'adhésion et la validation attend une formule" (`membership-fee.spec.ts`): the newcomer
  does not exist yet, so there is no saved session. The four tests are red: three on the missing
  session file, the counter one on `waiting for … filter({ hasText: 'Nina Newcomer' })` (no such
  member in the seed). Only the `Role` type (`fixtures.ts`, `env.ts`) was touched before this run,
  not the seeder.
- Step 7, code written, GREEN NOT SEEN (blocked, 2026-11-30 about 12:30 to 13:10): after the red run I
  added the newcomer to `E2E_USERS` (`e2e.fixtures.ts`), to the seeder (last, so no other member
  number moves: active, no membership row, a 30.00 EUR `payment_received`) and to `auth.setup.ts`.
  The green run of `membership-fee.spec.ts` then hung inside `globalSetup` (`mikro-orm schema:fresh
--run --seed E2eSeeder`, nothing printed after 12:31) because Docker (OrbStack) stopped
  answering: `docker ps` shows no container, `docker exec … psql` and `docker info` never return,
  for more than 20 minutes. I did not restart Docker: that would stop other projects' containers.
  I stopped my own hung processes by PID (the Playwright run, `mikro-orm`, the API and the SPA dev
  server it had started). The API tests and `pnpm e2e` both need Docker, so the browser suite and a
  final `pnpm test` could not run. Also left behind in the E2E Postgres: my scratch database
  `grocery_mig` (to drop with `drop database grocery_mig` once Docker answers).
  Gates that do not need Docker, run after all code was in: `pnpm lint` (exit 0, only warnings that
  were there before), `pnpm typecheck` (exit 0), `pnpm build` (exit 0); logs `gate-lint.log`,
  `gate-typecheck.log`, `gate-build.log` in the scratchpad.
- 2026-11-30, Typist (session 2), review fixes 1 to 6, 8 to 15, 19, 20 typed. Docker still
  answers nothing (`docker info` has no server part, `docker ps` is empty, no image left), and
  every vitest run needs it (global setup starts Postgres), so NO test could run this session.
  Finding 11: its test is written first (`assertYearAllowed` in `membership-year.service.spec.ts`)
  but its red could not be shown: the run (`scratchpad/fix11-red.log`) never got past `RUN v4.1.10`
  because the Postgres container could not start. Not shown red, not shown green: to run once
  Docker is back, with the whole API suite. The contract now keeps only "integer, 2020 or more";
  the service answers 400 above the current Paris year plus one (`resolveYear` in `MembersService`
  for the set-fee, record and list routes). Other changes: `membershipRefusalSchema`;
  `members/membership.mapper.ts` (static `MembershipMapper`, replaces `membership-due.util.ts`,
  also maps the amounts for the settings controller); `readDueStatus(memberId, em = this.em)` (the
  argument order changed, so `CartController` no longer injects the entity manager); one
  `lockMember` and one `amountFor` in `MembershipYearService`; default amounts as two constants
  in the setting entity; `MembersService.currentYear()` removed (controllers call
  `MembershipYearService`); type `MembershipFeeAmounts`; `toRecordedFeeSummary`; JSDoc fixes; SPA:
  `features/common/utils/membership-amount.ts`, typed `RefusalBody` in the cart, categories read
  from the generated enum, a year field (`member-fee-year`) in the record dialog (category asked
  when that year has no membership), account sentence reworked (`membershipRecorded` for a year
  with nothing expected, category on every recorded state). The client was NOT regenerated: only
  one description text of a schema changed and booting the API needs the database; to redo when
  Docker is back. Gates run after the fixes: `pnpm lint` 0, `pnpm typecheck` 0, `pnpm build` 0
  (`fix-lint.log`, `fix-typecheck.log`, `fix-build.log`).

- 2026-11-30, Mason, blocker: Docker (OrbStack) does not answer (`docker info` times out after 15 s,
  checked three times since the Typist first saw it). The API tests and the browser suite both
  need it, so `pnpm test` and `pnpm e2e` cannot run, and steps 7 and 8 stay open. Nobody
  restarted Docker, because that stops other projects' containers. Lint, typecheck and build are
  green after the review fixes (`ccf28ea`, `b695098`). Left for when Docker answers: drop the
  scratch database `grocery_mig`, regenerate the client, run `tests/membership-fee.spec.ts` alone,
  then the full `pnpm e2e` and `pnpm test`. Step 5 has no red test of its own (the accounting
  queries already read the wallet fee). A mutation that left out `wallet` payments made it red.
  The Architect is asked to rule whether that counts. Reported to the Architect.
- 2026-11-30, Typist (session 3), Docker back. `grocery_mig` dropped. Finding 11 red:
  `scratchpad/fix11-red2.log`, with the check disabled (`if (false && …)`, restored from a copy):
  `AssertionError: expected function to throw an error, but it didn't` at
  `membership-year.service.spec.ts:196` (the 2029 case). Check restored, test green.
  `pnpm test`: `scratchpad/gate-test.log`, exit 0: api 50 files / 970 tests, ui 136, i18n 15.
  Found by booting the API for the client: the default amounts I had exported from
  `membership-fee-setting.entity.ts` (review fix 6) stopped the API from starting
  (`MetadataError: Metadata for entity MembershipFeeSetting not found`), because MikroORM's
  discovery expects only classes in an entity file, while the tests filter the exports and stayed
  green. Moved to `membership-amounts.defaults.ts` (commit 48aa3e4), client regenerated (only the
  year description changed). `membership-fee.spec.ts` alone: `step7-green2.log`, 5 passed.
  Full `pnpm e2e`: `gate-e2e.log`, 245 passed, 1 failed: `wallet-topup.spec.ts:105` (known flaky),
  rerun once alone, `e2e-topup-rerun.log`, 8 passed. No existing spec broke on counts or on the new
  member. Final lint, typecheck, build: exit 0 (`final-lint.log`, `final-typecheck.log`,
  `final-build.log`).

## Implementation Checkboxes

- [x] Step 1 — membership year service, settings entity, `parisYear`, factory option, no row at
      validation or creation, `MEMBERSHIP_FEE_DEFAULT_CENTS` removed, migration (red logged)
- [x] Step 2 — online checkout with the fee, cart read, `assertFeeCovered` (red logged)
- [x] Step 3 — counter express sale with the fee, member screen, reversal keeps the fee (red
      logged)
- [x] Step 4 — member and admin reads, hand recording per year, amounts routes (red logged)
- [x] Step 5 — accounting reads the wallet fee (red logged)
- [x] Step 6 — generated client and SPA screens, French texts
- [x] Step 7 — E2E seed newcomer and `membership-fee.spec.ts` (red logged)
- [x] Step 8 — all five gates green, logs read in full

## Notes & Snippets

## Diff-Review Findings

Review of `git diff staging...HEAD` at `365309e`, run by the Mason on 2026-11-30 with the
`code-review` skill: two fresh reviewers, one on the standards, one on the spec. Each finding
carries its ruling: **fix** (sent to the Typist) or **answer** (left as is, with the reason).

### Standards

1. Hard: `MEMBERSHIP_REFUSAL_CODES` has no `z.enum(…).meta()` schema (constitution, "Enums live in
   contract files and are exposed through `.meta()`"). **Fix:** add `membershipRefusalSchema`
   like `PURCHASE_REFUSALS` in `wallet.contract.ts`.
2. Hard: `membership-category-choice.tsx` exports a helper beside the component (constitution,
   "One export per file for React components"). **Fix:** move `membershipAmountEur` to
   `features/common/utils/`.
3. Mapping in the controller (`MembershipFeeSettingsController.toContract`) and in a util
   (`membership-due.util.ts`) (constitution, "Controllers map entities to contracts through a
   mapper"). **Fix:** move both into a mapper (`membership.mapper.ts` in the members module).
4. `CartController` injects `EntityManager` only to call `readDueStatus`. **Fix:** give
   `readDueStatus` a default entity manager, as `readAmounts` has.
5. Duplicated member lock and duplicated "amount of a category" in `resolveDue` and
   `recordFeePayment`. **Fix:** one `lockMember` and one `amountFor` in
   `MembershipYearService`, used by both. The third place that builds a `MembershipFee`, the
   test factory, stays: **answer**, test data is built by hand across the factories.
6. Defaults 1000 and 500 written in three places. **Fix:** one exported constant for the entity
   and the service. The migration keeps its literals: **answer**, a migration must not import
   code that can change later.
7. `(cents / 100).toFixed(2)` repeated in the SPA. **Answer:** the whole SPA formats amounts this
   way today; a shared money formatter is a separate refactor.
8. `member-fee-panel.tsx` repeats `['household', 'single']`. **Fix:** read the categories from the
   generated enum.
9. Middle man `MembersService.currentYear()`. **Fix:** call `MembershipYearService.currentYear()`
   directly. `PurchaseGuard.assertFeeCovered` calling `assertCounterPurchase`: **answer**, it
   names the online fee rule in the one place that decides balance refusals (spec, "the fee,
   debited at once, needs the balance to cover it").
10. `MembershipFeeAmountsInput` also used as a response type. **Fix:** name the type
    `MembershipFeeAmounts`.
11. The year range in `member.contract.ts` reads `new Date()`, not the service's clock (raised by
    both reviewers). **Fix:** the contract keeps "an integer from 2020"; the service checks "at
    most the current Paris year plus one" with its clock and answers 400.
12. Untyped cast on the refusal body in `cart-page.tsx`. **Fix:** a typed `RefusalBody`
    interface, as `express-order-form.tsx` has.
13. `toFeeSummary(fee, fee.year)` repeats its argument. **Fix.**
14. Stale JSDoc on `MembershipFeeSetting` ("created on first read") and a double space in the
    `createMember` JSDoc. **Fix.**
15. `walletEntryReasonSchema` description wraps mid-sentence. **Fix.**
16. Generated client: a clean regeneration, the churn comes from module import order. No action.

### Spec

17. Documentation and journal missing. **Answer:** the close step writes them (Mason).
18. `suite-green` has no green run of `pnpm test` and `pnpm e2e`: Docker stopped answering.
    **Answer:** open until Docker answers; reported to the Architect as a blocker.
19. `admin-sees-years`: the screen records a payment only for the current year. The spec says "can
    still record a payment by hand for a year". **Fix:** a year field in the record dialog,
    default the current year; the category is asked when that year has no membership.
20. `member-sees-year` on the account page: a migrated 2026 row (0 € expected, no payment) reads
    "0.00 € payés sur 0.00 €", and the partly-paid text leaves out the category. **Fix:** a
    recorded year with an amount of 0 reads "enregistrée" with no amounts; every recorded state
    shows the category ("—" when none). An uncovered year shows no amount: **answer**, the amount
    depends on the category the member has not chosen yet; the sentence says it will be added to
    the first purchase.
21. `ledger-append-only` tested only through the reversal of an express sale. **Answer:** that
    reversal is the only way an order is cancelled today (Program Design, facts).
22. Scope: `OptionalTypedBody` and the per-year override. **Answer:** the first keeps existing
    tests unchanged, the second is the Architect's ruling on question 2.
23. Design: "a row covers its year whatever its paid state" and "no row at validation" differ from
    the spec's "records the year's membership as paid". **Answer:** both are plan decisions the
    Architect approved (Corrections at the reading, question 1); the human's spec decision keeps
    the 2026 rows as the 2026 membership. The close report repeats it for the human.

### After the review

24. Follow-up to fix 6, found by the Typist when it started the real API: exporting the default
    amounts from the entity file broke MikroORM's entity discovery (`Metadata for entity
MembershipFeeSetting not found`). The tests filter the exports, so they stayed green. Fixed in
    `48aa3e4`: the constants moved to `membership-amounts.defaults.ts`. The Mason read the diff
    (five files, 17 lines). No new review: it moves two constants and changes no behaviour.

### Close, Mason, 2026-11-30

Every acceptance criterion is ticked in the spec, each checked against a test that ran:
`membership-year.service.spec.ts`, the orders, distribution, members and accounting route tests,
and `membership-fee.spec.ts` in the browser. Gates on the final state: lint, typecheck and build
exit 0; `pnpm test` 970 API tests green; `pnpm e2e` 245 passed and 1 failed, the known flaky
`wallet-topup.spec.ts:105`, which passed when rerun alone (8 passed). Logs in the session
scratchpad: `gate-test.log`, `gate-e2e.log`, `e2e-topup-rerun.log`, `final-*.log`.
