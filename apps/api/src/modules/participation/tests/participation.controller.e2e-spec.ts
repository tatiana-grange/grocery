/** The clock is real, so slot dates are built relative to now. */
import type { EntityManager } from '@mikro-orm/core'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initializeTestApp } from '../../../test/helpers/test-app.helper'
import {
  createRequest,
  createSessionFromUser,
  type TestRequest,
} from '../../../test/helpers/test-auth.helper'
import { createProductData, createSupplierData } from '../../catalog/catalog.factory'
import type { Supplier } from '../../catalog/entities/supplier.entity'
import { EmailService } from '../../email/email.service'
import { Reception } from '../../purchasing/entities/reception.entity'
import { SupplierOrderLine } from '../../purchasing/entities/supplier-order-line.entity'
import { SupplierOrder } from '../../purchasing/entities/supplier-order.entity'
import { Member } from '../../members/entities/member.entity'
import { createUserData } from '../../auth/auth.factory'
import { createMemberData } from '../../members/members.factory'
import { PHONE_EMAIL_DOMAIN } from '../../members/members.util'
import { SlotSignup } from '../entities/slot-signup.entity'
import { Slot } from '../entities/slot.entity'
import { ParticipationModule } from '../participation.module'

const HOUR = 60 * 60 * 1000
const DAY = 24 * HOUR

