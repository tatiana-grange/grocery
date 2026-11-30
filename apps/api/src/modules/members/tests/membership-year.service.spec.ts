import type { EntityManager, MikroORM } from '@mikro-orm/core'
import { afterEach, beforeEach, describe, expect, inject, it } from 'vitest'
import { cleanupTestOrm, createTestOrm } from '../../../test/helpers/test-db.helper'
import { WalletEntry } from '../../wallet/entities/wallet-entry.entity'
import { WalletService } from '../../wallet/wallet.service'
import type { MembershipCategory } from '../contracts/member.contract'
import { MembershipFee } from '../entities/membership-fee.entity'
import { MembershipPayment } from '../entities/membership-payment.entity'
import { Member } from '../entities/member.entity'
import { createMemberData } from '../members.factory'
import { MembershipYearService } from '../membership-year.service'

/** The cooperative's clock, fixed so the year reads the same on every run. */
let now = new Date('2026-12-01T09:00:00Z')

describe('MembershipYearService (database)', () => {
  let orm: MikroORM
  let em: EntityManager
  let service: ReturnType<typeof serviceOnNewEm>

  beforeEach(async () => {
    now = new Date('2026-12-01T09:00:00Z')
    orm = (await createTestOrm(inject('pgConfig'))).orm
    em = orm.em.fork()
    service = serviceOnNewEm()
  })

  afterEach(async () => {
    await cleanupTestOrm(orm)
  })

  /** A service on its own entity manager, as two requests at once would each have. */
  function serviceOnNewEm() {
    const own = orm.em.fork()
    return { own, svc: new MembershipYearService(own, new WalletService(own), () => now) }
  }

  async function makeMember() {
    return createMemberData(em, {
      user: { name: 'Ada' },
      status: 'active',
      withCurrentMembership: false,
    })
  }

  async function addYear(memberId: string, year: number, category: MembershipCategory | null) {
    const fee = new MembershipFee()
    fee.member = em.getReference(Member, memberId)
    fee.year = year
    fee.category = category ?? undefined
    fee.expectedAmountCents = 1000
    em.persist(fee)
    await em.flush()
    return fee
  }

  /** One purchase: lock, read the year, charge the fee when it is due. All in one transaction. */
  async function buy(
    { own, svc }: ReturnType<typeof serviceOnNewEm>,
    memberId: string,
    userId: string,
    category?: MembershipCategory,
  ) {
    return own.transactional(async (tem) => {
      const due = await svc.resolveDue(tem, { memberId, category })
      if (due) svc.recordWalletPayment(tem, due, userId)
      await tem.flush()
      return due
    })
  }

  async function warmPool(connections = 6) {
    await Promise.all(
      Array.from({ length: connections }, () =>
        orm.em.fork().getConnection().execute('select pg_sleep(0.2)'),
      ),
    )
  }

  describe('readDueStatus', () => {
    it('says a member with no row for the Paris year is due, and that 2026-12-31T23:30:00Z is 2027', async () => {
      const { member } = await makeMember()
      now = new Date('2026-12-31T23:30:00Z')
      const { own, svc } = serviceOnNewEm()

      const status = await svc.readDueStatus(member.id, own)

      expect(status).toEqual({
        year: 2027,
        isDue: true,
        amounts: { householdCents: 1000, singleCents: 500 },
      })
    })

    it('covers the year with a 2026 row at 23:30 Paris time, and is due again at 23:30Z', async () => {
      const { member } = await makeMember()
      await addYear(member.id, 2026, 'single')

      now = new Date('2026-12-31T22:30:00Z')
      const before = await serviceOnNewEm().svc.readDueStatus(member.id, orm.em.fork())
      now = new Date('2026-12-31T23:30:00Z')
      const after = await serviceOnNewEm().svc.readDueStatus(member.id, orm.em.fork())

      expect(before).toMatchObject({ year: 2026, isDue: false })
      expect(after).toMatchObject({ year: 2027, isDue: true })
    })
  })

  describe('resolveDue', () => {
    it('refuses membership_category_required when the year is due and no category is given', async () => {
      const { member, user } = await makeMember()

      await expect(buy(serviceOnNewEm(), member.id, user.id)).rejects.toMatchObject({
        status: 409,
        response: { code: 'membership_category_required' },
      })
      expect(await orm.em.fork().count(MembershipFee)).toBe(0)
    })

    it('returns the current amount of the chosen category', async () => {
      const { member } = await makeMember()
      const { own, svc } = serviceOnNewEm()

      const household = await own.transactional((tem) =>
        svc.resolveDue(tem, { memberId: member.id, category: 'household' }),
      )
      const single = await own.transactional((tem) =>
        svc.resolveDue(tem, { memberId: member.id, category: 'single' }),
      )

      expect(household).toEqual({
        memberId: member.id,
        year: 2026,
        category: 'household',
        amountCents: 1000,
      })
      expect(single).toMatchObject({ category: 'single', amountCents: 500 })
    })

    it('returns null when the year is already covered, whatever its paid state', async () => {
      const { member } = await makeMember()
      await addYear(member.id, 2026, null)
      const { own, svc } = serviceOnNewEm()

      const due = await own.transactional((tem) =>
        svc.resolveDue(tem, { memberId: member.id, category: 'single' }),
      )

      expect(due).toBeNull()
    })
  })

  describe('recordWalletPayment', () => {
    it('writes the wallet movement, the year and its wallet payment, linked', async () => {
      const { member, user } = await makeMember()

      await buy(serviceOnNewEm(), member.id, user.id, 'single')

      const check = orm.em.fork()
      const [fee] = await check.find(MembershipFee, { member: member.id })
      const [payment] = await check.find(MembershipPayment, { fee }, { populate: ['walletEntry'] })
      const entries = await check.find(WalletEntry, { member: member.id })
      expect(fee).toMatchObject({ year: 2026, category: 'single', expectedAmountCents: 500 })
      expect(entries).toHaveLength(1)
      expect(entries[0]).toMatchObject({ reason: 'membership_fee', amountCents: -500 })
      expect(entries[0]?.recordedByUser?.id).toBe(user.id)
      expect(payment).toMatchObject({ kind: 'payment', method: 'wallet', amountCents: 500 })
      expect(payment?.walletEntry?.id).toBe(entries[0]?.id)
      expect(payment?.recordedByUser.id).toBe(user.id)
    })
  })

  describe('two purchases at the same moment', () => {
    it('records the year once and writes one wallet movement', async () => {
      const { member, user } = await makeMember()
      await warmPool()

      const results = await Promise.all([
        buy(serviceOnNewEm(), member.id, user.id, 'household'),
        buy(serviceOnNewEm(), member.id, user.id, 'single'),
      ])

      expect(results.filter((due) => due !== null)).toHaveLength(1)
      const check = orm.em.fork()
      expect(await check.count(MembershipFee, { member: member.id })).toBe(1)
      expect(await check.count(WalletEntry, { member: member.id })).toBe(1)
    })
  })

  describe('assertYearAllowed', () => {
    it('refuses with 400 a year more than one past the current Paris year, read with the clock', () => {
      now = new Date('2026-12-31T23:30:00Z') // 2027 in Paris
      const { svc } = serviceOnNewEm()

      expect(() => svc.assertYearAllowed(2028)).not.toThrow()
      expect(() => svc.assertYearAllowed(2029)).toThrowError(
        expect.objectContaining({ status: 400 }),
      )
    })
  })

  describe('the cooperative amounts', () => {
    it('defaults to 1000 and 500 cents', async () => {
      expect(await service.svc.readAmounts()).toEqual({ householdCents: 1000, singleCents: 500 })
    })

    it('leaves a recorded year alone when an admin changes the amounts', async () => {
      const { member, user } = await makeMember()
      await buy(serviceOnNewEm(), member.id, user.id, 'household')

      await service.svc.updateAmounts({ householdCents: 1200, singleCents: 600 })

      const fee = await orm.em.fork().findOneOrFail(MembershipFee, { member: member.id })
      expect(fee.expectedAmountCents).toBe(1000)
      expect(await serviceOnNewEm().svc.readAmounts()).toEqual({
        householdCents: 1200,
        singleCents: 600,
      })
    })
  })
})
