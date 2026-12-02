import type { ShopProduct } from '@grocery/openapi-generator/client/types.gen'
import { cn } from '@grocery/ui/lib/utils'
import { CalendarDays, Store } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { formatDistributionDay } from '@/features/catalog/utils/next-order-format'

/**
 * When the member gets the product: the pickup date of a pre-order, and a line for the shelf.
 * A product sold both ways shows the date first. Nothing when there is neither: a pre-order
 * product whose supplier has no schedule.
 */
export function PickupLines({ product, size }: PickupLinesProps) {
  const { t, i18n } = useTranslation()
  const onShelf = product.orderingMode === 'in_store' || product.orderingMode === 'both'
  if (!product.preOrderPickupDay && !onShelf) return null

  const lineClass = cn(
    'flex items-center gap-1 text-muted-foreground',
    size === 'sm' ? 'text-sm' : 'text-base',
  )
  const iconClass = 'size-4 shrink-0'

  return (
    <div className="space-y-0.5" data-testid="shop-pickup">
      {product.preOrderPickupDay && (
        <p className={lineClass} data-testid="shop-pickup-date">
          <CalendarDays className={iconClass} aria-hidden />
          {t('shop.pickup.preOrder', {
            date: formatDistributionDay(product.preOrderPickupDay, i18n.language, 'long'),
          })}
        </p>
      )}
      {onShelf && (
        <p className={lineClass} data-testid="shop-pickup-shelf">
          <Store className={iconClass} aria-hidden />
          {t('shop.pickup.shelf')}
        </p>
      )}
    </div>
  )
}

interface PickupLinesProps {
  product: ShopProduct
  /** `sm` on a card, a short note beside the price; `base` on the product page. */
  size: 'sm' | 'base'
}
