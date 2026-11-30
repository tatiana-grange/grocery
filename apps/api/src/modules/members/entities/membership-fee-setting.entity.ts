import { Entity, PrimaryKey, Property } from '@mikro-orm/decorators/legacy'
import {
  DEFAULT_HOUSEHOLD_AMOUNT_CENTS,
  DEFAULT_SINGLE_AMOUNT_CENTS,
} from '../membership-amounts.defaults'

/**
 * Single-row settings record: the two membership amounts, in cents, for the whole cooperative.
 * The migration inserts the row with 1000 and 500; until an admin changes them, a read without
 * a row answers the same defaults. A change applies to memberships recorded
 * after it: a recorded year keeps the amount it was recorded with.
 */
@Entity({ tableName: 'membershipFeeSetting' })
export class MembershipFeeSetting {
  @PrimaryKey({ type: 'uuid', defaultRaw: 'gen_random_uuid()' })
  id!: string

  @Property()
  householdAmountCents: number = DEFAULT_HOUSEHOLD_AMOUNT_CENTS

  @Property()
  singleAmountCents: number = DEFAULT_SINGLE_AMOUNT_CENTS

  @Property()
  createdAt: Date = new Date()

  @Property({ onUpdate: () => new Date() })
  updatedAt: Date = new Date()
}
