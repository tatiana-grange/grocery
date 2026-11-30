import type { FeeSummary } from '@grocery/openapi-generator/client/types.gen'
import { PageTitle, SectionTitle } from '@grocery/ui/components/app'
import { Badge } from '@grocery/ui/components/primitives/badge'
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
import { Skeleton } from '@grocery/ui/components/primitives/skeleton'
import { toast } from '@grocery/ui/components/primitives/sonner'
import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query'
import type { TFunction } from 'i18next'
import { useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { useNavigate } from 'react-router'
import { NegativeBalanceNotice } from '@/features/wallet/components/negative-balance-notice'
import { TopupForm } from '@/features/wallet/components/topup-form'
import { WalletPanel } from '@/features/wallet/components/wallet-panel'
import { MemberQr } from '@/features/account/components/member-qr'
import { PasswordChangeForm } from '@/features/account/components/password-change-form'
import { handleMutationError, isForbidden } from '@/features/common/lib/api-error'
import {
  endMyMembership,
  myAccountQueryOptions,
  updateMyProfile,
} from '@/features/account/utils/account-queries'
import { authClient } from '@/lib/auth-client'

const FIELDS = ['addressLine1', 'addressLine2', 'postalCode', 'city', 'phone'] as const

/**
 * The current year's membership in one sentence. A recorded year always names its category ("—"
 * on a row that has none). A year with nothing expected shows no amounts.
 */
function membershipLabel(fee: FeeSummary, t: TFunction): string {
  if (!fee.isRecorded) return t('members.account.membershipUnpaid', { year: fee.year })
  const category = fee.category ? t(`membership.category.${fee.category}`) : '—'
  if (fee.expectedAmountCents === 0) {
    return t('members.account.membershipRecorded', { year: fee.year, category })
  }
  if (fee.state === 'paid') {
    return t('members.account.membershipPaid', {
      year: fee.year,
      category,
      amount: (fee.paidAmountCents / 100).toFixed(2),
    })
  }
  return t('members.account.membershipPartly', {
    year: fee.year,
    category,
    paid: (fee.paidAmountCents / 100).toFixed(2),
    expected: (fee.expectedAmountCents / 100).toFixed(2),
  })
}

export default function AccountPage() {
  const { t } = useTranslation()
  const navigate = useNavigate()
  const queryClient = useQueryClient()
  const {
    data: account,
    isLoading,
    isFetching,
    error,
    refetch,
  } = useQuery({
    ...myAccountQueryOptions(),
    // A 403 is a real answer ("your membership is not active") — don't retry it. Anything
    // else (network blip, 500) is transient, so give it a couple of tries.
    retry: (failureCount, err) => !isForbidden(err) && failureCount < 2,
  })

  const terminate = useMutation({
    mutationFn: endMyMembership,
    onSuccess: async () => {
      await authClient.signOut()
      navigate('/login')
    },
    onError: () => toast.error(t('members.account.error')),
  })

  const [name, setName] = useState('')
  const [profile, setProfile] = useState<Record<string, string>>({})
  // Populate the form once per member — never on the refetch a save triggers, which would
  // clobber in-progress edits.
  const populatedFor = useRef<string | null>(null)
  useEffect(() => {
    if (account && populatedFor.current !== account.id) {
      populatedFor.current = account.id
      setName(account.name)
      setProfile(Object.fromEntries(FIELDS.map((field) => [field, account.profile[field] ?? ''])))
    }
  }, [account])

  const mutation = useMutation({
    mutationFn: () =>
      updateMyProfile({
        name: name.trim() || undefined,
        ...Object.fromEntries(Object.entries(profile).map(([key, value]) => [key, value || null])),
        version: account!.version,
      }),
    onSuccess: () => {
      toast.success(t('members.account.saved'))
      void queryClient.invalidateQueries({ queryKey: ['members', 'me'] })
    },
    onError: (error) =>
      handleMutationError(error, toast.error, {
        conflict: t('common.conflict'),
        fallback: t('members.account.error'),
      }),
  })

  if (isLoading) return <Skeleton className="h-96 w-full" />

  if (error && !isForbidden(error)) {
    return (
      <div className="space-y-4 text-center" data-testid="account-load-error">
        <PageTitle>{t('members.account.title')}</PageTitle>
        <p className="text-base text-muted-foreground">{t('members.account.loadError')}</p>
        <Button variant="outline" disabled={isFetching} onClick={() => void refetch()}>
          {t('common.retry')}
        </Button>
      </div>
    )
  }

  if (error || !account) {
    return (
      <div className="space-y-4 text-center" data-testid="account-not-active">
        <PageTitle>{t('members.account.title')}</PageTitle>
        <p className="text-base text-muted-foreground">{t('members.account.notActive')}</p>
        <Button
          variant="outline"
          onClick={async () => {
            await authClient.signOut()
            navigate('/login')
          }}
        >
          {t('members.nav.logOut')}
        </Button>
      </div>
    )
  }

  return (
    <div className="space-y-8" data-testid="page-account">
      <div>
        <PageTitle>{t('members.account.title')}</PageTitle>
        <div className="mt-2 flex flex-wrap items-center gap-2 text-sm text-muted-foreground">
          <Badge
            variant={account.status === 'active' ? 'default' : 'secondary'}
            data-testid="account-status"
          >
            {t(`members.status.${account.status}`)}
          </Badge>
          <span>·</span>
          <span className="text-base text-foreground" data-testid="account-membership">
            {membershipLabel(account.fee, t)}
          </span>
        </div>
      </div>

      <WalletPanel />
      <NegativeBalanceNotice />
      <TopupForm />

      <div className="grid gap-8 sm:grid-cols-[1fr_auto]">
        <section className="space-y-4">
          <SectionTitle>{t('members.account.personalDetails')}</SectionTitle>
          <label className="block space-y-1">
            <span className="text-base font-semibold text-foreground">
              {t('members.account.name')}
            </span>
            <Input
              data-testid="account-name"
              value={name}
              onChange={(event) => setName(event.target.value)}
            />
          </label>
          {FIELDS.map((field) => (
            <label key={field} className="block space-y-1">
              <span className="text-base font-semibold text-foreground">
                {t(`members.account.${field}`)}
              </span>
              <Input
                data-testid={`account-field-${field}`}
                value={profile[field] ?? ''}
                onChange={(event) =>
                  setProfile((current) => ({ ...current, [field]: event.target.value }))
                }
              />
            </label>
          ))}
          <Button
            data-testid="account-save"
            disabled={mutation.isPending}
            onClick={() => mutation.mutate()}
          >
            {t('members.account.save')}
          </Button>
        </section>

        <MemberQr membershipNumber={account.membershipNumber} />
      </div>

      <PasswordChangeForm />

      <section className="border-t border-border pt-6">
        <Dialog>
          <DialogTrigger
            render={
              <Button
                variant="ghost"
                size="sm"
                data-testid="account-end-open"
                className="text-destructive"
              />
            }
          >
            {t('members.account.endMembership')}
          </DialogTrigger>
          <DialogContent>
            <DialogHeader>
              <DialogTitle>{t('members.account.endMembershipTitle')}</DialogTitle>
            </DialogHeader>
            <p className="text-base text-muted-foreground">
              {t('members.account.endMembershipWarning')}
            </p>
            <DialogFooter>
              <DialogClose render={<Button variant="outline" />}>{t('common.cancel')}</DialogClose>
              <DialogClose
                render={<Button variant="destructive" data-testid="account-end-confirm" />}
                disabled={terminate.isPending}
                onClick={() => terminate.mutate()}
              >
                {t('members.account.endMembership')}
              </DialogClose>
            </DialogFooter>
          </DialogContent>
        </Dialog>
      </section>
    </div>
  )
}
