import { Injectable } from '@nestjs/common'
import {
  centsToEur,
  currentPrice,
  isPreOrderable,
  pricingUnitFor,
  quantityStepGramsFor,
  selectionUnitFor,
} from './catalog.util'
import { readOrderScheduleRule, nextDistribution } from './order-schedule.util'
import type { Category as CategoryContract } from './contracts/category.contract'
import type {
  ProductComposition as ProductCompositionContract,
  ShopProductComposition,
} from './contracts/product-composition.contract'
import type { PriceWindow } from './contracts/product-price.contract'
import type {
  ProducerCategory as ProducerCategoryContract,
  ProducerCategoriesList,
} from './contracts/producer-category.contract'
import type {
  ShopCategory,
  ShopProduct,
  ShopProductDetail,
  ShopProductsList,
} from './contracts/shop-catalog.contract'
import type {
  Product as ProductContract,
  ProductDetail,
  ProductsList,
} from './contracts/product.contract'
import type { Referent as ReferentContract, ReferentsList } from './contracts/referent.contract'
import type { Supplier as SupplierContract, SuppliersList } from './contracts/supplier.contract'
import { Category } from './entities/category.entity'
import { ProducerCategory } from './entities/producer-category.entity'
import { ProductComposition } from './entities/product-composition.entity'
import { ProductPrice } from './entities/product-price.entity'
import { Product } from './entities/product.entity'
import { Referent } from './entities/referent.entity'
import { Supplier } from './entities/supplier.entity'
import type { ProductsListResult, ShopCategoryEntry } from './catalog.service'

/** What the shop adds to a product from outside the catalog: stock, composition, pickup day. */
interface ShopProductExtras {
  quantityOnHand?: number
  composition?: ProductComposition | null
  /** The supplier's pickup day; ignored for an `in_store` product. */
  pickupDay?: string | null
}

/** The same extras for a whole page, keyed by product, or by supplier for the pickup day. */
interface ShopProductsListExtras {
  quantityOnHandByProduct?: ReadonlyMap<string, number>
  compositionByProduct?: ReadonlyMap<string, ProductComposition>
  pickupDayBySupplier?: ReadonlyMap<string, string>
}

@Injectable()
export class CatalogMapper {
  toSupplier(supplier: Supplier, productCount: number, now = new Date()): SupplierContract {
    const rule = supplier.scheduleEnabled ? readOrderScheduleRule(supplier) : null
    const next = rule ? nextDistribution(rule, now) : null
    return {
      id: supplier.id,
      name: supplier.name,
      type: supplier.type,
      contactName: supplier.contactName ?? null,
      contactEmail: supplier.contactEmail ?? null,
      contactPhone: supplier.contactPhone ?? null,
      address: supplier.address ?? null,
      notes: supplier.notes ?? null,
      deliveryMode: supplier.deliveryMode ?? null,
      referent: supplier.referent
        ? {
            id: supplier.referent.id,
            firstName: supplier.referent.firstName ?? null,
            lastName: supplier.referent.lastName,
          }
        : null,
      producerCategories: supplier.producerCategories.isInitialized()
        ? supplier.producerCategories.getItems().map((category) => ({
            id: category.id,
            name: category.name,
          }))
        : [],
      orderSchedule: {
        enabled: supplier.scheduleEnabled,
        frequency: supplier.scheduleFrequency ?? null,
        weekParity: supplier.scheduleWeekParity ?? null,
        monthWeek: supplier.scheduleMonthWeek ?? null,
        distributionWeekday: supplier.scheduleDistributionWeekday ?? null,
        sendingWeekday: supplier.scheduleSendingWeekday ?? null,
        sendingHour: supplier.scheduleSendingHour ?? null,
      },
      nextOrder: next ? { distributionDay: next.distributionDay, sendingAt: next.sendingAt } : null,
      archivedAt: supplier.archivedAt ?? null,
      productCount,
      version: supplier.version,
      createdAt: supplier.createdAt,
    }
  }

  toReferent(referent: Referent, supplierCount: number): ReferentContract {
    return {
      id: referent.id,
      firstName: referent.firstName ?? null,
      lastName: referent.lastName,
      contactEmail: referent.contactEmail ?? null,
      contactPhone: referent.contactPhone ?? null,
      userId: referent.user?.id ?? null,
      supplierCount,
      version: referent.version,
      createdAt: referent.createdAt,
    }
  }

  toReferentsList(referents: Referent[], supplierCounts: Map<string, number>): ReferentsList {
    return referents.map((referent) =>
      this.toReferent(referent, supplierCounts.get(referent.id) ?? 0),
    )
  }

  toProducerCategory(category: ProducerCategory, supplierCount: number): ProducerCategoryContract {
    return {
      id: category.id,
      name: category.name,
      archivedAt: category.archivedAt ?? null,
      supplierCount,
      version: category.version,
    }
  }

  toProducerCategoriesList(
    categories: ProducerCategory[],
    supplierCounts: Map<string, number>,
  ): ProducerCategoriesList {
    return categories.map((category) =>
      this.toProducerCategory(category, supplierCounts.get(category.id) ?? 0),
    )
  }

  toSuppliersList(
    suppliers: Supplier[],
    total: number,
    pagination: { pageSize: number; offset: number },
    productCounts: Map<string, number>,
  ): SuppliersList {
    return {
      data: suppliers.map((supplier) =>
        this.toSupplier(supplier, productCounts.get(supplier.id) ?? 0),
      ),
      meta: {
        itemCount: total,
        pageSize: pagination.pageSize,
        offset: pagination.offset,
        hasMore: pagination.offset + pagination.pageSize < total,
      },
    }
  }

