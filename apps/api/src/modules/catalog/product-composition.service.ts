import { EntityManager, LockMode } from '@mikro-orm/core'
import { Injectable, NotFoundException } from '@nestjs/common'
import { User } from '../auth/auth.entity'
import { ProductComposition } from './entities/product-composition.entity'
import { Product } from './entities/product.entity'

/**
 * The week's composition of a product: one row per product, written, replaced or cleared by an
 * admin through its own route, so the product's version is never raised.
 */
@Injectable()
export class ProductCompositionService {
  constructor(private readonly em: EntityManager) {}

  /**
   * In one transaction: locks the product row (404 when unknown), then writes or replaces its
   * composition with the text, now, and the user. A text empty after the trim clears instead.
   * Returns the composition, or null when cleared. The text arrives already trimmed and
   * bounded by the contract.
   *
   * The lock serialises two admins writing at once, so they never collide on the unique
   * product key: the last one wins. A lock does not raise the product's version.
   */
  async write(input: {
    productId: string
    text: string
    userId: string
  }): Promise<ProductComposition | null> {
    return this.em.transactional(async (em) => {
      await this.lockProduct(em, input.productId)
      if (input.text === '') {
        await this.removeComposition(em, input.productId)
        return null
      }

      const existing = await em.findOne(ProductComposition, { product: input.productId })
      const composition = existing ?? new ProductComposition()
      composition.product = em.getReference(Product, input.productId)
      composition.text = input.text
      composition.writtenAt = new Date()
      composition.writtenByUser = em.getReference(User, input.userId)
      em.persist(composition)
      await em.flush()
      return composition
    })
  }

  /** Same lock, removes the row when there is one. 404 when the product is unknown. */
  async clear(productId: string): Promise<void> {
    await this.em.transactional(async (em) => {
      await this.lockProduct(em, productId)
      await this.removeComposition(em, productId)
    })
  }

  /** One query; `writtenByUser` is populated only when asked (the admin side). */
  async findForProducts(
    productIds: readonly string[],
    options: { withAuthor?: boolean } = {},
  ): Promise<Map<string, ProductComposition>> {
    if (productIds.length === 0) return new Map()
    const rows = await this.em.find(
      ProductComposition,
      { product: { $in: [...productIds] } },
      { populate: options.withAuthor ? ['writtenByUser'] : [] },
    )
    return new Map(rows.map((row) => [row.product.id, row]))
  }

  private async lockProduct(em: EntityManager, productId: string): Promise<void> {
    const product = await em.findOne(
      Product,
      { id: productId },
      { lockMode: LockMode.PESSIMISTIC_WRITE },
    )
    if (!product) throw new NotFoundException('Product not found')
  }

  private async removeComposition(em: EntityManager, productId: string): Promise<void> {
    const existing = await em.findOne(ProductComposition, { product: productId })
    if (!existing) return
    em.remove(existing)
    await em.flush()
  }
}
