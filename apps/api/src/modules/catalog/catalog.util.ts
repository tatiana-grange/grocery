import {
  DEFAULT_QUANTITY_STEP_GRAMS,
  DEFAULT_SELECTION_UNIT,
  type ProductOrderingMode,
  type ProductPricingUnit,
  type ProductSaleMode,
  type ProductSelectionUnit,
} from './contracts/product.contract'
import type { Product } from './entities/product.entity'
import type { ProductPrice } from './entities/product-price.entity'

export function eurToCents(eur: number): number {
  return Math.round(eur * 100)
}

export function centsToEur(cents: number): number {
  return Math.round(cents) / 100
}

/** A product that can be pre-ordered, alone or beside the shelf: only it has a pickup day. */
export function isPreOrderable(orderingMode: ProductOrderingMode): boolean {
  return orderingMode !== 'in_store'
}

/**
 * A line's quantity and its unit in French, as the e-mails write them: kilograms for a product
 * sold by weight, "pièce" for one and "pièces" for more otherwise.
 */
export function describeQuantityInFrench(
  saleMode: ProductSaleMode,
  quantity: number | string,
): { quantity: number; unit: string } {
  const amount = Number(quantity)
  const unit = saleMode === 'weight' ? 'kg' : amount > 1 ? 'pièces' : 'pièce'
  return { quantity: amount, unit }
}

export function pricingUnitFor(saleMode: ProductSaleMode): ProductPricingUnit {
  return saleMode === 'weight' ? 'kg' : 'piece'
}

/** Display unit for a by-weight quantity picker; 'kg' for anything else. */
export function selectionUnitFor(product: Product): ProductSelectionUnit {
  return product.selectionUnit ?? DEFAULT_SELECTION_UNIT
}

/** The +/- step of the quantity picker, in grams (100 g unless the product overrides it). */
export function quantityStepGramsFor(product: Product): number {
  return product.quantityStepGrams ?? DEFAULT_QUANTITY_STEP_GRAMS
}

/**
 * The product's currently open price row (`validTo IS NULL`) — lot 1 guarantees at most one.
 * Shared so the "what does this product cost right now" rule lives in one place instead of
 * being re-derived at every call site that needs a price.
 */
export function currentPrice(product: Product): ProductPrice | undefined {
  if (!product.prices.isInitialized()) return undefined
  return product.prices.getItems().find((price) => !price.validTo)
}
