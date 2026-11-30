import { MembershipCategory, type MemberDetail } from '@grocery/openapi-generator/client/types.gen'
import { SectionTitle } from '@grocery/ui/components/app'
import { Button } from '@grocery/ui/components/primitives/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@grocery/ui/components/primitives/dialog'
import { Input } from '@grocery/ui/components/primitives/input'
import { SegmentedControl } from '@grocery/ui/components/primitives/segmented-control'
import { toast } from '@grocery/ui/components/primitives/sonner'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { MemberFeeBadge } from '@/features/admin-members/components/member-fee-badge'
import { MemberMembershipYears } from '@/features/admin-members/components/member-membership-years'
import {
  feePaymentsQueryOptions,
  recordFeePayment,
  setMemberFee,
} from '@/features/admin-members/utils/admin-members-queries'

export function MemberFeePanel({ member }: { member: MemberDetail }) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const { data: payments } = useQuery(feePaymentsQueryOptions(member.id))

  const [expectedEur, setExpectedEur] = useState((member.fee.expectedAmountCents / 100).toString())
  const [amountEur, setAmountEur] = useState('')
  const [method, setMethod] = useState<'cash' | 'transfer' | 'other'>('cash')
  const [category, setCategory] = useState<MembershipCategory | undefined>()
  const isRecorded = member.fee.isRecorded
  // The year the dialog records for: the current one unless the admin types another.
  const [yearText, setYearText] = useState(member.fee.year.toString())
  const year = Number(yearText)
  const isYearValid = Number.isInteger(year) && year >= 2020
  const isYearRecorded = member.memberships.some((membership) => membership.year === year)

  const invalidate = () => {
    void queryClient.invalidateQueries({ queryKey: ['admin-members'] })
  }

  const setFee = useMutation({
    mutationFn: () =>
      setMemberFee(member.id, {
        expectedAmountCents: Math.round(Number(expectedEur) * 100),
        version: member.version,
      }),
    onSuccess: () => {
      toast.success(t('adminMembers.fee.saved'))
      invalidate()
    },
    onError: () => toast.error(t('adminMembers.toasts.error')),
  })

  const pay = useMutation({
    mutationFn: (kind: 'payment' | 'adjustment') =>
      recordFeePayment(member.id, {
        kind,
        amountCents: Math.round(Number(amountEur) * 100),
        method,
        paidAt: new Date().toISOString(),
        year,
        category: isYearRecorded ? undefined : category,
      }),
    onSuccess: () => {
      toast.success(t('adminMembers.fee.recorded'))
      setAmountEur('')
      setCategory(undefined)
      setYearText(member.fee.year.toString())
      invalidate()
    },
    onError: () => toast.error(t('adminMembers.toasts.error')),
  })

  return (
    <section
      className="space-y-3 rounded-xl border-2 border-border bg-card p-4"
      data-testid="member-fee-panel"
    >
      <div className="flex items-center justify-between">
        <SectionTitle>{t('adminMembers.fee.title')}</SectionTitle>
        <MemberFeeBadge feeState={member.fee.state} testId="member-fee-state" />
      </div>

      <p className="text-base" data-testid="member-fee-summary">
        {isRecorded ? (
          <>
            {(member.fee.paidAmountCents / 100).toFixed(2)} /{' '}
            {(member.fee.expectedAmountCents / 100).toFixed(2)} €
            {member.fee.category ? ` · ${t(`membership.category.${member.fee.category}`)}` : ''}
          </>
        ) : (
          t('adminMembers.fee.notRecorded', { year: member.fee.year })
        )}
      </p>

      {isRecorded && (
        <div className="flex flex-wrap items-end gap-2">
          <label className="space-y-1">
            <span className="text-sm font-semibold text-muted-foreground">
              {t('adminMembers.fee.expected')}
            </span>
            <Input
              type="number"
              step="0.01"
              className="w-28"
              data-testid="member-fee-expected"
              value={expectedEur}
              onChange={(event) => setExpectedEur(event.target.value)}
            />
          </label>
          <Button
            size="sm"
            variant="outline"
            data-testid="member-fee-save"
            disabled={
              !Number.isFinite(Number(expectedEur)) || Number(expectedEur) < 0 || setFee.isPending
            }
            onClick={() => setFee.mutate()}
          >
            {t('catalog.save')}
          </Button>
        </div>
      )}

      <Dialog>
        <DialogTrigger render={<Button size="sm" data-testid="member-fee-record-open" />}>
          {t('adminMembers.fee.recordPayment')}
        </DialogTrigger>
        <DialogContent>
          <DialogHeader>
            <DialogTitle>{t('adminMembers.fee.recordPayment')}</DialogTitle>
          </DialogHeader>
          <Input
            type="number"
            step="0.01"
            data-testid="member-fee-amount"
            placeholder={t('adminMembers.fee.amount')}
            value={amountEur}
            onChange={(event) => setAmountEur(event.target.value)}
          />
          <label className="block space-y-1">
            <span className="text-sm font-semibold text-muted-foreground">
              {t('adminMembers.fee.year')}
            </span>
            <Input
              type="number"
              step="1"
              min="2020"
              className="w-28"
              data-testid="member-fee-year"
              value={yearText}
              onChange={(event) => setYearText(event.target.value)}
            />
          </label>
          {!isYearRecorded && (
            <div className="space-y-1">
              <span className="text-sm font-semibold text-muted-foreground">
                {t('adminMembers.fee.category')}
              </span>
              <SegmentedControl
                value={category ?? []}
                onChange={setCategory}
                options={Object.values(MembershipCategory).map((option) => ({
                  value: option,
                  label: t(`membership.category.${option}`),
                  testId: `member-fee-category-${option}`,
                }))}
              />
            </div>
          )}
          <SegmentedControl
            value={method}
            onChange={setMethod}
            options={(['cash', 'transfer', 'other'] as const).map((option) => ({
              value: option,
              label: t(`adminMembers.fee.method.${option}`),
            }))}
          />
          <DialogFooter>
            <DialogClose render={<Button variant="outline" />}>{t('common.cancel')}</DialogClose>
            {isYearRecorded && (
              <DialogClose
                render={<Button variant="outline" />}
                disabled={!Number(amountEur) || !isYearValid}
                onClick={() => pay.mutate('adjustment')}
              >
                {t('adminMembers.fee.adjustment')}
              </DialogClose>
            )}
            <DialogClose
              render={<Button data-testid="member-fee-record-confirm" />}
              disabled={
                !(Number(amountEur) > 0) ||
                !isYearValid ||
                (!isYearRecorded && category === undefined)
              }
              onClick={() => pay.mutate('payment')}
            >
              {t('adminMembers.fee.record')}
            </DialogClose>
          </DialogFooter>
        </DialogContent>
      </Dialog>

      {payments && payments.length > 0 && (
        <ul className="space-y-1 text-base">
          {payments.map((payment) => (
            <li key={payment.id} className="flex justify-between border-b border-rule py-1">
              <span>
                {payment.kind === 'adjustment' ? '± ' : ''}
                {(payment.amountCents / 100).toFixed(2)} € ·{' '}
                {t(`adminMembers.fee.method.${payment.method}`)}
              </span>
              <span className="text-muted-foreground">
                {new Date(payment.paidAt).toLocaleDateString()} · {payment.recordedByName}
              </span>
            </li>
          ))}
        </ul>
      )}

      <MemberMembershipYears member={member} />
    </section>
  )
}
