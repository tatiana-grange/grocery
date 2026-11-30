import { centsToEur } from '../catalog/catalog.util'
import type {
  ChargedMembership,
  MembershipDue,
  MembershipFeeAmounts,
} from './contracts/member.contract'
import type {
  DueMembership,
  MembershipAmounts,
  MembershipDueStatus,
} from './membership-year.service'

/** Maps the membership year service's answers to the contracts. Static: it needs no service. */
export class MembershipMapper {
  /** The due status of a membership year, as a purchase screen reads it. */
  static toMembershipDue(status: MembershipDueStatus): MembershipDue {
    return {
      year: status.year,
      isDue: status.isDue,
      householdEur: centsToEur(status.amounts.householdCents),
      singleEur: centsToEur(status.amounts.singleCents),
    }
  }

  /** The fee a purchase took. */
  static toChargedMembership(due: DueMembership): ChargedMembership {
    return { year: due.year, category: due.category, amountEur: centsToEur(due.amountCents) }
  }

  static toFeeAmounts(amounts: MembershipAmounts): MembershipFeeAmounts {
    return { householdAmountCents: amounts.householdCents, singleAmountCents: amounts.singleCents }
  }

  static toAmounts(input: MembershipFeeAmounts): MembershipAmounts {
    return { householdCents: input.householdAmountCents, singleCents: input.singleAmountCents }
  }
}
