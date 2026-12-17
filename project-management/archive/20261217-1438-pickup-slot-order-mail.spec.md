# The supplier order, e-mailed to the members who collect it

**Status:** done

Tracker: GRO-5 (Plane perso, project GRO).

Approved by the human on 2026-12-17, with the Architect's decisions and the known limits.

---

> 🧑 **REVIEW CAREFULLY** — human decision surface. Read it all before code.

## Context

Some participation slots consist of collecting an order from a supplier. Today nothing links a
slot to a supplier, so the members on the slot do not know what to bring back to Lay'picerie.

GRO-5 decides the need: an admin can attach a slot to a supplier; when the order leaves, the
members on the slot get it by e-mail; someone who signs up after that gets it at sign-up. Manual
and automatic sends both count.

Decided by the human on 2026-12-17:

- **Which slot.** The order goes to the next day that has a live slot of this supplier starting
  after the send. Every slot of that day gets it. When the supplier's rhythm is on, the slot must
  take place on the distribution day at the latest.
- **Which suppliers.** Any supplier that is not archived, whatever its delivery mode.
- **Attaching late.** A slot attached after the send gives its members the order at once. Once
  the order has gone to the members of a slot, the supplier of that slot can no longer change. To
  fix a mistake, the admin cancels the slot and makes another.
- **What the e-mail says.** Products and quantities, the supplier's contact name, phone and
  address. No price. The address is a new, optional field on the supplier.
- **When an e-mail fails.** It never undoes the send or the sign-up. The admins get one alert
  that names the members not reached. No automatic retry.

## Scope

**Included:**

- An optional supplier on a slot: in the admin slot form, on the admin slot list and slot page.
- The supplier form gains three optional fields: contact name, contact phone and address. The
  first two exist in the database, but no screen can set them.
- The order e-mail to the members of the slot: when the order is sent, at a sign-up (by the
  member or by an admin), and when a slot is attached after the send.
- The alert e-mail to the admins.

**Not Included:**

- Any e-mail when a slot is cancelled, moved, or left by a member.
- A "send again" button, or an automatic retry.
- A screen where members read the order, or the supplier's name on the member's slot card.
- Prices, the CSV file or the supplier's notes in the e-mail.
- The supplier's delivery mode on any screen.
- An SMS to members who have no e-mail address.

## Acceptance Criteria

Attaching:

- [x] **attach-supplier** — An admin creates or edits a slot with a supplier, or with none. The
      slot list and the slot page show the supplier's name.
- [x] **archived-supplier-refused** — Attaching an archived supplier is refused. A slot that
      already has a supplier archived since can still be edited.
- [x] **supplier-contact-fields** — An admin sets and clears the contact name, the phone and the
      address in the supplier form.

Which slot gets the order:

- [x] **next-slot-day** — With slots on 18 and 25 December, an order sent on 16 December goes to
      the members of the 18 December slot only. Two slots on 18 December both get it.
- [x] **cancelled-or-started-skipped** — A cancelled slot, or one that had started at the moment
      of the send, never gets the order.
- [x] **bounded-by-distribution** — Rhythm on, distribution on Friday 18 December, order sent on
      16 December: a slot on 18 December gets it. If the only slot is on 25 December, nobody does.
- [x] **no-rhythm-no-bound** — Rhythm off or not set: the next slot day gets the order, however
      far it is.

Sending:

- [x] **manual-and-automatic** — Both kinds of send e-mail the members. Each member gets their
      own message, with no other member's address in it. Each order is its own e-mail.
- [x] **sent-without-supplier-address** — An order marked sent by hand, with no e-mail to the
      supplier because they have no address, still goes to the members.
- [x] **late-sign-up** — A member who signs up after the send, alone or through an admin, gets
      the order. Once the order is received or closed, nothing is sent.
- [x] **late-attach** — Attaching a supplier whose order has left e-mails the members already on
      the slot, under the same conditions.
- [x] **unrelated-edit-silent** — Editing a slot without changing its supplier sends nothing.
- [x] **supplier-locked** — ~~When an order already sent belongs to the slot and somebody is signed
      up, changing or removing the supplier is refused with a code.~~ When an order already sent
      belongs to the slot, and it was still open when the earliest member still on the slot signed
      up, changing or removing the supplier is refused with a code. (Architect, 2026-12-17 14:55, at the plan
      reading; confirmed by the human, 2026-12-17 16:06.) The form disables the field and says why. The
      other fields stay editable under today's rules.
