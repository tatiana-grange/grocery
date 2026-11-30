import {
  FilteringParams,
  PaginationParams,
  SortingParams,
  TypedBody,
  TypedController,
  TypedParam,
  TypedRoute,
} from '@lonestone/nzoth/server'
import { HttpCode, Query, UseGuards } from '@nestjs/common'
import { LoggedInBetterAuthSession } from '../auth/auth.config'
import { AdminOnly, Session } from '../auth/auth.decorator'
import { AuthGuard } from '../auth/auth.guard'
import { CatalogMapper } from './catalog.mapper'
import { CatalogService } from './catalog.service'
import { ProductCompositionService } from './product-composition.service'
import {
  categoriesListSchema,
  categorySchema,
  type CreateCategoryInput,
  createCategorySchema,
  type UpdateCategoryInput,
  updateCategorySchema,
} from './contracts/category.contract'
import {
  type CreateProducerCategoryInput,
  createProducerCategorySchema,
  producerCategoriesListSchema,
  producerCategorySchema,
  type UpdateProducerCategoryInput,
  updateProducerCategorySchema,
} from './contracts/producer-category.contract'
import {
  type SetProductCompositionInput,
  setProductCompositionSchema,
} from './contracts/product-composition.contract'
import {
  type SetProductPriceInput,
  setProductPriceSchema,
} from './contracts/product-price.contract'
import {
  type CreateProductInput,
  createProductSchema,
  type ProductFiltering,
  productDetailSchema,
  productFilteringSchema,
  type ProductPagination,
  productPaginationSchema,
  productSchema,
  type ProductSorting,
  productSortingSchema,
  productsListSchema,
  type UpdateProductInput,
  updateProductSchema,
} from './contracts/product.contract'
import {
  type CreateReferentInput,
  createReferentSchema,
  referentSchema,
  referentsListSchema,
  type UpdateReferentInput,
  updateReferentSchema,
} from './contracts/referent.contract'
import {
  type CreateSupplierInput,
  createSupplierSchema,
  type SupplierFiltering,
  supplierFilteringSchema,
  type SupplierPagination,
  supplierPaginationSchema,
  supplierSchema,
  suppliersListSchema,
  type UpdateSupplierInput,
  updateSupplierSchema,
} from './contracts/supplier.contract'
import { idParamSchema } from '../../common/route-param'

const isTrue = (value?: string): boolean => value === 'true' || value === '1'

@TypedController('admin/suppliers', undefined, { tags: ['Admin Catalog'] })
@UseGuards(AuthGuard)
@AdminOnly()
export class AdminSuppliersController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly mapper: CatalogMapper,
  ) {}

  @TypedRoute.Get('', suppliersListSchema)
  async list(
    @PaginationParams(supplierPaginationSchema) pagination: SupplierPagination,
    @FilteringParams(supplierFilteringSchema) filter?: SupplierFiltering,
    @Query('includeArchived') includeArchived?: string,
  ) {
    const result = await this.catalog.listSuppliers(pagination, filter, {
      includeArchived: isTrue(includeArchived),
    })
    const counts = await this.catalog.productCountForSuppliers(result.suppliers.map((s) => s.id))
    return this.mapper.toSuppliersList(result.suppliers, result.total, pagination, counts)
  }

  @TypedRoute.Get(':id', supplierSchema)
  async get(@TypedParam('id', idParamSchema) id: string) {
    const supplier = await this.catalog.getSupplier(id)
    const counts = await this.catalog.productCountForSuppliers([supplier.id])
    return this.mapper.toSupplier(supplier, counts.get(supplier.id) ?? 0)
  }

  @TypedRoute.Post('', supplierSchema)
  async create(@TypedBody(createSupplierSchema) body: CreateSupplierInput) {
    const supplier = await this.catalog.createSupplier(body)
    return this.mapper.toSupplier(supplier, 0)
  }

  @TypedRoute.Put(':id', supplierSchema)
  async update(
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(updateSupplierSchema) body: UpdateSupplierInput,
  ) {
    const supplier = await this.catalog.updateSupplier(id, body)
    const counts = await this.catalog.productCountForSuppliers([supplier.id])
    return this.mapper.toSupplier(supplier, counts.get(supplier.id) ?? 0)
  }

  @TypedRoute.Post(':id/archive', supplierSchema)
  @HttpCode(200)
  async archive(@TypedParam('id', idParamSchema) id: string, @Query('cascade') cascade?: string) {
    const supplier = await this.catalog.archiveSupplier(id, isTrue(cascade))
    const counts = await this.catalog.productCountForSuppliers([supplier.id])
    return this.mapper.toSupplier(supplier, counts.get(supplier.id) ?? 0)
  }

  @TypedRoute.Post(':id/unarchive', supplierSchema)
  @HttpCode(200)
  async unarchive(@TypedParam('id', idParamSchema) id: string) {
    const supplier = await this.catalog.unarchiveSupplier(id)
    const counts = await this.catalog.productCountForSuppliers([supplier.id])
    return this.mapper.toSupplier(supplier, counts.get(supplier.id) ?? 0)
  }
}

