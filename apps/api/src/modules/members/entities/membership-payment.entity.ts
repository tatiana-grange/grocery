import type { MembershipPaymentKind, MembershipPaymentMethod } from '../contracts/member.contract'
import type { Rel } from '@mikro-orm/core'
import {
  Entity,
  Index,
  ManyToOne,
  Unique,
  PrimaryKey,
  Property,
} from '@mikro-orm/decorators/legacy'
import { User } from '../../auth/auth.entity'
import { WalletEntry } from '../../wallet/entities/wallet-entry.entity'
import { MembershipFee } from './membership-fee.entity'

/**
 * Append-only. A `payment` has a positive amount; a correction is an `adjustment` row with any
 * non-zero amount. Rows are never edited or deleted.
 */
@Entity({ tableName: 'membershipPayment' })
export class MembershipPayment {
  @PrimaryKey({ type: 'uuid', defaultRaw: 'gen_random_uuid()' })
  id!: string

  @ManyToOne(() => MembershipFee, { fieldName: 'feeId' })
  @Index()
  fee!: Rel<MembershipFee>

  @Property()
  kind: MembershipPaymentKind = 'payment'

  @Property()
  amountCents!: number

  @Property()
  method!: MembershipPaymentMethod

  @Property()
  paidAt!: Date

  @Property({ nullable: true })
  note?: string

  @ManyToOne(() => User, { fieldName: 'recordedByUserId' })
  recordedByUser!: User

  /**
   * Set only on a `wallet` payment: the `membership_fee` movement that paid it. Unique, so one
   * movement pays at most one payment.
   */
  @ManyToOne(() => WalletEntry, { fieldName: 'walletEntryId', nullable: true })
  @Unique()
  walletEntry?: Rel<WalletEntry>

  @Property()
  createdAt: Date = new Date()
}