- [x] **mail-content** — The e-mail, in French, gives the supplier, the day and times of the slot
      in Paris time, each product with its quantity and unit, and the contact name, phone and
      address. An empty contact field shows no line. No price.

Failures:

- [x] **failure-isolated** — When a member's e-mail fails, the order stays sent, the sign-up or
      the slot edit stays saved, the request succeeds, and the other members get theirs. A send
      that fails at the supplier e-mails no member.
- [x] **admins-alerted** — The admins get one alert per order and per event (send, sign-up or
      attach), naming the slot and each member not reached, whether the e-mail failed or the
      member has no address, with a link to the order.
- [x] **suite-green** — lint, typecheck, build, API tests and the browser suite pass.

## Seams

- **Slots of an order** — given an order, its supplier's rhythm and the supplier's slots: the
  slots the order belongs to. A pure rule, read in both directions: the slots of an order at the
  send, the orders of a slot at a sign-up or an attach.
- **Sending an order** — the manual send route and `runDue(now)`: the e-mails that leave.
- **Sign-up and slot edit routes** — the admin and member routes: the e-mails that leave, and the
  refusal when the supplier is locked.

## Architecture

**System design:**

```
manual send ─────┐ after commit
automatic run ───┴──────────────► members of the order's slots ─┐
                                                                ├─► one e-mail each
member or admin sign-up ─┐ after commit                         │   └─ not reached: one
supplier attached ───────┴──────► orders of the slot, still sent┘      alert to the admins
```

- **Two nullable columns, one migration:** the supplier on `slot`, the address on `supplier`.
  Nothing existing changes meaning.
- **The link between an order and a slot is computed, never stored.** It comes from the moment of
  the send, the slots and the rhythm. A replacement slot made after a mistake therefore finds the
  order by itself.
- **One direction between modules.** The participation module owns the rule and the e-mails to
  members, and reads purchasing's `SupplierOrder` entity directly, as `PickupDayService` does in
  the catalog. Purchasing imports participation, never the reverse.
- **Every member e-mail leaves after the commit.** The code that sends them never throws to its
  caller, like the existing admin notices.

**Known limits, accepted with this spec:**

- A member who signs up at the very moment the order leaves may get it twice. Never zero times.
- Cancelling a slot, or adding an earlier one, after the send moves the order to another slot.
  Members already signed up on that other slot are not e-mailed: the admin tells them.
- If the mail server is down, the alert fails too. Only the server log says so.

Added by the Architect at the plan reading, 2026-12-17 14:55; confirmed by the human, 2026-12-17 16:06:

- A supplier changed at the very moment its order leaves: the members may get the order of the
  supplier the slot has just left.
- A supplier with no rhythm has no date limit. Its old orders still in state `sent` are all e-mailed
  at a sign-up on its next slot. The docs tell the admins to close finished orders.
- A supplier attached to a slot that already has members can be locked at once by an order finished
  since the first of them signed up, though nobody got it. The admin cancels the slot and makes
  another.
- The lock is computed, so two admin actions can undo it after the send: adding an earlier slot of
  the same supplier, and switching on or changing the supplier's rhythm. Later sign-ups on the first
  slot may then get nothing. (Architect, after the review; confirmed by the human, 2026-12-17 16:06.)

---

> 🧑 **REVIEW IF RELEVANT** — decisions, testing, slicing.

## Implementation Decisions

Architect, 2026-12-17. These complete the human's decisions and are approved with this spec:

- The supplier form gains the contact name and phone along with the address. Without a screen to
  fill them, the e-mail would show them empty for every supplier created in the app.
- "The distribution day" of an order is the first distribution whose day starts after the send.
  This is how the automatic run already counts a manual send (`alreadySentSince`).
- The slot day is a Paris calendar day.
- The lock applies while somebody is signed up. With nobody on the slot, nobody has the order,
  so the supplier stays free to change. ~~The lock holds after the order is received.~~ The lock
  holds after the order is received, for an order that was still open when the earliest member
  still on the slot signed up. An order finished before that never reached them, so it does not
  lock. (Architect, 2026-12-17 14:55, at the plan reading; confirmed by the human, 2026-12-17 16:06.)
- The lock reads the order and the sign-ups, not whether each e-mail arrived: a failed e-mail
  does not unlock the slot, since the admins were asked to pass the order on by hand.
