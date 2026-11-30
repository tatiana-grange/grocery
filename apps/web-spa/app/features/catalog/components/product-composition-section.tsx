import type { CatalogProductDetail } from '@grocery/openapi-generator/client/types.gen'
import { SectionTitle } from '@grocery/ui/components/app'
import {
  AlertDialog,
  AlertDialogAction,
  AlertDialogCancel,
  AlertDialogContent,
  AlertDialogDescription,
  AlertDialogFooter,
  AlertDialogHeader,
  AlertDialogTitle,
  AlertDialogTrigger,
} from '@grocery/ui/components/primitives/alert-dialog'
import { Button } from '@grocery/ui/components/primitives/button'
import { Textarea } from '@grocery/ui/components/primitives/textarea'
import { toast } from '@grocery/ui/components/primitives/sonner'
import { useMutation, useQueryClient } from '@tanstack/react-query'
import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import {
  clearProductComposition,
  setProductComposition,
} from '@/features/catalog/utils/catalog-queries'
import { formatCompositionDay } from '@/features/common/lib/composition-date'

/** Mirrors `COMPOSITION_MAX_LENGTH` in the API's composition contract. */
const MAX_LENGTH = 1000

/**
 * The admin's weekly gesture: type the week's composition and save. One field, so it keeps
 * its own state; the page remounts it (by `key`) when the saved composition changes.
 */
export function ProductCompositionSection({ product }: { product: CatalogProductDetail }) {
  const { t, i18n } = useTranslation()
  const queryClient = useQueryClient()
  const composition = product.composition ?? null
  const saved = composition?.text ?? ''
  const [text, setText] = useState(saved)

  const trimmedLength = text.trim().length
  const overLimit = trimmedLength > MAX_LENGTH
  const unchanged = text.trim() === saved

  const afterChange = () => {
    void queryClient.invalidateQueries({ queryKey: ['catalog'] })
    void queryClient.invalidateQueries({ queryKey: ['shop'] })
  }

  const saveMutation = useMutation({
    mutationFn: () => setProductComposition(product.id, { text }),
    onSuccess: () => {
      toast.success(t('catalog.composition.toasts.saved'))
      afterChange()
    },
    onError: () => toast.error(t('catalog.toasts.error')),
  })

  const clearMutation = useMutation({
    mutationFn: () => clearProductComposition(product.id),
    onSuccess: () => {
      toast.success(t('catalog.composition.toasts.cleared'))
      afterChange()
    },
    onError: () => toast.error(t('catalog.toasts.error')),
  })

  return (
    <section className="space-y-2" data-testid="product-composition">
      <SectionTitle>{t('catalog.composition.title')}</SectionTitle>
      <p className="text-base text-muted-foreground">{t('catalog.composition.hint')}</p>
      <Textarea
        data-testid="product-composition-text"
        aria-label={t('catalog.composition.title')}
        placeholder={t('catalog.composition.placeholder')}
        value={text}
        onChange={(event) => setText(event.target.value)}
      />
      <div className="flex flex-wrap items-center justify-between gap-2">
        <span
          className={overLimit ? 'text-base text-destructive' : 'text-base text-muted-foreground'}
          data-testid="product-composition-count"
        >
          {t('catalog.composition.count', { count: trimmedLength, max: MAX_LENGTH })}
        </span>
        <div className="flex gap-2">
          {composition && (
            <AlertDialog>
              <AlertDialogTrigger
                render={<Button variant="outline" data-testid="product-composition-clear" />}
                disabled={clearMutation.isPending}
              >
                {t('catalog.composition.clear')}
              </AlertDialogTrigger>
              <AlertDialogContent>
                <AlertDialogHeader>
                  <AlertDialogTitle>{t('catalog.composition.clearConfirm.title')}</AlertDialogTitle>
                  <AlertDialogDescription>
                    {t('catalog.composition.clearConfirm.description')}
                  </AlertDialogDescription>
                </AlertDialogHeader>
                <AlertDialogFooter>
                  <AlertDialogCancel>{t('common.cancel')}</AlertDialogCancel>
                  <AlertDialogAction
                    data-testid="product-composition-clear-confirm"
                    onClick={() => clearMutation.mutate()}
                  >
                    {t('catalog.composition.clearConfirm.confirm')}
                  </AlertDialogAction>
                </AlertDialogFooter>
              </AlertDialogContent>
            </AlertDialog>
          )}
          <Button
            data-testid="product-composition-save"
            disabled={unchanged || overLimit || saveMutation.isPending}
            onClick={() => saveMutation.mutate()}
          >
            {t('catalog.composition.save')}
          </Button>
        </div>
      </div>
      <p className="text-base text-muted-foreground" data-testid="product-composition-written">
        {composition
          ? t('catalog.composition.written', {
              date: formatCompositionDay(composition.writtenAt, i18n.language),
              name: composition.writtenByName ?? t('catalog.composition.unknownAuthor'),
            })
          : t('catalog.composition.none')}
      </p>
    </section>
  )
}
