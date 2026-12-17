# Journal

Project history, newest first. Written by hand, one dated entry per
task — never generated.

## 2026-12-17

- Supplier order e-mailed to the members who collect it (GRO-5): built, reviewed and closed on
  `feat/pickup-slot-order-mail`.
  - **What changed.** An admin can attach a participation slot to a supplier. When the order leaves,
    by hand or automatically, each member on the slot gets it by e-mail: products, quantities, and
    the supplier's contact name, phone and address. A member who signs up later gets it at the
    sign-up; so do the members of a slot attached later. The supplier form has three new fields. Once
    the order has gone to the members, the supplier of the slot is locked. The admins get one alert
    when members were not reached.
  - **How it works.** The order goes to the next Paris day that has a live slot of the supplier, at
    the distribution day at the latest when the rhythm is on. The link is computed, never stored
    (`slot-order.util.ts`). Participation owns the rule and the mails and reads purchasing's
    `SupplierOrder`; purchasing imports participation. One migration, two nullable columns. `markSent`
    now takes the moment of the send, so the automatic run stamps its own instant. Every mail gives
    up after 10 seconds on a server that does not answer.
  - **On the way.** Two reviewers found 18 points: 8 fixed, 10 answered. One waits for a ruling: an
    earlier slot or a rhythm change can undo the lock. A `playwright install` run by the Typist
    removed two browser builds of other projects from the machine's shared cache.
  - **Gates.** Lint, typecheck, build and `pnpm test` (1095 API tests) green. The full browser run:
    257 passed, no rerun.
  - **Left open.** Three lines of the spec wait for the human's confirmation, the lock ruling, and four
    retro proposals in the archived spec.

## 2026-11-30

