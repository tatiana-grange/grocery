import type { MembershipCategory } from '@grocery/openapi-generator/client/types.gen'
import { SegmentedControl } from '@grocery/ui/components/primitives/segmented-control'
import { useTranslation } from 'react-i18next'
import { membershipAmountEur } from '@/features/common/utils/membership-amount'

interface MembershipCategoryChoiceProps {
  year: number
  householdEur: number
  singleEur: number
  value: MembershipCategory | undefined
  onChange: (category: MembershipCategory) => void
}

/**
 * The yearly membership as a purchase shows it: a line the buyer cannot remove, and the choice
 * between a household and a single person. The cart and the counter both put it above the total.
 */
export function MembershipCategoryChoice({
  year,
  householdEur,
  singleEur,
  value,
  onChange,
}: MembershipCategoryChoiceProps) {
  const { t } = useTranslation()
  const amountEur = membershipAmountEur({ householdEur, singleEur }, value)

  return (
    <div
      className="space-y-3 rounded-lg border-2 border-border bg-card p-4"
      data-testid="membership-line"
    >
      <div className="flex flex-wrap items-baseline justify-between gap-x-4">
        <h2 className="font-serif text-lg font-semibold">{t('membership.line', { year })}</h2>
        <span className="text-lg font-semibold tabular-nums" data-testid="membership-line-amount">
          {value ? `${amountEur.toFixed(2)} €` : t('membership.toChoose')}
        </span>
      </div>
      <p className="text-base text-muted-foreground">{t('membership.note')}</p>
      <SegmentedControl
        size="lg"
        wrap
        value={value ?? []}
        onChange={onChange}
        options={[
          {
            value: 'household',
            label: t('membership.household', { amount: householdEur.toFixed(2) }),
            testId: 'membership-category-household',
          },
          {
            value: 'single',
            label: t('membership.single', { amount: singleEur.toFixed(2) }),
            testId: 'membership-category-single',
          },
        ]}
      />
    </div>
  )
}