  toCategory(category: Category, productCount: number): CategoryContract {
    return {
      id: category.id,
      name: category.name,
      parentId: category.parent?.id ?? null,
      archivedAt: category.archivedAt ?? null,
      productCount,
      version: category.version,
    }
  }

  private currentPriceEur(product: Product): number | null {
    const price = currentPrice(product)
    return price ? centsToEur(price.amountCents) : null
  }

  toProduct(product: Product): ProductContract {
    return {
      id: product.id,
      name: product.name,
      description: product.description ?? null,
      supplier: { id: product.supplier.id, name: product.supplier.name },
      category: { id: product.category.id, name: product.category.name },
      saleMode: product.saleMode,
      pricingUnit: pricingUnitFor(product.saleMode),
      selectionUnit: product.selectionUnit ?? null,
      quantityStepGrams: product.quantityStepGrams ?? null,
      orderingMode: product.orderingMode,
      photos: product.photos,
      labels: product.labels,
      barcode: product.barcode ?? null,
      currentPriceEur: this.currentPriceEur(product),
      archivedAt: product.archivedAt ?? null,
      version: product.version,
      createdAt: product.createdAt,
    }
  }

  private toPriceWindow(price: ProductPrice): PriceWindow {
    return {
      id: price.id,
      amountEur: centsToEur(price.amountCents),
      currency: price.currency,
      validFrom: price.validFrom,
      validTo: price.validTo ?? null,
      setByName: price.setByUser?.name ?? null,
    }
  }

  toProductComposition(composition: ProductComposition): ProductCompositionContract {
    return {
      text: composition.text,
      writtenAt: composition.writtenAt,
      writtenByName: composition.writtenByUser?.name ?? null,
    }
  }

  toProductDetail(product: Product, composition: ProductComposition | null = null): ProductDetail {
    const history = product.prices.isInitialized()
      ? [...product.prices.getItems()].sort((a, b) => a.validFrom.getTime() - b.validFrom.getTime())
      : []

    return {
      ...this.toProduct(product),
      priceHistory: history.map((price) => this.toPriceWindow(price)),
      averageWeightGrams: product.averageWeightGrams ?? null,
      weightTolerancePercent: product.weightTolerancePercent ?? null,
      composition: composition ? this.toProductComposition(composition) : null,
    }
  }

  toProductsList({ products, total, pagination }: ProductsListResult): ProductsList {
    return {
      data: products.map((product) => this.toProduct(product)),
      meta: {
        itemCount: total,
        pageSize: pagination.pageSize,
        offset: pagination.offset,
        hasMore: pagination.offset + pagination.pageSize < total,
      },
    }
  }

  // ============================================================================================
  // Public shop
  // ============================================================================================

  toShopCategory({ category, productCount }: ShopCategoryEntry): ShopCategory {
    return {
      id: category.id,
      name: category.name,
      parentId: category.parent?.id ?? null,
      productCount,
    }
  }

  /** Text and date only: the author is staff information and the shop is public. */
  toShopProductComposition(composition: ProductComposition): ShopProductComposition {
    return { text: composition.text, writtenAt: composition.writtenAt }
  }

  /**
   * The extras are passed in rather than read here: the shop controller derives them from the
   * inventory ledger, the compositions and the suppliers' schedules. Only the quantity crosses
   * over from stock: the cost price sits next to it in `StockLevel` and must never reach a
   * `@Public()` response.
   */
  toShopProduct(product: Product, extras: ShopProductExtras = {}): ShopProduct {
    const { quantityOnHand = 0, composition = null, pickupDay = null } = extras
    return {
      id: product.id,
      name: product.name,
      category: { id: product.category.id, name: product.category.name },
      saleMode: product.saleMode,
      pricingUnit: pricingUnitFor(product.saleMode),
      selectionUnit: selectionUnitFor(product),
      quantityStepGrams: quantityStepGramsFor(product),
      photos: product.photos,
      labels: product.labels,
      // Every product carries an open price from creation (see CatalogService.createProduct).
      currentPriceEur: this.currentPriceEur(product) ?? 0,
      orderingMode: product.orderingMode,
      quantityOnHand,
      composition: composition ? this.toShopProductComposition(composition) : null,
      preOrderPickupDay: isPreOrderable(product.orderingMode) ? pickupDay : null,
    }
  }

  /** The shop product with its description and barcode, for the product page. */
  toShopProductDetail(product: Product, extras: ShopProductExtras = {}): ShopProductDetail {
    return {
      ...this.toShopProduct(product, extras),
      description: product.description ?? null,
      barcode: product.barcode ?? null,
    }
  }

  /** One page of the shop, each product with its own extras read from the page's maps. */
  toShopProductsList(
    { products, total, pagination }: ProductsListResult,
    extras: ShopProductsListExtras = {},
  ): ShopProductsList {
    const { quantityOnHandByProduct, compositionByProduct, pickupDayBySupplier } = extras
    return {
      data: products.map((product) =>
        this.toShopProduct(product, {
          quantityOnHand: quantityOnHandByProduct?.get(product.id),
          composition: compositionByProduct?.get(product.id),
          pickupDay: pickupDayBySupplier?.get(product.supplier.id),
        }),
      ),
      meta: {
        itemCount: total,
        pageSize: pagination.pageSize,
        offset: pagination.offset,
        hasMore: pagination.offset + pagination.pageSize < total,
      },
    }
  }
}
