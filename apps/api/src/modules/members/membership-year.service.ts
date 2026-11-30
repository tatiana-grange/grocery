import { EntityManager } from '@mikro-orm/core'
import { BadRequestException, Injectable, NotFoundException, Optional } from '@nestjs/common'
import { parisYear } from '../../common/paris-time.util'
import { refusal } from '../../common/refusal'
import { User } from '../auth/auth.entity'
import type { WalletEntry } from '../wallet/entities/wallet-entry.entity'
import { WalletService } from '../wallet/wallet.service'
import type { MembershipCategory, MembershipRefusal } from './contracts/member.contract'
import { Member } from './entities/member.entity'
import { MembershipFeeSetting } from './entities/membership-fee-setting.entity'
import {
  DEFAULT_HOUSEHOLD_AMOUNT_CENTS,
  DEFAULT_SINGLE_AMOUNT_CENTS,
} from './membership-amounts.defaults'
import { MembershipFee } from './entities/membership-fee.entity'
import { MembershipPayment } from './entities/membership-payment.entity'

type Clock = () => Date

export interface MembershipAmounts {
  householdCents: number
  singleCents: number
}

export interface MembershipDueStatus {
  year: number
  isDue: boolean
  amounts: MembershipAmounts
}

/** What a purchase must charge for the year. */
export interface DueMembership {
  memberId: string
  year: number
  category: MembershipCategory
  amountCents: number
}

const DEFAULT_AMOUNTS: MembershipAmounts = {
  householdCents: DEFAULT_HOUSEHOLD_AMOUNT_CENTS,
  singleCents: DEFAULT_SINGLE_AMOUNT_CENTS,
}

/**
 * The membership year: which Paris calendar year a member's membership covers, and the one
 * place that records a membership paid from the wallet. A year is covered as soon as a
 * `MembershipFee` row exists for it, paid or not.
 */
@Injectable()
export class MembershipYearService {
  constructor(
    private readonly em: EntityManager,
    private readonly wallet: WalletService,
    @Optional() private readonly clock: Clock = () => new Date(),
  ) {}

  /** The Paris calendar year at the clock's now. */
  currentYear(): number {
    return parisYear(this.clock())
  }

  /**
   * A year an admin names must be at most one past the current Paris year: a 400 otherwise.
   * (The contract already holds the lower bound, 2020.)
   */
  assertYearAllowed(year: number): void {
    if (year > this.currentYear() + 1) {
      throw new BadRequestException('The year cannot be after next year')
    }
  }

  /** Read-only: is the current year uncovered for this member, and the two amounts. */
  async readDueStatus(memberId: string, em: EntityManager = this.em): Promise<MembershipDueStatus> {
    const year = this.currentYear()
    const covered = await em.count(MembershipFee, { member: memberId, year })
    return { year, isDue: covered === 0, amounts: await this.readAmounts(em) }
  }

  /**
   * Inside the caller's transaction. Locks the member row, then reads the current year. Covered:
   * returns null. Not covered: refuses `membership_category_required` without a category, else
   * returns the year, the category and its current amount. Writes nothing.
   */
  async resolveDue(
    em: EntityManager,
    input: { memberId: string; category?: MembershipCategory },
  ): Promise<DueMembership | null> {
    await this.lockMember(em, input.memberId)

    const year = this.currentYear()
    if ((await em.count(MembershipFee, { member: input.memberId, year })) > 0) return null

    if (!input.category) {
      throw refusal(
        'membership_category_required' satisfies MembershipRefusal,
        'Choose household or single person for this year’s membership',
      )
    }
    return {
      memberId: input.memberId,
      year,
      category: input.category,
      amountCents: await this.amountFor(em, input.category),
    }
  }

  /**
   * Locks the member row inside the caller's transaction, whatever the entity manager already
   * holds: the lock a purchase and a hand recording both take, so one year is recorded once.
   */
  async lockMember(em: EntityManager, memberId: string): Promise<void> {
    const locked: unknown[] = await em
      .getConnection()
      .execute(
        'select "id" from "member" where "id" = ? for update',
        [memberId],
        'all',
        em.getTransactionContext(),
      )
    if (locked.length === 0) throw new NotFoundException('Member not found')
  }

  /** The cooperative's current amount for a category, in cents. */
  async amountFor(em: EntityManager, category: MembershipCategory): Promise<number> {
    const amounts = await this.readAmounts(em)
    return category === 'household' ? amounts.householdCents : amounts.singleCents
  }

  /**
   * Inside the same transaction, after the caller checked the balance: writes the
   * `membership_fee` wallet row, the year's row and its `wallet` payment, linked. Persists,
   * does not flush.
   */
  recordWalletPayment(
    em: EntityManager,
    due: DueMembership,
    recordedByUserId: string,
  ): { fee: MembershipFee; payment: MembershipPayment; entry: WalletEntry } {
    const entry = this.wallet.charge(em, {
      memberId: due.memberId,
      amountCents: due.amountCents,
      reason: 'membership_fee',
      recordedByUserId,
    })

    const fee = new MembershipFee()
    fee.member = em.getReference(Member, due.memberId)
    fee.year = due.year
    fee.category = due.category
    fee.expectedAmountCents = due.amountCents

    const payment = new MembershipPayment()
    payment.fee = fee
    payment.kind = 'payment'
    payment.amountCents = due.amountCents
    payment.method = 'wallet'
    payment.paidAt = this.clock()
    payment.recordedByUser = em.getReference(User, recordedByUserId)
    payment.walletEntry = entry

    em.persist([fee, payment])
    return { fee, payment, entry }
  }

  /** The cooperative's two amounts. Before an admin changes them, 1000 and 500 cents. */
  async readAmounts(em: EntityManager = this.em): Promise<MembershipAmounts> {
    const [setting] = await em.find(MembershipFeeSetting, {}, { limit: 1 })
    if (!setting) return { ...DEFAULT_AMOUNTS }
    return { householdCents: setting.householdAmountCents, singleCents: setting.singleAmountCents }
  }

  /** Admin: change the two amounts. Recorded years keep theirs. */
  async updateAmounts(input: MembershipAmounts): Promise<MembershipAmounts> {
    const [existing] = await this.em.find(MembershipFeeSetting, {}, { limit: 1 })
    const setting = existing ?? new MembershipFeeSetting()
    setting.householdAmountCents = input.householdCents
    setting.singleAmountCents = input.singleCents
    this.em.persist(setting)
    await this.em.flush()
    return this.readAmounts()
  }
}
