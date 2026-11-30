import type { MemberDetail } from '@grocery/openapi-generator/client/types.gen'
import { useTranslation } from 'react-i18next'
import { MemberFeeBadge } from '@/features/admin-members/components/member-fee-badge'

/** The memberships before the current year, newest first: category, amounts, state. */
export function MemberMembershipYears({ member }: { member: MemberDetail }) {
  const { t } = useTranslation()
  const earlier = member.memberships.filter((membership) => membership.year !== member.fee.year)
  if (earlier.length === 0) return null

  return (
    <div className="space-y-2" data-testid="member-membership-years">
      <h3 className="text-base font-semibold text-muted-foreground">
        {t('adminMembers.fee.earlierYears')}
      </h3>
      <ul className="space-y-1 text-base">
        {earlier.map((membership) => (
          <li
            key={membership.year}
            data-testid={`member-membership-year-${membership.year}`}
            className="flex items-center justify-between gap-2 border-b border-rule py-1"
          >
            <span>
              {t('adminMembers.fee.yearRow', {
                year: membership.year,
                category: membership.category
                  ? t(`membership.category.${membership.category}`)
                  : t('adminMembers.fee.noCategory'),
                paid: (membership.paidAmountCents / 100).toFixed(2),
                expected: (membership.expectedAmountCents / 100).toFixed(2),
              })}
            </span>
            <MemberFeeBadge feeState={membership.state} />
          </li>
        ))}
      </ul>
    </div>
  )
}