- Product pickup date (GRO-7): built, reviewed and closed on `feat/product-pickup-date`.
  - **What changed.** The shop's product card and product page say when a member picks the
    product up. A pre-order product: « À retirer le vendredi 4 décembre ». A shelf product:
    « Disponible à la prochaine distribution », with no date. A product sold both ways: both
    lines. A pre-order product whose supplier has no schedule, or a schedule that is off, shows no
    pickup line.
  - **How it works.** The date is the supplier's next distribution whose order has not left: its
    sending moment has not come and no order of that supplier was sent since 00:00 on the previous
    distribution day. The rule is pure (`pickupDistribution` in `order-schedule.util.ts`). The
    run's "already sent" boundary moved there as `alreadySentSince`, and the run calls it: same
    behaviour (the Architect's ruling). The shop product carries `preOrderPickupDay`, a Paris day.
    `PickupDayService` computes one date per supplier with two queries per page; it reads
    purchasing's `SupplierOrder` entity, and the catalog module still never imports the purchasing
    module (ruling). No migration.
  - **On the way.** The Typist's step 2 commit broke the typecheck and was fixed in the next
    commit. The query-count test could not go red (it guards against a regression). Two reviewers
    found 15 points: 6 fixed by the Mason, 8 answered in the work document, and the
    living docs written at the close.
  - **Gates.** Lint, typecheck, build and `pnpm test` (1006 API tests) green, again after the
    review fixes. The full browser run: 253 passed. After the review fixes, the three shop browser
    specs: 15 passed. Documentation build green.
  - **Left open.** Four retro proposals in the archived spec.

- Vegetable basket composition (GRO-9): built, reviewed and closed on
  `feat/vegetable-basket-composition`.
  - **What changed.** An admin writes the week's composition of a product, free text, on the
    product page, and can replace or clear it. The shop's product page shows it with its date
    ("Composition du 2 décembre"); the product card shows a mention. A product with none shows
    nothing new.
  - **How it works.** The composition has its own table, `productComposition`, one row per
    product: text (trimmed, at most 1,000 characters), date and author. Its own route writes it
    (`PUT` and `DELETE` on `admin/products/:id/composition`), so the product's version, which
    guards the full form, never moves; the Architect ruled that a table of its own still "lives on
    the product". Clearing deletes the row: no history, no expiry. The shop never gets the author.
  - **On the way.** The review found two unformatted files, a hard-coded dash, a missing JSDoc
    and two duplicated shapes; all fixed by the Mason. Three points were answered and kept.
  - **Gates.** Lint, typecheck, build and `pnpm test` (984 API tests) green. The full browser run
    had 246 passed and 3 failed, none on a touched screen; all three passed when rerun alone. One
    is the known flaky accounting test; `distribution-screen.spec.ts` (seed reset answered 500)
    and `distribution-wallet.spec.ts` are not on the flaky list. No test was edited.
  - **Left open.** `suite-green` is not ticked until the Architect rules on the two new failures.
    The spec's architecture line still says "lives on the product". Four retro proposals are in
    the archived spec.

- Yearly membership fee: built, reviewed and closed on `feat/yearly-membership-fee`.
  - **What changed.** The general assembly set the fee at 5 € for a single person and 10 € for a
    household, once per calendar year. The first purchase of a year that has no membership adds
    it, online and at the counter. The member, or the distributor, chooses the category before
    confirming. The fee is taken from the wallet at once, as a movement of its own
    (`membership_fee`), never as an order line. It reaches the profit-and-loss account and the
    fees export as a fee, never as a sale.
  - **How it works.** `membershipFee` now holds one row per member and year, with a category
    and the amount it was recorded with. A year is covered as soon as its row exists, paid or
    not (the Architect's ruling). The old rows became the 2026 memberships. The member row is
    locked, so two purchases at once record the year once. An admin changes the two amounts and
    can still record a year by hand. `MEMBERSHIP_FEE_DEFAULT_CENTS` is gone.
  - **On the way.** Docker stopped answering for part of the afternoon, and the gates waited. The
    accounting step had no red test of its own, because the queries already read the new rows.
    A mutation check stood in for it, on the Architect's ruling. Two reviewers found 23 points;
    16 were fixed and 7 answered in the work document. A fix that exported constants from an
    entity file broke the API at start-up while the tests stayed green; it was caught and fixed.
  - **Gates.** All five green: 970 API tests, 245 of 246 browser tests. The one failure was the
    known flaky `wallet-topup.spec.ts`, which passed when rerun alone. No existing test was
    edited.
  - **Left open.** For the human: an unpaid 2026 row covers 2026, which reads the spec's "records
    the year's membership as paid" loosely. The retro proposals are in the archived spec.

## 2026-11-26

- E-mail templates: built, reviewed and closed on `feat/email-templates`, stacked on
  `feat/supplier-order-schedule`.
  - **What changed.** The 13 mails the API sends now use React Email templates on one shared
    layout: the logo and the name Lay'picerie in the header, the market colours, a footer saying
    the mail is automatic. All are in French. The account and membership mails were still in
    English, and so were the four membership SMS; both are French now.
  - **How it works.** Each mail has one render function. It returns the subject, the HTML and a
    text version made from the same HTML. React escapes what people type. The logo travels
    inside the mail, as an inline `cid:` image. The order to the supplier has no logo, so its CSV
    stays its only attachment (the human's word). A new `COOPERATIVE_NAME` setting names the
    cooperative and the sender. `pnpm --filter=api email:preview` shows every template.
  - **On the way.** The planned split of `.swcrc` did not work with the Nest CLI, so the build
    now reads TSX in every file, and the tests still allow it only in the templates folder. The
    review found missing JSDoc, names, return types and an unescaped quote in the sender name.
    All were fixed.
  - **Gates.** Lint, typecheck, build and tests are green: 915 API unit tests, 406 API route
    tests, and 238 of 242 browser tests. The four browser failures were not about mails, and
    each passed when rerun alone.
  - **Left open.** Five retro proposals in the archived spec. The API route tests do not run
    under `pnpm test`. The spec's notes still name the logo's old path.

- Automatic supplier orders: built, reviewed and closed on `feat/supplier-order-schedule`.
  - **The rhythm.** An admin gives each supplier a schedule from the supplier list: a weekday
    every week, in even or odd ISO weeks, or the 1st to 4th or last weekday of the month, and a
    sending moment "the last [weekday] before, at [hour]", all in Paris time. The list shows the
    next distribution and its sending moment. The supplier form also gained the contact e-mail,
    which no screen could set before.
  - **The e-mail.** "Send" now e-mails the supplier, with the export CSV attached and the
    referent in copy. With no address the order is marked sent and the screen says so; when the
    e-mail fails the order stays a draft and every admin is alerted. The order detail says
    whether it was sent by hand or automatically, and to which address.
  - **The run.** A job ticks every five minutes and sends each distribution at most once, under a
    row lock with `SKIP LOCKED`, catching up late until the distribution day starts. Admins get a
    summary after each send and an alert on each failure or missed distribution. Nothing is
    retried on its own.
  - **On the way.** The plan found that the spec's "already sent" window would have blocked every
    send after the first; the Architect moved it to 00:00 on the previous distribution day. The
    review led to one refactor commit (shared helpers, enums from the contracts).
  - **Gates.** All five green: 826 API tests, 242 browser tests, no flaky rerun.
  - **Left open.** The glossary words, whether the supplier list should show the next sending
    moment still to come, and the "late switch-on" rule to sign into the spec. Five retro
    proposals wait in the archived spec.

- UI redesign "neighbourhood market": closed. PR #24 brought the four slices to `staging` in one
  squash, together with lot 7 (accounting and exports), which the branch was built on. Slices 03
  and 04 were merged into the parent branch first, with one conflict in this journal; on the merged
  branch 886 unit and API tests and 235 browser tests passed. The spec and its slice folder move to
  the archive. Left open: the 13 px toasts, the place of the balance block, the before-and-after
  screenshots, and the slices' retro proposals. The squash of PR #23 and PR #24 used the raw commit
  list as the body, because the repository was set to "commit messages"; it is now set to the pull
  request title and description, and both pull requests carry a `BEGIN_COMMIT_OVERRIDE` block.

## 2026-11-25

- Diagnosis of the 500 on reversing a reversal: fixed on `fix/reverse-reversal-500`. The cause was
  in the test setup, not the app. Supertest started the app on a random port for each request,
  and macOS could hand out a port another local program held on 127.0.0.1, which then answered
  instead. A harness showed 4 stray answers and 2 connection resets in 18,000 calls before the
  fix, none after. The test app now listens once on 127.0.0.1, pinned by a regression test. This
  also explains the wallet and distribution tests that failed now and then since lot 5. All
  gates green (605 API tests). Proposed: check route ids as UUIDs, since a bad id answers 500.

- UI redesign "neighbourhood market", slice 03, distribution table: built and reviewed on
  `feat/ui-market-distribution`, in its own worktree beside slice 04.
  - **The table.** The member search now lives in the layout, once. From 1024 px it is a
    400 px column on the left that stays in view; below that it sits above the page. Picking
    another member opens their page at once, and the open member is marked as current.
  - **A member's page.** It reads like the mockup: the name in Lora, the balance in a slate
    block, then "À remettre" with one card per order. Each card has one list of lines, which
    still shows why a line is not ready. Its kraft footer holds the total and a 72 px "Valider la
    remise". Warnings come next, in a squash box, then 72 px buttons for a payment and an express
    sale.
  - **Other screens.** The express sale, the receipt and the wallet dialogs follow the same look.
    Forced capitals and raw amber are gone.
  - **How it was built.** A Typist wrote a new browser test at 1194 and 768 px, seen red first at
    each of three steps. The review led to one shared receipt notice and the new translation keys
    in one block. The screenshots found cramped names in the search column, now fixed.
  - **Gates.** All five pass: 187 browser tests and 874 unit and API tests. One known flaky
    wallet test failed once in the full run and passed alone.
  - **Left open for the Architect.** The shared toasts are 13 px with colours from outside the
    theme; fixing that needs `packages/ui`. Four retro proposals wait in the work document.
  - The parent spec stays open for slice 04.

- UI redesign "neighbourhood market", slice 04, back office: built and reviewed on
  `feat/ui-market-back-office`, in its own worktree beside slice 03. The sidebar is cream, with
  the awning band, "Grocery" in Lora and a subtitle, six links with an icon and a label, the
  current one in sage, and a straw "Ouvrir la distribution" button at the bottom. On a desktop it
  now folds away whole instead of shrinking to icons. Every page opens with a 52 px Lora title and
  its explanation; stock and slot details show their numbers in small cards. Tables sit in one
  framed look, statuses are word badges in four tones, and rows waiting for review get a new
  straw tint in the theme. `ListPagination` takes optional labels; the back office shows
  "Précédent", "Suivant" and "Page 1 / 3". Forced capitals, a raw amber notice and faded archived
  rows are gone. A new browser test at 1440 and 1194 px, light and evening, drove it in five
  steps, each seen red first. The screenshots found cut search placeholders and a price on two
  lines; both fixed. All five gates green (886 unit and API tests, 219 browser tests); the known
  accounting period test failed once and passed alone. Six retro proposals and two open points
  wait in the work document. The parent spec stays open.

- UI redesign "neighbourhood market", slice 02, member space and sign-in: built and reviewed on
  `feat/ui-market-redesign`. Below 768 px the shop and member area now have a tab bar fixed at the
  bottom (Shop, Cart, Participation, My account; Sign in for visitors), with the current tab marked
  and the cart count on its icon. The top bar on a phone keeps the name and one "Menu" button for
  the settings, the back office and sign-out. From 768 px the top links are as before, with an icon
  each. CSS decides which bar shows, so both stay in the page: the phone controls have their own
  testids, and a test that looks a navigation word up by its text must scope its search. The awning
  band tops the shop, member area and sign-in pages; sign-in shows the name in Lora. The shop cards,
  the cart and the slot cards fit at 390 px, and the member screens lose forced capitals and raw
  colours. One new browser test at 390 px drives it, written step by step and seen red first. The
  usage limit stopped the first Typist after step 1; a second one did steps 3 to 5. The review led
  to one shared auth link and small fixes. The screenshots found a cut cart row the test had
  missed, because the table frame scrolls on its own; the check now looks there too. Inter is no
  longer loaded from Google Fonts. All five gates green (875 unit and API tests, 172 browser
  tests). Two older flaky tests failed once each and passed on the rerun: the accounting period
  test from slice 01, and a quick-add test of the cart that also fails without this slice's code.
  Six retro proposals wait for the human in the work document. The parent spec stays open for
  slices 03 and 04.

- UI redesign "neighbourhood market", slice 01, theme and shared components: built and reviewed on
  `feat/ui-market-redesign`. The Citrus theme is gone. The app now uses cream paper, ink-brown
  text, sage and squash actions, Lora headings and Onest text, with an evening mode on slate. The
  text scale is raised in the theme, so body text is 18 px and nothing is under 14 px. Buttons,
  fields, selects and tabs are 44 to 52 px high, with 2 px ink-brown borders and 12 px corners. A
  new awning band component waits for slices 02 to 04 to place it. Every text pair of both modes
  passes 4.5:1, and a new unit test in `packages/ui` checks it. A Typist coded it in four steps,
  each test written first and seen failing. The review found two real gaps, both fixed:
  destructive menu items unreadable at night, and four unused fields still too short. On the
  Architect's word, one class changed in the add-to-cart control, whose sage text was unreadable
  on slate. The final full runs are green (875 unit and API tests, 150 browser tests). Left open:
  a period-picker race found in the accounting screen, which predates the slice and needs its own
  task; the phone layout of the member space, for slice 02. The slice documents stay beside the
  parent spec, which is still open.

## 2026-11-24

- Lot 7, accounting and exports, the last delivery lot: built and reviewed on
  `feat/accounting-exports`. Admins record association expenses (rent, insurance, utilities,
  equipment, bank fees, other). The expense ledger is append-only: a mistake is cancelled once,
  with a reason, by an opposite row dated the day of the cancellation. Admins read a
  profit-and-loss account for any period, read in Paris time: sales and cost of goods sold come
  from handovers (express sales included, checked in the code), fees from fee payments, and
  wallet money stays off it. Five CSV files (wallet movements, sales, purchases, fees, expenses)
  match the account's figures and guard text against spreadsheet formulas. Three Typists coded
  it in seven steps, test first. The review found naming, typing and placement points, all fixed
  or answered in the work document. All five gates are green (726 API tests, 140 browser tests);
  one distribution test failed once with a 500 and passed on the rerun. Open for the human: two
  spec lines the Architect amended at the plan reading, and seven retro proposals in the spec.
  A six-check feature review then found 51 points (missing tests, copied code, return types,
  comments, French wording, a download revoked too early), all fixed on the human's word. The
  CSV writer and the download helper are now shared with the purchasing export, whose file stays
  byte for byte the same. 735 API tests and 143 browser tests green; two known flaky tests passed
  on the rerun. The report sits beside the spec.

- Lot 6, participation planning: built and reviewed on `feat/participation-planning`. Admins create,
  edit, cancel and delete time slots with a number of places. Members sign up while places are
  left, and leave until 7 days before the start. Admins can sign up or remove anyone until the slot
  ends. A member cannot hold two overlapping slots. The last place and the no-overlap rule hold
  under row locks on the member and the slot, proven by two service tests that fail without the
  lock (the HTTP test app has a pool of one connection, so it cannot prove a lock). The Typists
  coded it in nine steps, test first. The review found four standards points (mapper check,
  schema derivation, hand-written page meta, names), all fixed. All five gates are green (601 API
  tests, 132 browser tests). Fixed after the close, on the human's word: a cancelled slot can no
  longer be edited, the API refuses it with `slot_cancelled`. A six-check feature review then
  found 43 small points (missing tests, copied code, names, comments, French wording), all fixed:
  604 API tests and 135 browser tests green. The report sits beside the spec.

## 2026-11-23

- Lot 5, slice 03, refund, and the close of lot 5: built and reviewed on `feat/online-topup`. An
  admin can record money given back to a member. It is one negative ledger row, checked under a
  lock so it never goes beyond the balance, and nothing is sent to HelloAsso. The admins now get
  one e-mail when a top-up is paid short, once per top-up. The Typist coded it in four steps and
  the full suites are green (512 API tests, 123 browser tests). The two reviewers found nothing
  blocking. Open: some wallet tests fail now and then under load in a full run (seen in slices 02
  and 03, cause not found), and the human check against the real HelloAsso sandbox. The lot is
  closed: its spec and all slice documents are archived together in `project-management/archive/`.
- Lot 5, slice 02, payment correction and negative balance: built and reviewed on
  `feat/online-topup`. Staff can correct a payment typed by hand. The correction is a new
  reversing row, allowed once per payment, and it may leave the balance below zero. One purchase
  guard now refuses at the counter, for express orders, and in the online cart and checkout. A
  negative balance e-mails every admin and the member once. The Typist coded it in seven green
  commits with the full end-to-end suite. The review asked for typed refusal codes, now fixed.
  Left alone on purpose: the archived lot 4 files under `specs/` still say the balance is never
  negative. The underpaid top-up notice moved to slice 03.
- Lot 5, slice 01, online top-up through HelloAsso: built and reviewed on `feat/online-topup`.
  Members top up from the account page and are credited once HelloAsso confirms the payment.
  The Typist coded the plan, the HelloAsso facts came from a research file, and a two-reviewer
  review caught two real faults (an unknown payment state ended as a final failure, and a down
  provider was never throttled), both fixed. Open: the human check against the real HelloAsso
  sandbox, and two questions for the Architect (a refused card retried in the same checkout, and
  an underpaid payment that stays pending). Slices 02 and 03 are still to do.

## 2026-11-22

- chisel init: installed the dev-workflow socle.
