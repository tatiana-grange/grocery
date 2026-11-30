import type { MembershipCategory } from '@grocery/openapi-generator/client/types.gen'

/** The amount of a category, in euros, from the two amounts a purchase shows. */
export function membershipAmountEur(
  due: { householdEur: number; singleEur: number },
  category: MembershipCategory | undefined,
): number {
  if (category === 'household') return due.householdEur
  if (category === 'single') return due.singleEur
  return 0
}
