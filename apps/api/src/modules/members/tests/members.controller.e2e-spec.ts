import { beforeEach, describe, expect, it } from 'vitest'
/**
 * E2E tests for the back-office member endpoints.
 *
 * - GET  /admin/members
 * - GET  /admin/members/:id
 * - POST /admin/members/:id/validation   (validate | reject)
 * - GET/PUT /admin/membership-intake
 *
 * The mocked-auth e2e harness cannot exercise the real HTTP sign-up path, so the
 * "sign-up creates a pending member" wiring is verified manually (see quickstart.md);
 * here we arrange members directly with the factory.
 */
import type { EntityManager } from '@mikro-orm/core'
import { EmailService } from '../../email/email.service'
import { SmsService } from '../../auth/sms.service'
import { initializeTestApp } from '../../../test/helpers/test-app.helper'
import { createRequest, createSessionFromUser } from '../../../test/helpers/test-auth.helper'
import { parisYear } from '../../../common/paris-time.util'
import { User } from '../../auth/auth.entity'
import { Member } from '../entities/member.entity'
import { MembershipFee } from '../entities/membership-fee.entity'
import { MembershipPayment } from '../entities/membership-payment.entity'
import { createMemberData } from '../members.factory'
import { MembersModule } from '../members.module'

const noopEmail = { sendEmail: async () => undefined, verifyConnection: async () => true }
const noopSms = { sendSms: async () => undefined }

