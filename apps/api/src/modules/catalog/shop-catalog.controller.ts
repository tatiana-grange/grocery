import {
  FilteringParams,
  PaginationParams,
  SortingParams,
  TypedController,
  TypedParam,
  TypedRoute,
} from '@lonestone/nzoth/server'
import { UseGuards } from '@nestjs/common'
import { Public } from '../auth/auth.decorator'
import { AuthGuard } from '../auth/auth.guard'
import { InventoryService } from '../inventory/inventory.service'
import { CatalogMapper } from './catalog.mapper'
import { CatalogService } from './catalog.service'
import { ProductCompositionService } from './product-composition.service'
import {
  type ShopProductFiltering,
  shopProductFilteringSchema,
  type ShopProductPagination,
  shopProductPaginationSchema,
  shopProductDetailSchema,
  shopCategoriesListSchema,
  type ShopProductSorting,
  shopProductSortingSchema,
  shopProductsListSchema,
} from './contracts/shop-catalog.contract'
import { idParamSchema } from '../../common/route-param'

/**
 * Public, read-only surface over the catalogue: non-archived products only, a narrower
 * contract than the admin controllers (no price history, no supplier detail, no version,
 * and of a product's stock only the quantity — never the cost price).
 * Kept in its own controller/file so the `@Public()` surface stays easy to audit for field
 * leaks — see plan.md Complexity Tracking.
 */
@TypedController('shop', undefined, { tags: ['Shop'] })
@UseGuards(AuthGuard)
@Public()
export class ShopCatalogController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly inventory: InventoryService,
    private readonly compositions: ProductCompositionService,
    private readonly mapper: CatalogMapper,
  ) {}

  @TypedRoute.Get('categories', shopCategoriesListSchema)
  async listCategories() {
    const entries = await this.catalog.listShopCategories()
    return entries.map((entry) => this.mapper.toShopCategory(entry))
  }

  @TypedRoute.Get('products', shopProductsListSchema)
  async listProducts(
    @PaginationParams(shopProductPaginationSchema) pagination: ShopProductPagination,
    @SortingParams(shopProductSortingSchema) sort?: ShopProductSorting,
    @FilteringParams(shopProductFilteringSchema) filter?: ShopProductFiltering,
  ) {
    const result = await this.catalog.listShopProducts(pagination, sort, filter)
    // One grouped read for the whole page rather than a query per card. Only the quantity is
    // carried over to the mapper: the cost price rides along in `StockLevel` and is staff-only.
    const levels = await this.inventory.getStockLevels(result.products.map((p) => p.id))
    const quantities = new Map([...levels].map(([id, level]) => [id, level.quantityOnHand]))
    const compositions = await this.compositions.findForProducts(result.products.map((p) => p.id))
    return this.mapper.toShopProductsList(result, quantities, compositions)
  }

  @TypedRoute.Get('products/:id', shopProductDetailSchema)
  async getProduct(@TypedParam('id', idParamSchema) id: string) {
    const product = await this.catalog.getShopProductDetail(id)
    const level = await this.inventory.getStockLevel(product.id)
    const compositions = await this.compositions.findForProducts([product.id])
    return this.mapper.toShopProductDetail(
      product,
      level.quantityOnHand,
      compositions.get(product.id) ?? null,
    )
  }
}