@TypedController('admin/referents', undefined, { tags: ['Admin Catalog'] })
@UseGuards(AuthGuard)
@AdminOnly()
export class AdminReferentsController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly mapper: CatalogMapper,
  ) {}

  @TypedRoute.Get('', referentsListSchema)
  async list() {
    const referents = await this.catalog.listReferents()
    const counts = await this.catalog.supplierCountForReferents(referents.map((r) => r.id))
    return this.mapper.toReferentsList(referents, counts)
  }

  @TypedRoute.Get(':id', referentSchema)
  async get(@TypedParam('id', idParamSchema) id: string) {
    const referent = await this.catalog.getReferent(id)
    const counts = await this.catalog.supplierCountForReferents([referent.id])
    return this.mapper.toReferent(referent, counts.get(referent.id) ?? 0)
  }

  @TypedRoute.Post('', referentSchema)
  async create(@TypedBody(createReferentSchema) body: CreateReferentInput) {
    const referent = await this.catalog.createReferent(body)
    return this.mapper.toReferent(referent, 0)
  }

  @TypedRoute.Put(':id', referentSchema)
  async update(
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(updateReferentSchema) body: UpdateReferentInput,
  ) {
    const referent = await this.catalog.updateReferent(id, body)
    const counts = await this.catalog.supplierCountForReferents([referent.id])
    return this.mapper.toReferent(referent, counts.get(referent.id) ?? 0)
  }

  @TypedRoute.Delete(':id')
  @HttpCode(204)
  async delete(@TypedParam('id', idParamSchema) id: string) {
    await this.catalog.deleteReferent(id)
  }
}

@TypedController('admin/categories', undefined, { tags: ['Admin Catalog'] })
@UseGuards(AuthGuard)
@AdminOnly()
export class AdminCategoriesController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly mapper: CatalogMapper,
  ) {}

  @TypedRoute.Get('', categoriesListSchema)
  async list(@Query('includeArchived') includeArchived?: string) {
    const categories = await this.catalog.listCategories({
      includeArchived: isTrue(includeArchived),
    })
    const counts = await this.catalog.productCountFor(categories.map((category) => category.id))
    return categories.map((category) =>
      this.mapper.toCategory(category, counts.get(category.id) ?? 0),
    )
  }

  @TypedRoute.Post('', categorySchema)
  async create(@TypedBody(createCategorySchema) body: CreateCategoryInput) {
    const category = await this.catalog.createCategory(body)
    return this.mapper.toCategory(category, 0)
  }

  @TypedRoute.Put(':id', categorySchema)
  async update(
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(updateCategorySchema) body: UpdateCategoryInput,
  ) {
    const category = await this.catalog.updateCategory(id, body)
    const counts = await this.catalog.productCountFor([category.id])
    return this.mapper.toCategory(category, counts.get(category.id) ?? 0)
  }

  @TypedRoute.Post(':id/archive', categorySchema)
  @HttpCode(200)
  async archive(@TypedParam('id', idParamSchema) id: string) {
    const category = await this.catalog.archiveCategory(id)
    return this.mapper.toCategory(category, 0)
  }

  @TypedRoute.Post(':id/unarchive', categorySchema)
  @HttpCode(200)
  async unarchive(@TypedParam('id', idParamSchema) id: string) {
    const category = await this.catalog.unarchiveCategory(id)
    const counts = await this.catalog.productCountFor([category.id])
    return this.mapper.toCategory(category, counts.get(category.id) ?? 0)
  }
}