- An order in state `sent` is still to be collected, including after a partial reception.
- A slot sent with no supplier, or with the field left out, has no supplier: the route replaces
  the whole slot, as today.
- A member's address follows `realAddress`: the made-up address of a phone-only account counts as
  no address.
- All texts are French, through `@grocery/i18n` on screen and React Email in the mails.

## Testing Strategy

- **Unit:** the slot rule on fixed instants, in both directions: several weeks, two slots in one
  day, cancelled, started, rhythm on, off and incomplete, a Paris day boundary.
- **API:** the manual send, `runDue`, both sign-up routes, the slot edit and its lock, with the
  mail transport replaced: who gets what, one failure among several, the alert.
- **Templates:** the two new mails enter the e-mail catalogue test, with empty contact fields.
- **Browser:** an admin attaches a supplier to a slot, a member signs up, the admin sends the
  order, the mail arrives in MailDev. A second member signs up later and gets it. The locked
  field. The supplier's contact fields.
- No existing test is edited to make it pass.

## Slices & Dependencies

- **Sizing:** one task, one pass, in four steps: the slot's supplier and the supplier's contact
  fields; the rule and the e-mail at the send; the late sign-up, the late attach and the lock;
  the alert.
- **Blocked by:** none. GRO-7 and GRO-9 are on `staging`.

## Deliverables

- [x] The migration
- [x] The slot rule, the member e-mails and the admin alert, with their tests
- [x] The slot form, slot list, slot page and supplier form
- [x] Documentation: the automatic supplier orders page, the lot 6 participation page (it says
      no e-mail and no supplier link today), the glossary ("collection slot")
- [x] Journal entry

## References

- `apps/api/src/modules/purchasing/purchasing.service.ts` — `send` and `markSent`, the manual
  send.
- `apps/api/src/modules/purchasing/supplier-order-schedule.service.ts` — `runDue` and
  `notifyAfterCommit`, where the automatic run's mails leave.
- `apps/api/src/modules/purchasing/supplier-order-notice.service.ts` — the admin notices that
  never reject.
- `apps/api/src/modules/participation/participation.service.ts` — `signUp` and `updateSlot`.
- `apps/api/src/modules/catalog/order-schedule.util.ts` — the rhythm functions.
- `apps/documentation/src/content/docs/core-features/5_email.mdx`, "Templates" — how to add a
  mail.
- `apps/web-spa-e2e/maildev.ts` — reading mails in the browser suite.

## Notes

- Architect, 2026-12-17, for the Mason: `markSent` stamps the order with the real clock, while
  `runDue(now)` takes a fixed instant. The slot rule reads `sentAt`, so the plan says how the
  tests of the automatic run keep the two consistent.
- Architect, 2026-12-17, for the Mason: `updateSupplier` drops null values, except for the
  contact e-mail. Clearing the three contact fields needs the same care.

## Retrospective

Mason, 2026-12-17. Read from this session, the two Typists' and the two reviewers' reports, and the
work document. The skill `writing-great-skills` that `retro` names is not available to an agent here.
The human accepted the four proposals on 2026-12-17. They are in the project section of
`AGENTS.md`, outside the chisel block.

1. **Tool safety: `playwright install` deletes other projects' browsers** (severity: high; target: the
   chisel section of `AGENTS.md`). The first Typist ran it to get a missing browser. Playwright then
   removed two builds it judged unused from the cache shared by the whole machine. Proposed line: "Never
   run `playwright install` on your own; report the missing browser. When told to, set
   `PLAYWRIGHT_SKIP_BROWSER_GC=1`."
2. **Coding standards: a computed state lists what can undo it** (severity: medium; target: the rule 'A
   "final" status needs a reason' in `AGENTS.md`). The supplier lock is computed. The plan named one way
   to undo it, and the review found two more. Proposed: the rule also covers a computed state that the
   spec calls permanent.
3. **Coding standards: "module not found" is not a red** (severity: medium; target: the rule "Prove the
   red at once" in `AGENTS.md`). Two first tests failed only because the file did not exist. Proposed:
   in that case, break the finished code once per behaviour and write the error line.
4. **Planning: a browser test of a path that is all API cannot go red after the API step** (severity:
   low; target: the rule "The plan names the first failing test" in `AGENTS.md`). The plan named such a
   test as a first failing test. It passed at once, and had to be proved by breaking the code.