describe('participation slots (e2e)', () => {
  let em: EntityManager
  let request: TestRequest
  let admin: ReturnType<typeof createSessionFromUser>
  let member: ReturnType<typeof createSessionFromUser>
  /** The member row behind the `member` session. */
  let memberRow: Member
  let sendEmail: ReturnType<typeof vi.fn>

  beforeEach(async (context) => {
    sendEmail = vi.fn().mockResolvedValue(undefined)
    const { orm, app } = await initializeTestApp(
      { orm: context.orm },
      {
        imports: [ParticipationModule],
        providers: [{ provide: EmailService, useValue: { sendEmail } }],
      },
    )
    context.app = app
    em = orm.em.fork()
    request = createRequest(app)

    const adminData = await createMemberData(em, {
      user: { name: 'Ada Admin' },
      roles: ['member', 'admin'],
      status: 'active',
    })
    admin = createSessionFromUser(adminData.user)
    const memberData = await createMemberData(em, {
      user: { name: 'Mia Member' },
      status: 'active',
    })
    member = createSessionFromUser(memberData.user)
    memberRow = memberData.member
  })

  /** A slot body that starts `startInDays` from now and lasts `hours`. */
  function slotBody(startInDays: number, overrides: Record<string, unknown> = {}, hours = 3) {
    const startsAt = new Date(Date.now() + startInDays * DAY)
    return {
      roleLabel: 'Run the distribution',
      startsAt: startsAt.toISOString(),
      endsAt: new Date(startsAt.getTime() + hours * HOUR).toISOString(),
      places: 3,
      ...overrides,
    }
  }

  /** A slot written straight to the database, so it can sit in the past. */
  async function insertSlot(
    startsAt: Date,
    endsAt: Date,
    places = 3,
    roleLabel = 'Stock the shelves',
  ) {
    const slot = new Slot()
    slot.roleLabel = roleLabel
    slot.startsAt = startsAt
    slot.endsAt = endsAt
    slot.places = places
    em.persist(slot)
    await em.flush()
    return slot
  }

  /** A new active member, plus their session. */
  async function makeMember(name: string) {
    const data = await createMemberData(em, {
      user: { name },
      status: 'active',
    })
    return { member: data.member, session: createSessionFromUser(data.user) }
  }

  /** Sign-ups written straight to the database, to bypass the sign-up rules. */
  async function insertSignups(slot: Slot, count: number) {
    for (let i = 0; i < count; i++) {
      const { member: other } = await makeMember(`Filler ${i}`)
      const signup = new SlotSignup()
      signup.slot = em.getReference(Slot, slot.id)
      signup.member = em.getReference(Member, other.id)
      em.persist(signup)
    }
    await em.flush()
  }

  describe('admin create and list', () => {
    it('an admin creates a slot and lists it (201 then 200)', async () => {
      const created = await request.withSession(admin).post('/admin/slots').send(slotBody(10))
      expect(created.status).toBe(201)
      expect(created.body).toMatchObject({
        roleLabel: 'Run the distribution',
        places: 3,
        signedUpCount: 0,
        freePlaces: 3,
        isCancelled: false,
      })

      const list = await request.withSession(admin).get('/admin/slots')
      expect(list.status).toBe(200)
      expect(list.body.data.map((slot: { id: string }) => slot.id)).toEqual([created.body.id])
    })

    it('refuses a member on every admin slot route with 403', async () => {
      const slot = await insertSlot(new Date(Date.now() + DAY), new Date(Date.now() + 2 * DAY))
      const as = request.withSession(member)

      const responses = await Promise.all([
        as.get('/admin/slots'),
        as.get(`/admin/slots/${slot.id}`),
        as.post('/admin/slots').send(slotBody(10)),
      ])

      expect(responses.map((res) => res.status)).toEqual([403, 403, 403])
    })

    it('refuses a caller with no session with 401', async () => {
      const responses = await Promise.all([
        request.get('/admin/slots'),
        request.post('/admin/slots').send(slotBody(10)),
      ])

      expect(responses.map((res) => res.status)).toEqual([401, 401])
    })

    it.each([
      [
        'an end that is not after the start',
        {
          endsAt: new Date(Date.now() + 10 * DAY).toISOString(),
          startsAt: new Date(Date.now() + 10 * DAY).toISOString(),
        },
      ],
      ['zero places', { places: 0 }],
      ['201 places', { places: 201 }],
      ['an empty label', { roleLabel: '   ' }],
      ['a label of 121 characters', { roleLabel: 'x'.repeat(121) }],
    ])('rejects %s with 400', async (_name, overrides) => {
      const res = await request
        .withSession(admin)
        .post('/admin/slots')
        .send(slotBody(10, overrides))

      expect(res.status).toBe(400)
    })

    it('accepts 1 place and a label of 120 characters', async () => {
      const res = await request
        .withSession(admin)
        .post('/admin/slots')
        .send(slotBody(10, { places: 1, roleLabel: 'x'.repeat(120) }))

      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ places: 1, roleLabel: 'x'.repeat(120) })
    })

    it('accepts 200 places and a slot that crosses midnight', async () => {
      const startsAt = new Date('2030-01-01T22:00:00Z')
      const res = await request
        .withSession(admin)
        .post('/admin/slots')
        .send({
          roleLabel: 'Night shift',
          startsAt: startsAt.toISOString(),
          endsAt: new Date(startsAt.getTime() + 4 * HOUR).toISOString(),
          places: 200,
        })

      expect(res.status).toBe(201)
    })

    it('hides ended slots unless includePast is true, and orders by start', async () => {
      const ended = await insertSlot(new Date(Date.now() - 2 * DAY), new Date(Date.now() - DAY))
      const later = await insertSlot(new Date(Date.now() + 5 * DAY), new Date(Date.now() + 6 * DAY))
      const sooner = await insertSlot(new Date(Date.now() + DAY), new Date(Date.now() + 2 * DAY))
      const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((s) => s.id)

      const coming = await request.withSession(admin).get('/admin/slots')
      const all = await request.withSession(admin).get('/admin/slots?includePast=true')

      expect(ids(coming)).toEqual([sooner.id, later.id])
      expect(ids(all)).toEqual([ended.id, sooner.id, later.id])
    })

    it('reads one slot with an empty sign-up list, and 404s an unknown id', async () => {
      const slot = await insertSlot(new Date(Date.now() + DAY), new Date(Date.now() + 2 * DAY))

      const found = await request.withSession(admin).get(`/admin/slots/${slot.id}`)
      const missing = await request
        .withSession(admin)
        .get('/admin/slots/00000000-0000-4000-8000-000000000000')

      expect(found.status).toBe(200)
      expect(found.body.signups).toEqual([])
      expect(missing.status).toBe(404)
    })
  })
  describe('admin edit, cancel and delete', () => {
    const tomorrow = () => new Date(Date.now() + DAY)
    const inTwoDays = () => new Date(Date.now() + 2 * DAY)

    it('an admin cannot set places below the sign-ups already there (places_below_signups)', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays(), 3)
      await insertSignups(slot, 2)

      const res = await request.withSession(admin).put(`/admin/slots/${slot.id}`).send({
        roleLabel: slot.roleLabel,
        startsAt: slot.startsAt.toISOString(),
        endsAt: slot.endsAt.toISOString(),
        places: 1,
      })

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('places_below_signups')
    })

    /** The body of an edit that keeps the slot as it is, with some fields replaced. */
    const editBody = (slot: Slot, overrides: Record<string, unknown> = {}) => ({
      roleLabel: slot.roleLabel,
      startsAt: slot.startsAt.toISOString(),
      endsAt: slot.endsAt.toISOString(),
      places: slot.places,
      ...overrides,
    })

    it('changes the label and the places, and allows places equal to the sign-ups', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays(), 3)
      await insertSignups(slot, 2)

      const res = await request
        .withSession(admin)
        .put(`/admin/slots/${slot.id}`)
        .send(editBody(slot, { roleLabel: 'Close the shop', places: 2 }))

      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        roleLabel: 'Close the shop',
        places: 2,
        signedUpCount: 2,
        freePlaces: 0,
      })
    })

    it('refuses a change of date or time while members are signed up (slot_has_signups)', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays(), 3)
      await insertSignups(slot, 1)

      const res = await request
        .withSession(admin)
        .put(`/admin/slots/${slot.id}`)
        .send(editBody(slot, { endsAt: new Date(slot.endsAt.getTime() + HOUR).toISOString() }))

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_has_signups')
    })

    it('changes the date and times when nobody is signed up', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays(), 3)
      const newStart = new Date(Date.now() + 4 * DAY)

      const res = await request
        .withSession(admin)
        .put(`/admin/slots/${slot.id}`)
        .send(
          editBody(slot, {
            startsAt: newStart.toISOString(),
            endsAt: new Date(newStart.getTime() + 2 * HOUR).toISOString(),
          }),
        )

      expect(res.status).toBe(200)
      expect(new Date(res.body.startsAt).getTime()).toBe(newStart.getTime())
    })

    it('rejects an edit with a bad body with 400 and leaves the slot unchanged', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays(), 3)

      const res = await request
        .withSession(admin)
        .put(`/admin/slots/${slot.id}`)
        .send(editBody(slot, { places: 0 }))
      const still = await request.withSession(admin).get(`/admin/slots/${slot.id}`)

      expect(res.status).toBe(400)
      expect(still.body).toMatchObject({ places: 3 })
    })

    it('refuses to edit a slot that has ended (slot_ended)', async () => {
      const slot = await insertSlot(new Date(Date.now() - 2 * DAY), new Date(Date.now() - DAY))

      const res = await request
        .withSession(admin)
        .put(`/admin/slots/${slot.id}`)
        .send(editBody(slot))

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_ended')
    })

    it('refuses to edit a cancelled slot and leaves it unchanged (slot_cancelled)', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays(), 3)
      await request.withSession(admin).post(`/admin/slots/${slot.id}/cancel`)

      const res = await request
        .withSession(admin)
        .put(`/admin/slots/${slot.id}`)
        .send(editBody(slot, { roleLabel: 'Renamed', places: 5 }))
      const still = await request.withSession(admin).get(`/admin/slots/${slot.id}`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_cancelled')
      expect(still.body).toMatchObject({ roleLabel: 'Stock the shelves', places: 3 })
    })

    it('404s an edit, a cancel and a delete of an unknown slot', async () => {
      const unknown = '00000000-0000-4000-8000-000000000000'
      const as = request.withSession(admin)

      const responses = await Promise.all([
        as.put(`/admin/slots/${unknown}`).send(slotBody(5)),
        as.post(`/admin/slots/${unknown}/cancel`),
        as.del(`/admin/slots/${unknown}`),
      ])

      expect(responses.map((res) => res.status)).toEqual([404, 404, 404])
    })

    it('cancels a slot, and a second cancel keeps the first time stamp', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays())

      const first = await request.withSession(admin).post(`/admin/slots/${slot.id}/cancel`)
      const second = await request.withSession(admin).post(`/admin/slots/${slot.id}/cancel`)

      expect(first.status).toBe(200)
      expect(first.body).toMatchObject({ isCancelled: true, freePlaces: 0 })
      expect(first.body.cancelledAt).toBeTruthy()
      expect(second.status).toBe(200)
      expect(second.body.cancelledAt).toBe(first.body.cancelledAt)
    })

    it('refuses to cancel a slot that has ended (slot_ended)', async () => {
      const slot = await insertSlot(new Date(Date.now() - 2 * DAY), new Date(Date.now() - DAY))

      const res = await request.withSession(admin).post(`/admin/slots/${slot.id}/cancel`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_ended')
    })

    it('refuses to delete a slot with sign-ups and keeps the slot (slot_has_signups)', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays())
      await insertSignups(slot, 1)

      const res = await request.withSession(admin).del(`/admin/slots/${slot.id}`)
      const still = await request.withSession(admin).get(`/admin/slots/${slot.id}`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_has_signups')
      expect(still.status).toBe(200)
    })

    it('still refuses to delete a cancelled slot that holds sign-ups', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays())
      await insertSignups(slot, 1)
      await request.withSession(admin).post(`/admin/slots/${slot.id}/cancel`)

      const res = await request.withSession(admin).del(`/admin/slots/${slot.id}`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_has_signups')
    })

    it('deletes a slot with no sign-ups', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays())

      const res = await request.withSession(admin).del(`/admin/slots/${slot.id}`)
      const gone = await request.withSession(admin).get(`/admin/slots/${slot.id}`)

      expect(res.status).toBe(204)
      expect(gone.status).toBe(404)
    })

    it('refuses a member on edit, cancel and delete with 403', async () => {
      const slot = await insertSlot(tomorrow(), inTwoDays())
      const as = request.withSession(member)

      const responses = await Promise.all([
        as.put(`/admin/slots/${slot.id}`).send(editBody(slot)),
        as.post(`/admin/slots/${slot.id}/cancel`),
        as.del(`/admin/slots/${slot.id}`),
      ])

      expect(responses.map((res) => res.status)).toEqual([403, 403, 403])
    })

    describe('the closed doors to the cancelled state', () => {
      it('an edit with a cancelledAt in the body does not cancel the slot', async () => {
        const slot = await insertSlot(tomorrow(), inTwoDays())

        const res = await request
          .withSession(admin)
          .put(`/admin/slots/${slot.id}`)
          .send(editBody(slot, { cancelledAt: new Date().toISOString(), isCancelled: true }))

        expect(res.status).toBe(200)
        expect(res.body).toMatchObject({ isCancelled: false, cancelledAt: null })
        const stored = await em.fork().findOneOrFail(Slot, slot.id)
        expect(stored.cancelledAt ?? null).toBeNull()
      })

      it('the clock passing the end does not cancel the slot', async () => {
        const slot = await insertSlot(new Date(Date.now() - 2 * DAY), new Date(Date.now() - DAY))

        const res = await request.withSession(admin).get(`/admin/slots/${slot.id}`)

        expect(res.body).toMatchObject({ isCancelled: false, cancelledAt: null })
        const stored = await em.fork().findOneOrFail(Slot, slot.id)
        expect(stored.cancelledAt ?? null).toBeNull()
      })
    })
  })
  describe('member list and sign-up', () => {
    const inDays = (days: number) => new Date(Date.now() + days * DAY)
    const idsOf = (res: { body: { data: { id: string }[] } }) => res.body.data.map((s) => s.id)

    it('a member signs up for a slot with places left and sees it as taken by them', async () => {
      const slot = await insertSlot(inDays(10), inDays(11), 3)

      const res = await request.withSession(member).post(`/me/slots/${slot.id}/signup`)
      const list = await request.withSession(member).get('/me/slots')

      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ id: slot.id, isSignedUp: true, signedUpCount: 1 })
      expect(list.body.data).toHaveLength(1)
      expect(list.body.data[0]).toMatchObject({ id: slot.id, isSignedUp: true, freePlaces: 2 })
    })

    it('shows a slot as not taken by the caller when someone else is on it', async () => {
      const slot = await insertSlot(inDays(10), inDays(11), 3)
      await insertSignups(slot, 1)

      const list = await request.withSession(member).get('/me/slots')

      expect(list.body.data[0]).toMatchObject({
        isSignedUp: false,
        signedUpCount: 1,
        freePlaces: 2,
      })
    })

    it('refuses a sign-up on a full slot (slot_full)', async () => {
      const slot = await insertSlot(inDays(10), inDays(11), 1)
      await insertSignups(slot, 1)

      const res = await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_full')
    })

    it('refuses a sign-up on a slot that has started (slot_started)', async () => {
      const slot = await insertSlot(new Date(Date.now() - HOUR), inDays(1))

      const res = await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_started')
    })

    it('refuses a sign-up on a slot that has ended (slot_ended)', async () => {
      const slot = await insertSlot(new Date(Date.now() - 2 * DAY), new Date(Date.now() - DAY))

      const res = await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_ended')
    })

    it('refuses a sign-up on a cancelled slot (slot_cancelled)', async () => {
      const slot = await insertSlot(inDays(10), inDays(11))
      await request.withSession(admin).post(`/admin/slots/${slot.id}/cancel`)

      const res = await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_cancelled')
    })

    it('refuses a second sign-up by the same member (already_signed_up) and keeps one row', async () => {
      const slot = await insertSlot(inDays(10), inDays(11))
      await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      const again = await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      expect(again.status).toBe(409)
      expect(again.body.code).toBe('already_signed_up')
      expect(await em.fork().count(SlotSignup, { slot: slot.id })).toBe(1)
    })

    it('tells a member already on a full slot already_signed_up, not slot_full', async () => {
      const slot = await insertSlot(inDays(10), inDays(11), 1)
      await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      const again = await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      expect(again.body.code).toBe('already_signed_up')
    })

    it('404s a sign-up on an unknown slot', async () => {
      const res = await request
        .withSession(member)
        .post('/me/slots/00000000-0000-4000-8000-000000000000/signup')

      expect(res.status).toBe(404)
    })

    it('hides started, ended and cancelled slots from the member list and orders by start', async () => {
      const later = await insertSlot(inDays(6), inDays(7))
      const sooner = await insertSlot(inDays(2), inDays(3))
      await insertSlot(new Date(Date.now() - HOUR), inDays(1))
      await insertSlot(new Date(Date.now() - 2 * DAY), new Date(Date.now() - DAY))
      const cancelled = await insertSlot(inDays(4), inDays(5))
      await request.withSession(admin).post(`/admin/slots/${cancelled.id}/cancel`)

      const list = await request.withSession(member).get('/me/slots')

      expect(idsOf(list)).toEqual([sooner.id, later.id])
    })

    it('answers 404 to an admin who has no member row on the member routes', async () => {
      const lonely = createSessionFromUser(
        await createUserData(em, { emailVerified: true, role: 'admin' }),
      )
      const slot = await insertSlot(inDays(10), inDays(11))

      const responses = await Promise.all([
        request.withSession(lonely).get('/me/slots'),
        request.withSession(lonely).post(`/me/slots/${slot.id}/signup`),
      ])

      expect(responses.map((res) => res.status)).toEqual([404, 404])
    })

    it('answers 403 to a pending member', async () => {
      const pending = await createMemberData(em, {
        user: { name: 'Pat Pending' },
        status: 'pending',
      })
      const slot = await insertSlot(inDays(10), inDays(11))

      const as = request.withSession(createSessionFromUser(pending.user))

      const responses = await Promise.all([
        as.get('/me/slots'),
        as.post(`/me/slots/${slot.id}/signup`),
        as.del(`/me/slots/${slot.id}/signup`),
        as.get('/me/signups'),
      ])

      expect(responses.map((res) => res.status)).toEqual([403, 403, 403, 403])
    })

    it('lets a distributor who is also a member sign up like any member', async () => {
      const both = await createMemberData(em, {
        user: { name: 'Dina Both' },
        roles: ['member', 'distributor'],
        status: 'active',
      })
      const slot = await insertSlot(inDays(10), inDays(11))

      const res = await request
        .withSession(createSessionFromUser(both.user))
        .post(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(201)
    })

    it('refuses a caller with no session with 401', async () => {
      const res = await request.get('/me/slots')

      expect(res.status).toBe(401)
    })
  })
  describe('leaving, the admin acting on a member, and my sign-ups', () => {
    const inDays = (days: number) => new Date(Date.now() + days * DAY)

    it('a member cannot leave less than 7 days before the start and the answer says too_late_to_leave', async () => {
      const slot = await insertSlot(inDays(3), inDays(4))
      await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      const res = await request.withSession(member).del(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('too_late_to_leave')
      expect(await em.fork().count(SlotSignup, { slot: slot.id })).toBe(1)
    })

    it('lets a member leave 7 days or more before the start and frees the place', async () => {
      const slot = await insertSlot(inDays(8), inDays(9), 1)
      await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

      const res = await request.withSession(member).del(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ isSignedUp: false, signedUpCount: 0, freePlaces: 1 })
      expect(await em.fork().count(SlotSignup, { slot: slot.id })).toBe(0)
    })

    it('does not let a member leave for someone else: the route takes no member id', async () => {
      const slot = await insertSlot(inDays(10), inDays(11))
      await insertSignups(slot, 1)

      const res = await request.withSession(member).del(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(404)
      expect(await em.fork().count(SlotSignup, { slot: slot.id })).toBe(1)
    })

    it('answers 404 to a leave on an unknown slot', async () => {
      const res = await request
        .withSession(member)
        .del('/me/slots/00000000-0000-4000-8000-000000000000/signup')

      expect(res.status).toBe(404)
    })

    it('lets a member leave a cancelled slot inside the 7 days', async () => {
      const slot = await insertSlot(inDays(2), inDays(3))
      await request.withSession(member).post(`/me/slots/${slot.id}/signup`)
      await request.withSession(admin).post(`/admin/slots/${slot.id}/cancel`)

      const res = await request.withSession(member).del(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(200)
      expect(await em.fork().count(SlotSignup, { slot: slot.id })).toBe(0)
    })

    it('refuses a leave on a slot that has ended (slot_ended)', async () => {
      const slot = await insertSlot(inDays(-2), inDays(-1))
      await insertSignups(slot, 1)
      const mine = new SlotSignup()
      mine.slot = em.getReference(Slot, slot.id)
      mine.member = em.getReference(Member, memberRow.id)
      em.persist(mine)
      await em.flush()

      const res = await request.withSession(member).del(`/me/slots/${slot.id}/signup`)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('slot_ended')
    })

    describe('the closed doors to the cancelled state', () => {
      it('a member leaving does not cancel the slot', async () => {
        const slot = await insertSlot(inDays(10), inDays(11))
        await request.withSession(member).post(`/me/slots/${slot.id}/signup`)

        await request.withSession(member).del(`/me/slots/${slot.id}/signup`)

        const stored = await em.fork().findOneOrFail(Slot, slot.id)
        expect(stored.cancelledAt ?? null).toBeNull()
      })

      it('removing the last sign-up does not cancel the slot', async () => {
        const slot = await insertSlot(inDays(10), inDays(11))
        await request.withSession(member).post(`/me/slots/${slot.id}/signup`)
        const memberId = memberRow.id

        const res = await request
          .withSession(admin)
          .del(`/admin/slots/${slot.id}/signups/${memberId}`)

        expect(res.status).toBe(200)
        const stored = await em.fork().findOneOrFail(Slot, slot.id)
        expect(stored.cancelledAt ?? null).toBeNull()
      })
    })

    describe('admin acts on a member', () => {
      it('removes a member on a slot starting tomorrow, where the member could not leave', async () => {
        const slot = await insertSlot(inDays(1), inDays(2))
        await request.withSession(member).post(`/me/slots/${slot.id}/signup`)
        const memberId = memberRow.id

        const res = await request
          .withSession(admin)
          .del(`/admin/slots/${slot.id}/signups/${memberId}`)

        expect(res.status).toBe(200)
        expect(res.body).toMatchObject({ id: slot.id, signedUpCount: 0, signups: [] })
      })

      it('answers 404 when the member is not signed up on the slot', async () => {
        const slot = await insertSlot(inDays(1), inDays(2))
        const memberId = memberRow.id

        const res = await request
          .withSession(admin)
          .del(`/admin/slots/${slot.id}/signups/${memberId}`)

        expect(res.status).toBe(404)
      })

      it('signs a member up on a slot that has already started', async () => {
        const slot = await insertSlot(new Date(Date.now() - HOUR), inDays(1))
        const memberId = memberRow.id

        const res = await request
          .withSession(admin)
          .post(`/admin/slots/${slot.id}/signups`)
          .send({ memberId })

        expect(res.status).toBe(201)
        expect(res.body.signups.map((s: { memberId: string }) => s.memberId)).toEqual([memberId])
        expect(res.body.signups[0]).toMatchObject({ memberName: 'Mia Member' })
      })

      it('refuses to sign a member up on a full slot (slot_full)', async () => {
        const slot = await insertSlot(inDays(5), inDays(6), 1)
        await insertSignups(slot, 1)
        const memberId = memberRow.id

        const res = await request
          .withSession(admin)
          .post(`/admin/slots/${slot.id}/signups`)
          .send({ memberId })

        expect(res.status).toBe(409)
        expect(res.body.code).toBe('slot_full')
      })

      it('refuses a sign-up and a removal on an ended slot (slot_ended)', async () => {
        const slot = await insertSlot(inDays(-2), inDays(-1))
        const memberId = memberRow.id
        const mine = new SlotSignup()
        mine.slot = em.getReference(Slot, slot.id)
        mine.member = em.getReference(Member, memberId)
        em.persist(mine)
        await em.flush()
        const other = await makeMember('Otto Other')

        const signUp = await request
          .withSession(admin)
          .post(`/admin/slots/${slot.id}/signups`)
          .send({ memberId: other.member.id })
        const remove = await request
          .withSession(admin)
          .del(`/admin/slots/${slot.id}/signups/${memberId}`)

        expect([signUp.status, signUp.body.code]).toEqual([409, 'slot_ended'])
        expect([remove.status, remove.body.code]).toEqual([409, 'slot_ended'])
      })

      it('answers 404 to a sign-up for an unknown member', async () => {
        const slot = await insertSlot(inDays(5), inDays(6))

        const res = await request
          .withSession(admin)
          .post(`/admin/slots/${slot.id}/signups`)
          .send({ memberId: '00000000-0000-4000-8000-000000000000' })

        expect(res.status).toBe(404)
      })

      it('respects the overlap rule and the one-sign-up rule', async () => {
        const first = await insertSlot(inDays(5), new Date(inDays(5).getTime() + 4 * HOUR))
        const overlapping = await insertSlot(
          new Date(inDays(5).getTime() + HOUR),
          new Date(inDays(5).getTime() + 5 * HOUR),
        )
        const memberId = memberRow.id
        const signUp = (slotId: string) =>
          request.withSession(admin).post(`/admin/slots/${slotId}/signups`).send({ memberId })
        await signUp(first.id)

        const again = await signUp(first.id)
        const overlap = await signUp(overlapping.id)

        expect(again.body.code).toBe('already_signed_up')
        expect(overlap.body.code).toBe('overlaps_another_slot')
      })

      it('signs up and removes a member who has left the cooperative', async () => {
        const former = await createMemberData(em, {
          user: { name: 'Tom Terminated' },
          status: 'terminated',
        })
        const slot = await insertSlot(inDays(5), inDays(6))
        const memberId = former.member.id

        const added = await request
          .withSession(admin)
          .post(`/admin/slots/${slot.id}/signups`)
          .send({ memberId })
        const removed = await request
          .withSession(admin)
          .del(`/admin/slots/${slot.id}/signups/${memberId}`)

        expect(added.status).toBe(201)
        expect(added.body.signedUpCount).toBe(1)
        expect(removed.status).toBe(200)
        expect(removed.body.signedUpCount).toBe(0)
      })

      it('refuses to sign a member up on a cancelled slot (slot_cancelled)', async () => {
        const slot = await insertSlot(inDays(5), inDays(6))
        await request.withSession(admin).post(`/admin/slots/${slot.id}/cancel`)

        const res = await request
          .withSession(admin)
          .post(`/admin/slots/${slot.id}/signups`)
          .send({ memberId: memberRow.id })

        expect(res.status).toBe(409)
        expect(res.body.code).toBe('slot_cancelled')
      })

      it('refuses a member on the admin sign-up and removal routes with 403', async () => {
        const slot = await insertSlot(inDays(5), inDays(6))
        const memberId = memberRow.id
        const as = request.withSession(member)

        const responses = await Promise.all([
          as.post(`/admin/slots/${slot.id}/signups`).send({ memberId }),
          as.del(`/admin/slots/${slot.id}/signups/${memberId}`),
        ])

        expect(responses.map((res) => res.status)).toEqual([403, 403])
      })
    })

    describe('GET /me/signups', () => {
      it('lists only my coming sign-ups, earliest first, with the leave rule worked out', async () => {
        const later = await insertSlot(inDays(10), inDays(11), 3, 'Later role')
        const sooner = await insertSlot(inDays(3), inDays(4), 3, 'Sooner role')
        const ended = await insertSlot(inDays(-2), inDays(-1))
        const notMine = await insertSlot(inDays(6), inDays(7))
        await insertSignups(notMine, 1)
        await request.withSession(member).post(`/me/slots/${later.id}/signup`)
        await request.withSession(member).post(`/me/slots/${sooner.id}/signup`)
        const mineEnded = new SlotSignup()
        mineEnded.slot = em.getReference(Slot, ended.id)
        mineEnded.member = em.getReference(Member, memberRow.id)
        em.persist(mineEnded)
        await em.flush()

        const res = await request.withSession(member).get('/me/signups')

        expect(res.status).toBe(200)
        expect(res.body.data.map((s: { slotId: string }) => s.slotId)).toEqual([
          sooner.id,
          later.id,
        ])
        expect(res.body.data[0]).toMatchObject({ roleLabel: 'Sooner role', canLeave: false })
        expect(res.body.data[1]).toMatchObject({ roleLabel: 'Later role', canLeave: true })
        expect(new Date(res.body.data[1].leaveDeadline).getTime()).toBe(
          later.startsAt.getTime() - 7 * DAY,
        )
      })

      it('keeps a slot that has started but not ended, and it can no longer be left', async () => {
        const slot = await insertSlot(new Date(Date.now() - HOUR), inDays(1))
        const signup = new SlotSignup()
        signup.slot = em.getReference(Slot, slot.id)
        signup.member = em.getReference(Member, memberRow.id)
        em.persist(signup)
        await em.flush()

        const res = await request.withSession(member).get('/me/signups')

        expect(res.status).toBe(200)
        expect(res.body.data).toHaveLength(1)
        expect(res.body.data[0]).toMatchObject({ slotId: slot.id, canLeave: false })
      })

      it('includes a cancelled slot, marked cancelled, that can still be left', async () => {
        const slot = await insertSlot(inDays(2), inDays(3))
        await request.withSession(member).post(`/me/slots/${slot.id}/signup`)
        await request.withSession(admin).post(`/admin/slots/${slot.id}/cancel`)

        const res = await request.withSession(member).get('/me/signups')

        expect(res.body.data).toHaveLength(1)
        expect(res.body.data[0]).toMatchObject({
          slotId: slot.id,
          isCancelled: true,
          canLeave: true,
        })
      })

      it('refuses a caller with no session with 401', async () => {
        expect((await request.get('/me/signups')).status).toBe(401)
      })
    })
  })

  describe('the supplier of a slot', () => {
    /** The body of a slot starting in ten days, with the supplier given or not. */
    const bodyWith = (supplierId?: string | null) =>
      slotBody(10, supplierId === undefined ? {} : { supplierId })

    it('attach-supplier: an admin creates a slot with a supplier, and the list and the slot page show its name', async () => {
      const supplier = await createSupplierData(em, { name: 'Lay’picerie Gros' })

      const created = await request
        .withSession(admin)
        .post('/admin/slots')
        .send(bodyWith(supplier.id))
      const list = await request.withSession(admin).get('/admin/slots')
      const detail = await request.withSession(admin).get(`/admin/slots/${created.body.id}`)

      const expectedSupplier = { id: supplier.id, name: 'Lay’picerie Gros', isArchived: false }
      expect(created.status).toBe(201)
      expect(created.body.supplier).toEqual(expectedSupplier)
      expect(list.body.data[0].supplier).toEqual(expectedSupplier)
      expect(detail.body.supplier).toEqual(expectedSupplier)
    })

    it('creates a slot with no supplier when the field is left out or null', async () => {
      const left = await request.withSession(admin).post('/admin/slots').send(bodyWith())
      const nulled = await request.withSession(admin).post('/admin/slots').send(bodyWith(null))

      expect(left.status).toBe(201)
      expect(left.body.supplier).toBeNull()
      expect(nulled.status).toBe(201)
      expect(nulled.body.supplier).toBeNull()
    })

    it('changes the supplier, clears it with null, and clears it by leaving the field out', async () => {
      const first = await createSupplierData(em, { name: 'Premier' })
      const second = await createSupplierData(em, { name: 'Second' })
      const created = await request.withSession(admin).post('/admin/slots').send(bodyWith(first.id))
      const put = (body: Record<string, unknown>) =>
        request.withSession(admin).put(`/admin/slots/${created.body.id}`).send(body)

      const changed = await put(bodyWith(second.id))
      const cleared = await put(bodyWith(null))
      const reattached = await put(bodyWith(first.id))
      const leftOut = await put(bodyWith())

      expect(changed.body.supplier).toMatchObject({ id: second.id, name: 'Second' })
      expect(cleared.status).toBe(200)
      expect(cleared.body.supplier).toBeNull()
      expect(reattached.body.supplier).toMatchObject({ id: first.id })
      expect(leftOut.status).toBe(200)
      expect(leftOut.body.supplier).toBeNull()
    })

    it('answers 404 to an unknown supplier, on create and on edit', async () => {
      const unknown = '3f2c9a52-6f0e-4a63-9d2b-1d7a2f0c5e11'
      const slot = await insertSlot(new Date(Date.now() + 5 * DAY), new Date(Date.now() + 6 * DAY))

      const create = await request.withSession(admin).post('/admin/slots').send(bodyWith(unknown))
      const edit = await request
        .withSession(admin)
        .put(`/admin/slots/${slot.id}`)
        .send(bodyWith(unknown))

      expect(create.status).toBe(404)
      expect(edit.status).toBe(404)
    })

    it('archived-supplier-refused: refuses an archived supplier on create and on edit', async () => {
      const archived = await createSupplierData(em, { archivedAt: new Date() })
      const slot = await insertSlot(new Date(Date.now() + 5 * DAY), new Date(Date.now() + 6 * DAY))

      const create = await request
        .withSession(admin)
        .post('/admin/slots')
        .send(bodyWith(archived.id))
      const edit = await request
        .withSession(admin)
        .put(`/admin/slots/${slot.id}`)
        .send(bodyWith(archived.id))

      expect(create.status).toBe(409)
      expect(create.body.code).toBe('supplier_archived')
      expect(edit.status).toBe(409)
      expect(edit.body.code).toBe('supplier_archived')
    })

    it('still edits a slot whose supplier was archived since, and shows it as archived', async () => {
      const supplier = await createSupplierData(em, { name: 'Bientôt archivé' })
      const created = await request
        .withSession(admin)
        .post('/admin/slots')
        .send(bodyWith(supplier.id))
      supplier.archivedAt = new Date()
      await em.flush()

      const edited = await request
        .withSession(admin)
        .put(`/admin/slots/${created.body.id}`)
        .send(slotBody(10, { supplierId: supplier.id, roleLabel: 'Renamed', places: 4 }))

      expect(edited.status).toBe(200)
      expect(edited.body).toMatchObject({ roleLabel: 'Renamed', places: 4 })
      expect(edited.body.supplier).toEqual({
        id: supplier.id,
        name: 'Bientôt archivé',
        isArchived: true,
      })
    })

    it('cancelling a slot still shows its supplier', async () => {
      const supplier = await createSupplierData(em, { name: 'Annulé' })
      const created = await request
        .withSession(admin)
        .post('/admin/slots')
        .send(bodyWith(supplier.id))

      const cancelled = await request
        .withSession(admin)
        .post(`/admin/slots/${created.body.id}/cancel`)

      expect(cancelled.status).toBe(200)
      expect(cancelled.body.supplier).toMatchObject({ id: supplier.id })
    })

    it('guard: the member routes carry no supplier', async () => {
      const supplier = await createSupplierData(em, { name: 'Secret' })
      const created = await request
        .withSession(admin)
        .post('/admin/slots')
        .send(bodyWith(supplier.id))

      const list = await request.withSession(member).get('/me/slots')
      const signUp = await request.withSession(member).post(`/me/slots/${created.body.id}/signup`)

      expect(list.body.data).toHaveLength(1)
      expect(list.body.data[0]).not.toHaveProperty('supplier')
      expect(signUp.status).toBe(201)
      expect(signUp.body).not.toHaveProperty('supplier')
      expect(JSON.stringify(signUp.body)).not.toContain('Secret')
    })
  })

  describe('the order of a slot: late sign-ups, late attach and the lock', () => {
    const memberMails = () =>
      sendEmail.mock.calls
        .map(([options]) => options)
        .filter((options) => String(options.subject).startsWith('Commande à récupérer'))

    async function makeNamedMember(name: string) {
      const address = `${name.toLowerCase()}@membres.example`
      const data = await createMemberData(em, {
        user: { name, email: address },
        status: 'active',
      })
      return { member: data.member, session: createSessionFromUser(data.user), address }
    }

    /** An order of the supplier that left an hour ago, with one line, in the given state. */
    async function insertSentOrder(
      supplier: Supplier,
      overrides: {
        status?: 'sent' | 'received' | 'closed'
        closedAt?: Date
        partial?: boolean
      } = {},
    ) {
      const { product } = await createProductData(em, {
        name: 'Carrots',
        supplier,
        orderingMode: 'pre_order',
      })
      const order = new SupplierOrder()
      order.supplier = supplier
      order.status = overrides.status ?? 'sent'
      order.sentAt = new Date(Date.now() - HOUR)
      order.sentMode = 'manual'
      if (overrides.closedAt) order.closedAt = overrides.closedAt
      const line = new SupplierOrderLine()
      line.supplierOrder = order
      line.product = product
      line.quantity = '2'
      em.persist([order, line])
      if (overrides.partial) {
        const reception = new Reception()
        reception.supplierOrder = order
        em.persist(reception)
      }
      await em.flush()
      return order
    }

    /** A slot made through the admin route, five days ahead, with the supplier when given. */
    async function createSlotVia(supplier?: Supplier) {
      const created = await request
        .withSession(admin)
        .post('/admin/slots')
        .send(slotBody(5, supplier ? { supplierId: supplier.id } : {}))
      expect(created.status).toBe(201)
      return created.body.id as string
    }

    /** Signs the member up and checks it worked, so no test goes on with an empty slot. */
    const signUpAs = async (session: ReturnType<typeof createSessionFromUser>, slotId: string) => {
      const res = await request.withSession(session).post(`/me/slots/${slotId}/signup`)
      expect(res.status).toBe(201)
      return res
    }
    /** A full replacement that keeps the slot's own times, so only the given fields change. */
    const edit = async (slotId: string, supplier: Supplier | null, overrides = {}) => {
      const slot = await em.fork().findOneOrFail(Slot, { id: slotId })
      return request
        .withSession(admin)
        .put(`/admin/slots/${slotId}`)
        .send({
          roleLabel: slot.roleLabel,
          startsAt: slot.startsAt.toISOString(),
          endsAt: slot.endsAt.toISOString(),
          places: slot.places,
          supplierId: supplier?.id ?? null,
          ...overrides,
        })
    }

    const adminAlerts = () =>
      sendEmail.mock.calls
        .map(([options]) => options)
        .filter((options) => String(options.subject).startsWith('Commande non transmise'))

    async function makePhoneOnlyMember(name: string) {
      const data = await createMemberData(em, {
        user: { name, email: `${name.toLowerCase()}@${PHONE_EMAIL_DOMAIN}` },
        status: 'active',
      })
      return { member: data.member, session: createSessionFromUser(data.user) }
    }

    it('late-sign-up: a member who signs up after the send gets the order', async () => {
      const supplier = await createSupplierData(em, { name: 'Lay’picerie Gros' })
      await insertSentOrder(supplier)
      const slotId = await createSlotVia(supplier)
      const noah = await makeNamedMember('Noah')

      const res = await signUpAs(noah.session, slotId)

      expect(res.status).toBe(201)
      const actualMails = memberMails()
      expect(actualMails).toHaveLength(1)
      expect(actualMails[0].to).toBe(noah.address)
      expect(actualMails[0].subject).toBe('Commande à récupérer : Lay’picerie Gros')
      expect(actualMails[0].content).toContain('Carrots')
      expect(actualMails[0]).not.toHaveProperty('cc')
    })

    it('late-sign-up through the admin route: the member signed up by an admin gets the order', async () => {
      const supplier = await createSupplierData(em)
      await insertSentOrder(supplier)
      const slotId = await createSlotVia(supplier)
      const noah = await makeNamedMember('Noah')

      const res = await request
        .withSession(admin)
        .post(`/admin/slots/${slotId}/signups`)
        .send({ memberId: noah.member.id })

      expect(res.status).toBe(201)
      expect(memberMails().map((mail) => mail.to)).toEqual([noah.address])
    })

    it('admins-alerted at a sign-up: a late member with no address is named in one alert', async () => {
      const supplier = await createSupplierData(em, { name: 'Lay’picerie Gros' })
      await insertSentOrder(supplier)
      const slotId = await createSlotVia(supplier)
      const noah = await makePhoneOnlyMember('Noah')

      const res = await signUpAs(noah.session, slotId)

      expect(res.status).toBe(201)
      expect(memberMails()).toEqual([])
      const [alert, ...others] = adminAlerts()
      expect(others).toEqual([])
      expect(alert.subject).toBe('Commande non transmise : Lay’picerie Gros')
      expect(alert.content).toContain("Noah : pas d'adresse e-mail")
    })

    it('admins-alerted at an attach: one alert for the order, naming every member not reached', async () => {
      const supplier = await createSupplierData(em)
      const order = await insertSentOrder(supplier)
      const slotId = await createSlotVia()
      const noah = await makePhoneOnlyMember('Noah')
      const olga = await makePhoneOnlyMember('Olga')
      await signUpAs(noah.session, slotId)
      await signUpAs(olga.session, slotId)

      const res = await edit(slotId, supplier)

      expect(res.status).toBe(200)
      const [alert, ...others] = adminAlerts()
      expect(others).toEqual([])
      expect(alert.content).toContain('Noah')
      expect(alert.content).toContain('Olga')
      expect(alert.content).toContain(`/admin/purchasing/supplier-orders/${order.id}`)
    })

    it('sends no alert when every member was reached', async () => {
      const supplier = await createSupplierData(em)
      await insertSentOrder(supplier)
      const slotId = await createSlotVia(supplier)

      await signUpAs((await makeNamedMember('Noah')).session, slotId)

      expect(memberMails()).toHaveLength(1)
      expect(adminAlerts()).toEqual([])
    })

    it('sends nothing once the order is received or closed', async () => {
      const supplier = await createSupplierData(em)
      await insertSentOrder(supplier, { status: 'received', closedAt: new Date(Date.now() - 1000) })
      await insertSentOrder(supplier, { status: 'closed', closedAt: new Date(Date.now() - 1000) })
      const slotId = await createSlotVia(supplier)
      const noah = await makeNamedMember('Noah')

      const res = await signUpAs(noah.session, slotId)

      expect(res.status).toBe(201)
      expect(memberMails()).toEqual([])
    })

    it('still sends while the order is sent after a partial reception', async () => {
      const supplier = await createSupplierData(em)
      await insertSentOrder(supplier, { partial: true })
      const slotId = await createSlotVia(supplier)
      const noah = await makeNamedMember('Noah')

      await signUpAs(noah.session, slotId)

      expect(memberMails().map((mail) => mail.to)).toEqual([noah.address])
    })

    it('late-attach: the members already on a slot get the order when a supplier is attached', async () => {
      const supplier = await createSupplierData(em, { name: 'Rattaché' })
      await insertSentOrder(supplier)
      const slotId = await createSlotVia()
      const noah = await makeNamedMember('Noah')
      const mia = await makeNamedMember('Mia')
      await signUpAs(noah.session, slotId)
      await signUpAs(mia.session, slotId)
      expect(memberMails()).toEqual([])

      const res = await edit(slotId, supplier)

      expect(res.status).toBe(200)
      expect(
        memberMails()
          .map((mail) => mail.to)
          .sort(),
      ).toEqual([mia.address, noah.address])
    })

    it('late-attach sends nothing when the supplier has no order for the slot', async () => {
      const supplier = await createSupplierData(em)
      const slotId = await createSlotVia()
      const noah = await makeNamedMember('Noah')
      await signUpAs(noah.session, slotId)

      const res = await edit(slotId, supplier)

      expect(res.status).toBe(200)
      expect(memberMails()).toEqual([])
    })

    it('unrelated-edit-silent (guard): changing the label or removing the supplier sends no mail', async () => {
      const supplier = await createSupplierData(em)
      await insertSentOrder(supplier)
      const withSignups = await createSlotVia(supplier)
      const noah = await makeNamedMember('Noah')
      await signUpAs(noah.session, withSignups)
      sendEmail.mockClear()
      const empty = await createSlotVia(supplier)

      const relabelled = await edit(withSignups, supplier, { roleLabel: 'Renamed' })
      const removed = await edit(empty, null)

      expect(relabelled.status).toBe(200)
      expect(removed.status).toBe(200)
      expect(memberMails()).toEqual([])
    })

    it('supplier-locked: refuses to change or remove the supplier once the order went to the members', async () => {
      const first = await createSupplierData(em, { name: 'Premier' })
      const second = await createSupplierData(em, { name: 'Second' })
      await insertSentOrder(first)
      const slotId = await createSlotVia(first)
      await signUpAs((await makeNamedMember('Noah')).session, slotId)

      const changed = await edit(slotId, second)
      const removed = await edit(slotId, null)
      const detail = await request.withSession(admin).get(`/admin/slots/${slotId}`)

      expect(changed.status).toBe(409)
      expect(changed.body.code).toBe('supplier_locked')
      expect(removed.status).toBe(409)
      expect(removed.body.code).toBe('supplier_locked')
      expect(detail.body.supplier).toMatchObject({ id: first.id })
    })

    it('keeps the label and the places editable while the supplier is locked', async () => {
      const supplier = await createSupplierData(em)
      await insertSentOrder(supplier)
      const slotId = await createSlotVia(supplier)
      await signUpAs((await makeNamedMember('Noah')).session, slotId)

      const res = await edit(slotId, supplier, { roleLabel: 'Renamed', places: 4 })

      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ roleLabel: 'Renamed', places: 4 })
      expect(res.body.supplier).toMatchObject({ id: supplier.id })
    })

    it('answers supplier_locked before supplier_archived when both apply', async () => {
      const supplier = await createSupplierData(em)
      const archived = await createSupplierData(em, { archivedAt: new Date() })
      await insertSentOrder(supplier)
      const slotId = await createSlotVia(supplier)
      await signUpAs((await makeNamedMember('Noah')).session, slotId)

      const res = await edit(slotId, archived)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('supplier_locked')
    })

    it('frees the supplier when nobody is signed up any more', async () => {
      const first = await createSupplierData(em)
      const second = await createSupplierData(em)
      await insertSentOrder(first)
      const slotId = await createSlotVia(first)
      const noah = await makeNamedMember('Noah')
      await signUpAs(noah.session, slotId)
      expect((await edit(slotId, second)).status).toBe(409)
      const removed = await request
        .withSession(admin)
        .del(`/admin/slots/${slotId}/signups/${noah.member.id}`)
      expect(removed.status).toBe(200)

      const res = await edit(slotId, second)

      expect(res.status).toBe(200)
      expect(res.body.supplier).toMatchObject({ id: second.id })
    })

    it('stays locked after the order was received once the members had it', async () => {
      const first = await createSupplierData(em)
      const second = await createSupplierData(em)
      await insertSentOrder(first, {
        status: 'received',
        closedAt: new Date(Date.now() + HOUR),
      })
      const slotId = await createSlotVia(first)
      await signUpAs((await makeNamedMember('Noah')).session, slotId)

      const res = await edit(slotId, second)

      expect(res.status).toBe(409)
      expect(res.body.code).toBe('supplier_locked')
    })

    it('does not lock the supplier for an order closed before the oldest sign-up', async () => {
      const first = await createSupplierData(em)
      const second = await createSupplierData(em)
      await insertSentOrder(first, { status: 'closed', closedAt: new Date(Date.now() - 1000) })
      const slotId = await createSlotVia(first)
      await signUpAs((await makeNamedMember('Noah')).session, slotId)

      const detail = await request.withSession(admin).get(`/admin/slots/${slotId}`)
      const res = await edit(slotId, second)

      expect(detail.body.isSupplierLocked).toBe(false)
      expect(res.status).toBe(200)
    })

    it('shows isSupplierLocked on the slot page', async () => {
      const supplier = await createSupplierData(em)
      const noSupplier = await createSlotVia()
      const unlocked = await createSlotVia(supplier)
      await insertSentOrder(supplier)
      const locked = await createSlotVia(supplier)
      await signUpAs((await makeNamedMember('Noah')).session, locked)
      const read = async (slotId: string) =>
        (await request.withSession(admin).get(`/admin/slots/${slotId}`)).body.isSupplierLocked

      expect(await read(noSupplier)).toBe(false)
      expect(await read(unlocked)).toBe(false)
      expect(await read(locked)).toBe(true)
    })

    it('a failed mail leaves the sign-up and the edit saved, with a success answer', async () => {
      const supplier = await createSupplierData(em)
      await insertSentOrder(supplier)
      const slotId = await createSlotVia(supplier)
      const noah = await makeNamedMember('Noah')
      const unattached = await createSlotVia()
      const mia = await makeNamedMember('Mia')
      await signUpAs(mia.session, unattached)
      sendEmail.mockRejectedValue(new Error('Failed to send email: refused'))

      const signUp = await signUpAs(noah.session, slotId)
      const attached = await edit(unattached, supplier)

      expect(signUp.status).toBe(201)
      expect(attached.status).toBe(200)
      const detail = await request.withSession(admin).get(`/admin/slots/${slotId}`)
      expect(detail.body.signups).toHaveLength(1)
      const slot = await em
        .fork()
        .findOneOrFail(Slot, { id: unattached }, { populate: ['supplier'] })
      expect(slot.supplier?.id).toBe(supplier.id)
    })
  })
})
