import type { Rel } from '@mikro-orm/core'
import { Collection } from '@mikro-orm/core'
import {
  Entity,
  ManyToOne,
  OneToMany,
  PrimaryKey,
  Property,
  Unique,
} from '@mikro-orm/decorators/legacy'
import type { MembershipCategory } from '../contracts/member.contract'
import { Member } from './member.entity'
import { MembershipPayment } from './membership-payment.entity'

/**
 * The membership of one member for one Paris calendar year: one row per member per year. A row
 * covers its year, paid or not. `expectedAmountCents` is copied from the cooperative's amount for
 * the category when the year is recorded, and an admin can override it per member (the "variable
 * fee"). The paid amount and state are derived from the append-only payment rows, never stored
 * here.
 */
@Entity({ tableName: 'membershipFee' })
@Unique({ properties: ['member', 'year'] })
export class MembershipFee {
  @PrimaryKey({ type: 'uuid', defaultRaw: 'gen_random_uuid()' })
  id!: string

  @ManyToOne(() => Member, { fieldName: 'memberId' })
  member!: Rel<Member>

  /** The Paris calendar year this membership covers. */
  @Property()
  year!: number

  /** `household` or `single`. Null on the rows that existed before categories. */
  @Property({ nullable: true })
  category?: MembershipCategory

  @Property()
  expectedAmountCents: number = 0

  @OneToMany(() => MembershipPayment, (payment) => payment.fee)
  payments = new Collection<MembershipPayment>(this)

  @Property({ version: true })
  version!: number

  @Property()
  createdAt: Date = new Date()

  @Property({ onUpdate: () => new Date() })
  updatedAt: Date = new Date()
}
