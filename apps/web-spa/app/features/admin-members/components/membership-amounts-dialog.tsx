import type { MembershipFeeAmounts } from '@grocery/openapi-generator/client/types.gen'
import { Button } from '@grocery/ui/components/primitives/button'
import {
  Dialog,
  DialogClose,
  DialogContent,
  DialogDescription,
  DialogFooter,
  DialogHeader,
  DialogTitle,
  DialogTrigger,
} from '@grocery/ui/components/primitives/dialog'
import { Input } from '@grocery/ui/components/primitives/input'
import { Skeleton } from '@grocery/ui/components/primitives/skeleton'
import { toast } from '@grocery/ui/components/primitives/sonner'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  membershipAmountsQueryOptions,
  setMembershipAmounts,
} from '@/features/admin-members/utils/admin-members-queries'

/** The two fields, filled from the amounts the cooperative has now. Two fields, so `useState`. */
function MembershipAmountsFields({
  amounts,
  onSaved,
}: {
  amounts: MembershipFeeAmounts
  onSaved: () => void
}) {
  const { t } = useTranslation()
  const queryClient = useQueryClient()
  const [householdEur, setHouseholdEur] = useState((amounts.householdAmountCents / 100).toString())
  const [singleEur, setSingleEur] = useState((amounts.singleAmountCents / 100).toString())

  const householdCents = Math.round(Number(householdEur) * 100)
  const singleCents = Math.round(Number(singleEur) * 100)
  const isValid = householdCents >= 1 && singleCents >= 1

  const save = useMutation({
    mutationFn: () =>
      setMembershipAmounts({
        householdAmountCents: householdCents,
        singleAmountCents: singleCents,
      }),
    onSuccess: () => {
      toast.success(t('adminMembers.membershipAmounts.saved'))
      void queryClient.invalidateQueries({ queryKey: ['admin-membership-amounts'] })
      onSaved()
    },
    onError: () => toast.error(t('adminMembers.membershipAmounts.error')),
  })

  return (
    <>
      <div className="space-y-3">
        <label className="block space-y-1">
          <span className="text-base font-semibold">
            {t('adminMembers.membershipAmounts.household')}
          </span>
          <Input
            type="number"
            step="0.01"
            min="0.01"
            data-testid="membership-amounts-household"
            value={householdEur}
            onChange={(event) => setHouseholdEur(event.target.value)}
          />
        </label>
        <label className="block space-y-1">
          <span className="text-base font-semibold">
            {t('adminMembers.membershipAmounts.single')}
          </span>
          <Input
            type="number"
            step="0.01"
            min="0.01"
            data-testid="membership-amounts-single"
            value={singleEur}
            onChange={(event) => setSingleEur(event.target.value)}
          />
        </label>
        {!isValid && (
          <p className="text-base text-destructive">
            {t('adminMembers.membershipAmounts.invalid')}
          </p>
        )}
      </div>
      <DialogFooter>
        <DialogClose render={<Button variant="outline" />}>{t('common.cancel')}</DialogClose>
        <Button
          data-testid="membership-amounts-save"
          disabled={!isValid || save.isPending}
          onClick={() => save.mutate()}
        >
          {t('adminMembers.membershipAmounts.save')}
        </Button>
      </DialogFooter>
    </>
  )
}

/** Where an admin changes the two yearly membership amounts, from the members list. */
export function MembershipAmountsDialog() {
  const { t } = useTranslation()
  const [open, setOpen] = useState(false)
  const { data: amounts } = useQuery({ ...membershipAmountsQueryOptions(), enabled: open })

  return (
    <Dialog open={open} onOpenChange={setOpen}>
      <DialogTrigger render={<Button variant="outline" data-testid="membership-amounts-open" />}>
        {t('adminMembers.membershipAmounts.open')}
      </DialogTrigger>
      <DialogContent>
        <DialogHeader>
          <DialogTitle>{t('adminMembers.membershipAmounts.title')}</DialogTitle>
          <DialogDescription>{t('adminMembers.membershipAmounts.description')}</DialogDescription>
        </DialogHeader>
        {amounts ? (
          <MembershipAmountsFields amounts={amounts} onSaved={() => setOpen(false)} />
        ) : (
          <Skeleton className="h-24 w-full" />
        )}
      </DialogContent>
    </Dialog>
  )
}