describe('membersController (e2e)', () => {
  beforeEach(async (context) => {
    const { orm, app } = await initializeTestApp(
      { orm: context.orm },
      {
        imports: [MembersModule],
        providers: [
          { provide: EmailService, useValue: noopEmail },
          { provide: SmsService, useValue: noopSms },
        ],
      },
    )
    context.app = app
    context.em = orm.em.fork()
    context.request = createRequest(app)
  })

  async function arrangeAdmin(em: EntityManager) {
    const { user } = await createMemberData(em, {
      user: { name: 'Admin', email: `admin-${Math.random().toString(36).slice(2)}@example.com` },
      roles: ['member', 'admin'],
      status: 'active',
    })
    return createSessionFromUser(user)
  }

  describe('gET /admin/members', () => {
    it('lists members and filters by status', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      await createMemberData(em, { status: 'pending', user: { name: 'Pending Pat' } })
      await createMemberData(em, { status: 'active', user: { name: 'Active Alex' } })

      const all = await request.withSession(adminSession).get('/admin/members')
      expect(all.status).toBe(200)
      expect(all.body.data.length).toBeGreaterThanOrEqual(3)

      const pendingOnly = await request
        .withSession(adminSession)
        .get('/admin/members?filter=status:eq:pending')
      expect(pendingOnly.status).toBe(200)
      expect(pendingOnly.body.data.every((m: { status: string }) => m.status === 'pending')).toBe(
        true,
      )
    })

    it('searches members regardless of case and accents', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      await createMemberData(em, { status: 'active', user: { name: 'Zoé Boulanger' } })

      for (const term of ['zoé', 'ZOE', 'boulanger', 'BOULANGÉR']) {
        const res = await request
          .withSession(adminSession)
          .get(`/admin/members?filter=q:like:${encodeURIComponent(term)}`)
        expect(res.status).toBe(200)
        expect(res.body.data.map((m: { name: string }) => m.name)).toContain('Zoé Boulanger')
      }
    })

    it('lets an admin create a member directly', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)

      const res = await request
        .withSession(adminSession)
        .post('/admin/members')
        .send({
          name: 'Zoé Martin',
          email: `zoe-${Math.random().toString(36).slice(2)}@example.com`,
        })
      expect(res.status).toBe(201)
      expect(res.body).toMatchObject({ name: 'Zoé Martin', status: 'active' })
      expect(res.body.membershipNumber).toMatch(/^MEM-/)

      const dup = await request
        .withSession(adminSession)
        .post('/admin/members')
        .send({ name: 'Someone Else', email: res.body.identifiers.email })
      expect(dup.status).toBe(409)
    })

    it('returns 401 unauthenticated and 403 for a plain member', async (context) => {
      const { em, request } = context
      const { user: plain } = await createMemberData(em, { roles: ['member'], status: 'active' })

      expect((await request.get('/admin/members')).status).toBe(401)
      expect(
        (await request.withSession(createSessionFromUser(plain)).get('/admin/members')).status,
      ).toBe(403)
    })
  })

  describe('pOST /admin/members/:id/validation', () => {
    it('validates a pending member', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'pending' })

      const res = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/validation`)
        .send({ decision: 'validate', version: member.version })

      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ id: member.id, status: 'active' })
      expect(res.body.joinedAt).toBeTruthy()
      expect(res.body.statusHistory.at(-1)).toMatchObject({ toStatus: 'active' })
    })

    it('rejects a pending member with a reason', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'pending' })

      const res = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/validation`)
        .send({ decision: 'reject', reason: 'Incomplete details', version: member.version })

      expect(res.status).toBe(200)
      expect(res.body.status).toBe('rejected')
      expect(res.body.statusHistory.at(-1)).toMatchObject({
        toStatus: 'rejected',
        reason: 'Incomplete details',
      })
    })

    it('returns 409 on a stale version', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'pending' })

      const res = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/validation`)
        .send({ decision: 'validate', version: member.version + 99 })

      expect(res.status).toBe(409)
    })

    it('returns 400 when the member is not pending', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'active' })

      const res = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/validation`)
        .send({ decision: 'validate', version: member.version })

      expect(res.status).toBe(400)
    })
  })

  describe('membership intake', () => {
    it('reads and updates the intake switch', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)

      const initial = await request.withSession(adminSession).get('/admin/membership-intake')
      expect(initial.body).toEqual({ open: true })

      const closed = await request
        .withSession(adminSession)
        .put('/admin/membership-intake')
        .send({ open: false })
      expect(closed.body).toEqual({ open: false })

      const reread = await request.withSession(adminSession).get('/admin/membership-intake')
      expect(reread.body).toEqual({ open: false })
    })
  })

  describe('member self-service', () => {
    it('returns the active member’s own account and refuses a pending one', async (context) => {
      const { em, request } = context
      const { user: active } = await createMemberData(em, { status: 'active' })
      const { user: pending } = await createMemberData(em, { status: 'pending' })

      const mine = await request.withSession(createSessionFromUser(active)).get('/members/me')
      expect(mine.status).toBe(200)
      expect(mine.body).toMatchObject({ status: 'active', fee: { state: 'unpaid' } })

      const denied = await request.withSession(createSessionFromUser(pending)).get('/members/me')
      expect(denied.status).toBe(403)
    })

    it('updates the profile and rejects a stale version', async (context) => {
      const { em, request } = context
      const { user, member } = await createMemberData(em, { status: 'active' })
      const session = createSessionFromUser(user)

      const ok = await request
        .withSession(session)
        .put('/members/me/profile')
        .send({ name: 'Zoé Martin', city: 'Nantes', version: member.version })
      expect(ok.status).toBe(200)
      expect(ok.body.name).toBe('Zoé Martin')
      expect(ok.body.profile.city).toBe('Nantes')

      const stale = await request
        .withSession(session)
        .put('/members/me/profile')
        .send({ city: 'Rennes', version: member.version })
      expect(stale.status).toBe(409)
    })

    it('lets an admin edit a member’s details', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'active' })

      const res = await request
        .withSession(adminSession)
        .put(`/admin/members/${member.id}/profile`)
        .send({ name: 'Corrected Name', city: 'Angers', version: member.version })
      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({ name: 'Corrected Name', profile: { city: 'Angers' } })
    })
  })

  describe('roles', () => {
    it('grants and removes the admin role and protects the last admin', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'active', roles: ['member'] })

      const granted = await request
        .withSession(adminSession)
        .put(`/admin/members/${member.id}/roles`)
        .send({ roles: ['member', 'admin'], version: member.version })
      expect(granted.status).toBe(200)
      expect(granted.body.roles).toEqual(expect.arrayContaining(['member', 'admin']))

      const removed = await request
        .withSession(adminSession)
        .put(`/admin/members/${member.id}/roles`)
        .send({ roles: ['member'], version: granted.body.version })
      expect(removed.status).toBe(200)
      expect(removed.body.roles).toEqual(['member'])
    })

    it('refuses to remove the last administrator', async (context) => {
      const { em, request } = context
      // Exactly one admin: the one we arrange here.
      const { user, member } = await createMemberData(em, {
        user: {
          name: 'Only Admin',
          email: `only-${Math.random().toString(36).slice(2)}@example.com`,
        },
        roles: ['member', 'admin'],
        status: 'active',
      })

      const res = await request
        .withSession(createSessionFromUser(user))
        .put(`/admin/members/${member.id}/roles`)
        .send({ roles: ['member'], version: member.version })
      expect(res.status).toBe(409)
    })
  })

  describe('termination', () => {
    it('lets a member self-terminate and then locks them out', async (context) => {
      const { em, request } = context
      const { user } = await createMemberData(em, { status: 'active' })
      const session = createSessionFromUser(user)

      const res = await request
        .withSession(session)
        .post('/members/me/termination')
        .send({ confirm: true })
      expect(res.status).toBe(200)
      expect(res.body.status).toBe('terminated')

      const after = await request.withSession(session).get('/members/me')
      expect(after.status).toBe(403)
    })

    it('lets an admin terminate with a reason and reactivate with data intact', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, {
        status: 'active',
        profile: { city: 'Nantes' },
      })

      const terminated = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/termination`)
        .send({ reason: 'Moved away', version: member.version })
      expect(terminated.status).toBe(200)
      expect(terminated.body.status).toBe('terminated')
      expect(terminated.body.statusHistory.at(-1)).toMatchObject({
        toStatus: 'terminated',
        reason: 'Moved away',
      })

      const reactivated = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/reactivation`)
        .send({ version: terminated.body.version })
      expect(reactivated.status).toBe(200)
      expect(reactivated.body).toMatchObject({ status: 'active', profile: { city: 'Nantes' } })
    })
  })

  describe('membership fee', () => {
    it('moves through unpaid → partly_paid → paid and back with an adjustment', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'active', expectedFeeCents: 2000 })

      const pay = (amountCents: number, kind = 'payment') =>
        request
          .withSession(adminSession)
          .post(`/admin/members/${member.id}/fee/payments`)
          .send({ kind, amountCents, method: 'cash', paidAt: '2026-09-02' })

      expect((await pay(1000)).body.state).toBe('partly_paid')
      expect((await pay(1000)).body.state).toBe('paid')
      expect((await pay(-500, 'adjustment')).body.state).toBe('partly_paid')

      const payments = await request
        .withSession(adminSession)
        .get(`/admin/members/${member.id}/fee/payments`)
      expect(payments.body).toHaveLength(3)
    })

    it('sets the expected fee against the member version, not a hidden fee version', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'active', expectedFeeCents: 2000 })

      const detail = await request.withSession(adminSession).get(`/admin/members/${member.id}`)
      const ok = await request
        .withSession(adminSession)
        .put(`/admin/members/${member.id}/fee`)
        .send({ expectedAmountCents: 3000, version: detail.body.version })
      expect(ok.status).toBe(200)
      expect(ok.body.expectedAmountCents).toBe(3000)

      // The member version moved, so replaying the old one now conflicts.
      const stale = await request
        .withSession(adminSession)
        .put(`/admin/members/${member.id}/fee`)
        .send({ expectedAmountCents: 4000, version: detail.body.version })
      expect(stale.status).toBe(409)
    })

    it('filters the member list by derived fee state', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member: unpaid } = await createMemberData(em, {
        status: 'active',
        expectedFeeCents: 2000,
        user: { name: 'Unpaid Ursula' },
      })
      const { member: paid } = await createMemberData(em, {
        status: 'active',
        expectedFeeCents: 1000,
        user: { name: 'Paid Paula' },
      })
      await request
        .withSession(adminSession)
        .post(`/admin/members/${paid.id}/fee/payments`)
        .send({ kind: 'payment', amountCents: 1000, method: 'cash', paidAt: '2026-09-02' })

      const res = await request
        .withSession(adminSession)
        .get('/admin/members?filter=feeState:eq:paid')
      expect(res.status).toBe(200)
      const ids = res.body.data.map((m: { id: string }) => m.id)
      expect(ids).toContain(paid.id)
      expect(ids).not.toContain(unpaid.id)
    })
  })

  describe('the yearly membership', () => {
    const year = parisYear(new Date())
    const payment = { kind: 'payment', amountCents: 500, method: 'cash', paidAt: '2026-09-02' }

    async function addYear(
      em: EntityManager,
      memberId: string,
      memberYear: number,
      options: { category?: 'household' | 'single'; expectedAmountCents?: number } = {},
    ) {
      const fee = new MembershipFee()
      fee.member = em.getReference(Member, memberId)
      fee.year = memberYear
      fee.category = options.category
      fee.expectedAmountCents = options.expectedAmountCents ?? 1000
      await em.persist(fee).flush()
      return fee
    }

    async function makeNewcomer(em: EntityManager) {
      return createMemberData(em, { status: 'active', withCurrentMembership: false })
    }

    it('GET members/me says the current year is not recorded for a member with no membership', async (context) => {
      const { em, request } = context
      const { user } = await makeNewcomer(em)
      const { user: covered } = await createMemberData(em, { status: 'active' })

      const mine = await request.withSession(createSessionFromUser(user)).get('/members/me')
      const other = await request.withSession(createSessionFromUser(covered)).get('/members/me')

      expect(mine.body.fee).toEqual({
        year,
        category: null,
        isRecorded: false,
        expectedAmountCents: 0,
        paidAmountCents: 0,
        state: 'unpaid',
      })
      expect(other.body.fee).toMatchObject({ year, isRecorded: true })
    })

    it('lists the memberships year by year on the detail, newest first', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'active', expectedFeeCents: 1000 })
      const earlier = await addYear(em, member.id, year - 1, { category: 'household' })
      const earlierPayment = new MembershipPayment()
      earlierPayment.fee = earlier
      earlierPayment.amountCents = 1000
      earlierPayment.method = 'transfer'
      earlierPayment.paidAt = new Date('2025-02-01T10:00:00Z')
      earlierPayment.recordedByUser = em.getReference(
        User,
        (await em.findOneOrFail(Member, { id: member.id }, { populate: ['user'] })).user.id,
      )
      await em.persist(earlierPayment).flush()

      const res = await request.withSession(adminSession).get(`/admin/members/${member.id}`)

      expect(res.status).toBe(200)
      expect(res.body.memberships.map((row: { year: number }) => row.year)).toEqual([
        year,
        year - 1,
      ])
      expect(res.body.memberships[1]).toMatchObject({
        year: year - 1,
        category: 'household',
        expectedAmountCents: 1000,
        paidAmountCents: 1000,
        state: 'paid',
      })
      expect(res.body.memberships[1].payments).toHaveLength(1)
    })

    it('refuses a hand payment for a year with no membership and no category (400)', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await makeNewcomer(em)

      const res = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/fee/payments`)
        .send(payment)

      expect(res.status).toBe(400)
      expect(await em.fork().count(MembershipFee, { member: member.id })).toBe(0)
    })

    it('creates the year at the current amount of the category when a hand payment names one', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await makeNewcomer(em)

      const res = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/fee/payments`)
        .send({ ...payment, amountCents: 1000, category: 'household' })

      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        year,
        category: 'household',
        isRecorded: true,
        expectedAmountCents: 1000,
        paidAmountCents: 1000,
        state: 'paid',
      })
      const fees = await em.fork().find(MembershipFee, { member: member.id })
      expect(fees).toHaveLength(1)
    })

    it('records an earlier year by hand with the year in the body', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'active' })

      const res = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/fee/payments`)
        .send({ ...payment, year: year - 1, category: 'single' })

      expect(res.status).toBe(200)
      expect(res.body).toMatchObject({
        year: year - 1,
        category: 'single',
        expectedAmountCents: 500,
      })
      const detail = await request.withSession(adminSession).get(`/admin/members/${member.id}`)
      expect(detail.body.memberships).toHaveLength(2)
      const listed = await request
        .withSession(adminSession)
        .get(`/admin/members/${member.id}/fee/payments?year=${year - 1}`)
      expect(listed.body).toHaveLength(1)
    })

    it('answers 404 to an adjustment on a year with no membership', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await makeNewcomer(em)

      const res = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/fee/payments`)
        .send({ ...payment, kind: 'adjustment', amountCents: -100, category: 'single' })

      expect(res.status).toBe(404)
    })

    it('refuses wallet as a hand method, and a year outside the allowed range', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'active' })
      const url = `/admin/members/${member.id}/fee/payments`

      const wallet = await request
        .withSession(adminSession)
        .post(url)
        .send({ ...payment, method: 'wallet' })
      const tooOld = await request
        .withSession(adminSession)
        .post(url)
        .send({ ...payment, year: 2019 })
      const tooFar = await request
        .withSession(adminSession)
        .post(url)
        .send({ ...payment, year: year + 2 })

      expect([wallet.status, tooOld.status, tooFar.status]).toEqual([400, 400, 400])
    })

    it('sets the expected fee of a given year, and answers 404 for a year with no membership', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await createMemberData(em, { status: 'active' })
      await addYear(em, member.id, year - 1)
      const detail = await request.withSession(adminSession).get(`/admin/members/${member.id}`)

      const ok = await request
        .withSession(adminSession)
        .put(`/admin/members/${member.id}/fee`)
        .send({ expectedAmountCents: 700, version: detail.body.version, year: year - 1 })
      const missing = await request
        .withSession(adminSession)
        .put(`/admin/members/${member.id}/fee`)
        .send({ expectedAmountCents: 700, version: detail.body.version + 1, year: year - 5 })

      expect(ok.status).toBe(200)
      expect(ok.body).toMatchObject({ year: year - 1, expectedAmountCents: 700 })
      expect(missing.status).toBe(404)
    })

    it('reads the current year in the list filter, whatever earlier years say', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await makeNewcomer(em)
      const earlier = await addYear(em, member.id, year - 1, { expectedAmountCents: 1000 })
      const earlierPayment = new MembershipPayment()
      earlierPayment.fee = earlier
      earlierPayment.amountCents = 1000
      earlierPayment.method = 'cash'
      earlierPayment.paidAt = new Date('2025-02-01T10:00:00Z')
      earlierPayment.recordedByUser = (
        await em.findOneOrFail(Member, { id: member.id }, { populate: ['user'] })
      ).user
      await em.persist(earlierPayment).flush()

      const paid = await request
        .withSession(adminSession)
        .get('/admin/members?filter=feeState:eq:paid')
      const unpaid = await request
        .withSession(adminSession)
        .get('/admin/members?filter=feeState:eq:unpaid')

      expect(paid.body.data.map((m: { id: string }) => m.id)).not.toContain(member.id)
      expect(unpaid.body.data.map((m: { id: string }) => m.id)).toContain(member.id)
    })

    it('lets an admin read and change the two amounts, and applies them to the next year recorded', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { member } = await makeNewcomer(em)

      const before = await request.withSession(adminSession).get('/admin/membership-fee-settings')
      const changed = await request
        .withSession(adminSession)
        .put('/admin/membership-fee-settings')
        .send({ householdAmountCents: 1200, singleAmountCents: 600 })
      const recorded = await request
        .withSession(adminSession)
        .post(`/admin/members/${member.id}/fee/payments`)
        .send({ ...payment, amountCents: 600, category: 'single' })

      expect(before.body).toEqual({ householdAmountCents: 1000, singleAmountCents: 500 })
      expect(changed.body).toEqual({ householdAmountCents: 1200, singleAmountCents: 600 })
      expect(recorded.body.expectedAmountCents).toBe(600)
    })

    it('refuses the amounts to a plain member, and a zero or negative amount', async (context) => {
      const { em, request } = context
      const adminSession = await arrangeAdmin(em)
      const { user } = await createMemberData(em, { status: 'active' })
      const plain = createSessionFromUser(user)

      const read = await request.withSession(plain).get('/admin/membership-fee-settings')
      const write = await request
        .withSession(plain)
        .put('/admin/membership-fee-settings')
        .send({ householdAmountCents: 1200, singleAmountCents: 600 })
      const zero = await request
        .withSession(adminSession)
        .put('/admin/membership-fee-settings')
        .send({ householdAmountCents: 0, singleAmountCents: 600 })
      const negative = await request
        .withSession(adminSession)
        .put('/admin/membership-fee-settings')
        .send({ householdAmountCents: 1200, singleAmountCents: -5 })

      expect([read.status, write.status, zero.status, negative.status]).toEqual([
        403, 403, 400, 400,
      ])
    })
  })
})