@TypedController('admin/producer-categories', undefined, { tags: ['Admin Catalog'] })
@UseGuards(AuthGuard)
@AdminOnly()
export class AdminProducerCategoriesController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly mapper: CatalogMapper,
  ) {}

  @TypedRoute.Get('', producerCategoriesListSchema)
  async list(@Query('includeArchived') includeArchived?: string) {
    const categories = await this.catalog.listProducerCategories({
      includeArchived: isTrue(includeArchived),
    })
    const counts = await this.catalog.supplierCountForProducerCategories(
      categories.map((category) => category.id),
    )
    return this.mapper.toProducerCategoriesList(categories, counts)
  }

  @TypedRoute.Post('', producerCategorySchema)
  async create(@TypedBody(createProducerCategorySchema) body: CreateProducerCategoryInput) {
    const category = await this.catalog.createProducerCategory(body)
    return this.mapper.toProducerCategory(category, 0)
  }

  @TypedRoute.Put(':id', producerCategorySchema)
  async update(
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(updateProducerCategorySchema) body: UpdateProducerCategoryInput,
  ) {
    const category = await this.catalog.updateProducerCategory(id, body)
    const counts = await this.catalog.supplierCountForProducerCategories([category.id])
    return this.mapper.toProducerCategory(category, counts.get(category.id) ?? 0)
  }

  @TypedRoute.Post(':id/archive', producerCategorySchema)
  @HttpCode(200)
  async archive(@TypedParam('id', idParamSchema) id: string) {
    const category = await this.catalog.archiveProducerCategory(id)
    return this.mapper.toProducerCategory(category, 0)
  }

  @TypedRoute.Post(':id/unarchive', producerCategorySchema)
  @HttpCode(200)
  async unarchive(@TypedParam('id', idParamSchema) id: string) {
    const category = await this.catalog.unarchiveProducerCategory(id)
    const counts = await this.catalog.supplierCountForProducerCategories([category.id])
    return this.mapper.toProducerCategory(category, counts.get(category.id) ?? 0)
  }
}

@TypedController('admin/products', undefined, { tags: ['Admin Catalog'] })
@UseGuards(AuthGuard)
@AdminOnly()
export class AdminProductsController {
  constructor(
    private readonly catalog: CatalogService,
    private readonly compositions: ProductCompositionService,
    private readonly mapper: CatalogMapper,
  ) {}

  /** The product detail with its composition and the admin who wrote it. */
  private async readDetail(id: string) {
    const product = await this.catalog.getProductDetail(id)
    const compositions = await this.compositions.findForProducts([id], { withAuthor: true })
    return this.mapper.toProductDetail(product, compositions.get(id) ?? null)
  }

  @TypedRoute.Get('', productsListSchema)
  async list(
    @PaginationParams(productPaginationSchema) pagination: ProductPagination,
    @SortingParams(productSortingSchema) sort?: ProductSorting,
    @FilteringParams(productFilteringSchema) filter?: ProductFiltering,
    @Query('includeArchived') includeArchived?: string,
  ) {
    const result = await this.catalog.listProducts(pagination, sort, filter, {
      includeArchived: isTrue(includeArchived),
    })
    return this.mapper.toProductsList(result)
  }

  @TypedRoute.Get(':id', productDetailSchema)
  async get(@TypedParam('id', idParamSchema) id: string) {
    return this.readDetail(id)
  }

  @TypedRoute.Post('', productDetailSchema)
  async create(
    @Session() session: LoggedInBetterAuthSession,
    @TypedBody(createProductSchema) body: CreateProductInput,
  ) {
    const product = await this.catalog.createProduct(body, session.user.id)
    return this.readDetail(product.id)
  }

  @TypedRoute.Put(':id', productDetailSchema)
  async update(
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(updateProductSchema) body: UpdateProductInput,
  ) {
    await this.catalog.updateProduct(id, body)
    return this.readDetail(id)
  }

  @TypedRoute.Post(':id/price', productDetailSchema)
  @HttpCode(200)
  async setPrice(
    @Session() session: LoggedInBetterAuthSession,
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(setProductPriceSchema) body: SetProductPriceInput,
  ) {
    await this.catalog.setProductPrice(id, body, session.user.id)
    return this.readDetail(id)
  }

  @TypedRoute.Put(':id/composition', productDetailSchema)
  async setComposition(
    @Session() session: LoggedInBetterAuthSession,
    @TypedParam('id', idParamSchema) id: string,
    @TypedBody(setProductCompositionSchema) body: SetProductCompositionInput,
  ) {
    await this.compositions.write({ productId: id, text: body.text, userId: session.user.id })
    return this.readDetail(id)
  }

  @TypedRoute.Delete(':id/composition', productDetailSchema)
  async clearComposition(@TypedParam('id', idParamSchema) id: string) {
    await this.compositions.clear(id)
    return this.readDetail(id)
  }

  @TypedRoute.Post(':id/archive', productSchema)
  @HttpCode(200)
  async archive(@TypedParam('id', idParamSchema) id: string) {
    const product = await this.catalog.archiveProduct(id)
    return this.mapper.toProduct(await this.catalog.getProductDetail(product.id))
  }

  @TypedRoute.Post(':id/unarchive', productSchema)
  @HttpCode(200)
  async unarchive(@TypedParam('id', idParamSchema) id: string) {
    const product = await this.catalog.unarchiveProduct(id)
    return this.mapper.toProduct(await this.catalog.getProductDetail(product.id))
  }
}
