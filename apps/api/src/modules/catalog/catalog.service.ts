import type { FilterQuery } from '@mikro-orm/core'
import {
  EntityManager,
  LockMode,
  QueryOrder,
  UniqueConstraintViolationException,
  wrap,
} from '@mikro-orm/core'
import { ConflictException, Injectable, NotFoundException } from '@nestjs/common'
import { User } from '../auth/auth.entity'
import { buildSearchFilter } from '../db/search.util'
import { eurToCents } from './catalog.util'
import type { CreateCategoryInput, UpdateCategoryInput } from './contracts/category.contract'
import type {
  CreateProducerCategoryInput,
  UpdateProducerCategoryInput,
} from './contracts/producer-category.contract'
import type { SetProductPriceInput } from './contracts/product-price.contract'
import type {
  CreateProductInput,
  ProductFiltering,
  ProductPagination,
  ProductSorting,
  UpdateProductInput,
} from './contracts/product.contract'
import type { CreateReferentInput, UpdateReferentInput } from './contracts/referent.contract'
import type {
  ShopProductFiltering,
  ShopProductPagination,
  ShopProductSorting,
} from './contracts/shop-catalog.contract'
import type {
  CreateSupplierInput,
  SupplierFiltering,
  SupplierOrderSchedule,
  SupplierPagination,
  UpdateSupplierInput,
} from './contracts/supplier.contract'
import { Category } from './entities/category.entity'
import { ProducerCategory } from './entities/producer-category.entity'
import { ProductPrice } from './entities/product-price.entity'
import { Product } from './entities/product.entity'
import { Referent } from './entities/referent.entity'
import { Supplier } from './entities/supplier.entity'

/**
 * Where a free-text `q` looks. Searching the category and supplier names means "chocolat" finds
 * the products filed under a Chocolat category, not only those with it in their own name.
 * The shop deliberately omits the supplier: it never shows one, so a match on it would look
 * like a bug to a shopper.
 */
const PRODUCT_SEARCH_PATHS = [
  'name',
  'barcode',
  'description',
  'category.name',
  'supplier.name',
] as const
const SHOP_PRODUCT_SEARCH_PATHS = ['name', 'barcode', 'description', 'category.name'] as const
/** Supplier fields an update clears with `null` and keeps when they are left out. */
const CLEARABLE_CONTACT_FIELDS = ['contactName', 'contactEmail', 'contactPhone', 'address'] as const

const SUPPLIER_SEARCH_PATHS = ['name', 'contactName', 'contactEmail'] as const

interface ListOptions {
  includeArchived?: boolean
}

export interface ProductsListResult {
  products: Product[]
  total: number
  pagination: ProductPagination
}

export interface ShopCategoryEntry {
  category: Category
  /** Non-archived products filed directly under `category`, excluding its children. */
  productCount: number
}

@Injectable()
export class CatalogService {
  constructor(private readonly em: EntityManager) {}

  // ============================================================================================
  // Suppliers
  // ============================================================================================

  async listSuppliers(
    pagination: SupplierPagination,
    filter?: SupplierFiltering,
    options: ListOptions = {},
  ): Promise<{ suppliers: Supplier[]; total: number; pagination: SupplierPagination }> {
    const where: FilterQuery<Supplier> = options.includeArchived ? {} : { archivedAt: null }
    for (const item of filter ?? []) {
      if (item.property === 'type') Object.assign(where, { type: item.value })
      if (item.property === 'q' && item.value) {
        Object.assign(where, buildSearchFilter<Supplier>(item.value, SUPPLIER_SEARCH_PATHS))
      }
    }

    const [suppliers, total] = await this.em.findAndCount(Supplier, where, {
      orderBy: { name: QueryOrder.ASC },
      limit: pagination.pageSize,
      offset: pagination.offset,
      populate: ['referent', 'producerCategories'],
    })
    return { suppliers, total, pagination }
  }

  async getSupplier(id: string): Promise<Supplier> {
    const supplier = await this.em.findOne(
      Supplier,
      { id },
      { populate: ['referent', 'producerCategories'] },
    )
    if (!supplier) throw new NotFoundException('Supplier not found')
    return supplier
  }

  async createSupplier(input: CreateSupplierInput): Promise<Supplier> {
    const { referentId, producerCategoryIds, orderSchedule, ...rest } = this.stripNullish(input)
    const supplier = new Supplier()
    wrap(supplier).assign(rest)
    if (orderSchedule) this.applyOrderSchedule(supplier, orderSchedule, new Date())
    if (referentId) supplier.referent = this.em.getReference(Referent, referentId)
    if (producerCategoryIds && producerCategoryIds.length > 0) {
      supplier.producerCategories.set(
        producerCategoryIds.map((catId) => this.em.getReference(ProducerCategory, catId)),
      )
    }
    this.em.persist(supplier)
    await this.em.flush()
    // Reload so `referent` and `producerCategories` come back fully populated instead of the
    // bare references assigned above (same reason Product's create re-fetches before mapping).
    return this.getSupplier(supplier.id)
  }

  async updateSupplier(id: string, input: UpdateSupplierInput): Promise<Supplier> {
    const supplier = await this.getSupplier(id)
    this.assertVersion(supplier.version, input.version)
    const { version: _version, referentId, producerCategoryIds, orderSchedule, ...rest } = input
    wrap(supplier).assign(this.stripNullish(rest))
    // `stripNullish` dropped the nulls: here `null` clears a contact field, a missing one is kept.
    for (const field of CLEARABLE_CONTACT_FIELDS) {
      const value = input[field]
      if (value !== undefined) supplier[field] = value ?? undefined
    }
    if (orderSchedule) this.applyOrderSchedule(supplier, orderSchedule, new Date())
    if (referentId !== undefined) {
      supplier.referent = referentId ? this.em.getReference(Referent, referentId) : undefined
    }
    if (producerCategoryIds !== undefined) {
      supplier.producerCategories.set(
        (producerCategoryIds ?? []).map((catId) => this.em.getReference(ProducerCategory, catId)),
      )
    }
    await this.em.flush()
    return referentId !== undefined || producerCategoryIds !== undefined
      ? this.getSupplier(supplier.id)
      : supplier
  }

  async archiveSupplier(id: string, cascade: boolean): Promise<Supplier> {
    return this.em.transactional(async (em) => {
      const supplier = await em.findOne(
        Supplier,
        { id },
        { populate: ['products', 'referent', 'producerCategories'] },
      )
      if (!supplier) throw new NotFoundException('Supplier not found')

      const activeProducts = supplier.products.getItems().filter((p) => !p.archivedAt)
      if (activeProducts.length > 0 && !cascade) {
        throw new ConflictException({
          message: 'This supplier still has active products',
          activeProductCount: activeProducts.length,
        })
      }

      const now = new Date()
      supplier.archivedAt = now
      for (const product of activeProducts) product.archivedAt = now
      await em.flush()
      return supplier
    })
  }

  async unarchiveSupplier(id: string): Promise<Supplier> {
    const supplier = await this.getSupplier(id)
    supplier.archivedAt = undefined
    await this.em.flush()
    return supplier
  }

  // ============================================================================================
  // Referents
  // ============================================================================================

  async listReferents(): Promise<Referent[]> {
    return this.em.find(Referent, {}, { orderBy: { lastName: QueryOrder.ASC } })
  }

  async getReferent(id: string): Promise<Referent> {
    const referent = await this.em.findOne(Referent, { id })
    if (!referent) throw new NotFoundException('Referent not found')
    return referent
  }

  async createReferent(input: CreateReferentInput): Promise<Referent> {
    const { userId, ...rest } = this.stripNullish(input)
    const referent = new Referent()
    wrap(referent).assign(rest)
    if (userId) referent.user = this.em.getReference(User, userId)
    this.em.persist(referent)
    await this.em.flush()
    return referent
  }

  async updateReferent(id: string, input: UpdateReferentInput): Promise<Referent> {
    const referent = await this.getReferent(id)
    this.assertVersion(referent.version, input.version)
    const { version: _version, userId, ...rest } = input
    wrap(referent).assign(this.stripNullish(rest))
    if (userId !== undefined) {
      referent.user = userId ? this.em.getReference(User, userId) : undefined
    }
    await this.em.flush()
    return referent
  }

  async deleteReferent(id: string): Promise<void> {
    const referent = await this.getReferent(id)
    // Reuses supplierCountForReferents so this stays in step with its `archivedAt: null`
    // filter — an archived supplier that once pointed here shouldn't block deletion forever.
    const linkedSuppliers = (await this.supplierCountForReferents([id])).get(id) ?? 0
    if (linkedSuppliers > 0) {
      throw new ConflictException({
        message: 'Reassign this referent’s suppliers before removing it',
        supplierCount: linkedSuppliers,
      })
    }
    await this.em.remove(referent).flush()
  }

  async supplierCountForReferents(referentIds: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>()
    if (referentIds.length === 0) return result
    const rows = await this.em.find(
      Supplier,
      { referent: { $in: referentIds }, archivedAt: null } as FilterQuery<Supplier>,
      { fields: ['referent'] },
    )
    for (const row of rows) {
      const key = (row.referent as unknown as { id: string }).id
      result.set(key, (result.get(key) ?? 0) + 1)
    }
    return result
  }

  // ============================================================================================
  // Categories
  // ============================================================================================

  async listCategories(options: ListOptions = {}): Promise<Category[]> {
    const where: FilterQuery<Category> = options.includeArchived ? {} : { archivedAt: null }
    return this.em.find(Category, where, { orderBy: { name: QueryOrder.ASC } })
  }

  async getCategory(id: string): Promise<Category> {
    const category = await this.em.findOne(Category, { id })
    if (!category) throw new NotFoundException('Category not found')
    return category
  }

  async createCategory(input: CreateCategoryInput): Promise<Category> {
    const category = new Category()
    category.name = input.name
    if (input.parentId) {
      category.parent = await this.resolveParent(null, input.parentId)
    }
    this.em.persist(category)
    await this.em.flush()
    return category
  }

  async updateCategory(id: string, input: UpdateCategoryInput): Promise<Category> {
    const category = await this.getCategory(id)
    this.assertVersion(category.version, input.version)
    if (input.name !== undefined) category.name = input.name
    if (input.parentId !== undefined) {
      category.parent = input.parentId ? await this.resolveParent(id, input.parentId) : undefined
    }
    await this.em.flush()
    return category
  }

  /**
   * Validates a proposed parent against the "one nesting level" rule: a category cannot be its
   * own parent, the parent must exist and must itself be top-level, and a category that already
   * has sub-categories cannot become a sub-category.
   */
  private async resolveParent(categoryId: string | null, parentId: string): Promise<Category> {
    if (categoryId && parentId === categoryId) {
      throw new ConflictException('A category cannot be its own parent')
    }
    const parent = await this.em.findOne(Category, { id: parentId })
    if (!parent) throw new NotFoundException('Parent category not found')
    if (parent.parent) {
      throw new ConflictException('Categories can only be nested one level deep')
    }
    if (categoryId) {
      const childCount = await this.em.count(Category, { parent: categoryId })
      if (childCount > 0) {
        throw new ConflictException(
          'This category has sub-categories, so it cannot become a sub-category itself',
        )
      }
    }
    return parent
  }

  async archiveCategory(id: string): Promise<Category> {
    const category = await this.getCategory(id)
    const activeProducts = await this.em.count(Product, { category: id, archivedAt: null })
    if (activeProducts > 0) {
      throw new ConflictException({
        message: 'Reassign this category’s active products before removing it',
        productCount: activeProducts,
      })
    }
    category.archivedAt = new Date()
    await this.em.flush()
    return category
  }

  async unarchiveCategory(id: string): Promise<Category> {
    const category = await this.getCategory(id)
    category.archivedAt = undefined
    await this.em.flush()
    return category
  }

  // ============================================================================================
  // Producer categories
  // ============================================================================================

  async listProducerCategories(options: ListOptions = {}): Promise<ProducerCategory[]> {
    const where: FilterQuery<ProducerCategory> = options.includeArchived ? {} : { archivedAt: null }
    return this.em.find(ProducerCategory, where, { orderBy: { name: QueryOrder.ASC } })
  }

  async getProducerCategory(id: string): Promise<ProducerCategory> {
    const category = await this.em.findOne(ProducerCategory, { id })
    if (!category) throw new NotFoundException('Producer category not found')
    return category
  }

  async createProducerCategory(input: CreateProducerCategoryInput): Promise<ProducerCategory> {
    const category = new ProducerCategory()
    category.name = input.name
    this.em.persist(category)
    await this.em.flush()
    return category
  }

  async updateProducerCategory(
    id: string,
    input: UpdateProducerCategoryInput,
  ): Promise<ProducerCategory> {
    const category = await this.getProducerCategory(id)
    this.assertVersion(category.version, input.version)
    if (input.name !== undefined) category.name = input.name
    await this.em.flush()
    return category
  }

  async archiveProducerCategory(id: string): Promise<ProducerCategory> {
    const category = await this.getProducerCategory(id)
    const activeSuppliers = await this.em.count(Supplier, {
      producerCategories: id,
      archivedAt: null,
    } as FilterQuery<Supplier>)
    if (activeSuppliers > 0) {
      throw new ConflictException({
        message: 'Reassign this category’s active suppliers before removing it',
        supplierCount: activeSuppliers,
      })
    }
    category.archivedAt = new Date()
    await this.em.flush()
    return category
  }

  async unarchiveProducerCategory(id: string): Promise<ProducerCategory> {
    const category = await this.getProducerCategory(id)
    category.archivedAt = undefined
    await this.em.flush()
    return category
  }

  async supplierCountForProducerCategories(categoryIds: string[]): Promise<Map<string, number>> {
    const result = new Map<string, number>()
    if (categoryIds.length === 0) return result
    const idSet = new Set(categoryIds)
    const suppliers = await this.em.find(
      Supplier,
      { producerCategories: { $in: categoryIds }, archivedAt: null } as FilterQuery<Supplier>,
      { populate: ['producerCategories'], fields: ['producerCategories'] },
    )
    for (const supplier of suppliers) {
      for (const category of supplier.producerCategories.getItems()) {
        if (idSet.has(category.id)) {
          result.set(category.id, (result.get(category.id) ?? 0) + 1)
        }
      }
    }
    return result
  }

  async productCountFor(categoryIds: string[]): Promise<Map<string, number>> {
    return this.countActiveProductsBy('category', categoryIds)
  }

  async productCountForSuppliers(supplierIds: string[]): Promise<Map<string, number>> {
    return this.countActiveProductsBy('supplier', supplierIds)
  }

  private async countActiveProductsBy(
    field: 'category' | 'supplier',
    ids: string[],
  ): Promise<Map<string, number>> {
    const result = new Map<string, number>()
    if (ids.length === 0) return result
    const rows = await this.em.find(
      Product,
      { [field]: { $in: ids }, archivedAt: null } as FilterQuery<Product>,
      { fields: [field] },
    )
    for (const row of rows) {
      const key = (row[field] as { id: string }).id
      result.set(key, (result.get(key) ?? 0) + 1)
    }
    return result
  }

  // ============================================================================================
  // Products
  // ============================================================================================

  async listProducts(
    pagination: ProductPagination,
    sort?: ProductSorting,
    filter?: ProductFiltering,
    options: ListOptions = {},
  ): Promise<ProductsListResult> {
    const where: FilterQuery<Product> = options.includeArchived ? {} : { archivedAt: null }
    for (const item of filter ?? []) {
      if (item.property === 'supplierId') Object.assign(where, { supplier: item.value })
      if (item.property === 'categoryId') Object.assign(where, { category: item.value })
      if (item.property === 'saleMode') Object.assign(where, { saleMode: item.value })
      if (item.property === 'label') Object.assign(where, { labels: { $contains: [item.value] } })
      if (item.property === 'q' && item.value) {
        Object.assign(where, buildSearchFilter<Product>(item.value, PRODUCT_SEARCH_PATHS))
      }
    }

    const [products, total] = await this.em.findAndCount(Product, where, {
      populate: ['supplier', 'category', 'prices'],
      orderBy: this.resolveProductSort(sort),
      limit: pagination.pageSize,
      offset: pagination.offset,
    })
    return { products, total, pagination }
  }

  async getProductDetail(id: string): Promise<Product> {
    const product = await this.em.findOne(
      Product,
      { id },
      { populate: ['supplier', 'category', 'prices', 'prices.setByUser'] },
    )
    if (!product) throw new NotFoundException('Product not found')
    return product
  }

  async createProduct(input: CreateProductInput, userId: string): Promise<Product> {
    return this.em.transactional(async (em) => {
      const product = new Product()
      product.name = input.name
      product.description = input.description ?? undefined
      product.supplier = em.getReference(Supplier, input.supplierId)
      product.category = em.getReference(Category, input.categoryId)
      product.saleMode = input.saleMode
      product.selectionUnit = input.selectionUnit ?? undefined
      product.quantityStepGrams = input.quantityStepGrams ?? undefined
      product.orderingMode = input.orderingMode
      product.photos = input.photos ?? []
      product.labels = input.labels ?? []
      product.barcode = input.barcode ?? undefined
      product.averageWeightGrams = input.averageWeightGrams ?? undefined
      product.weightTolerancePercent = input.weightTolerancePercent ?? undefined

      const price = new ProductPrice()
      price.product = product
      price.amountCents = eurToCents(input.initialPriceEur)
      price.validFrom = new Date()
      price.setByUser = em.getReference(User, userId)
      product.prices.add(price)

      em.persist([product, price])
      return product
    })
  }

  async updateProduct(id: string, input: UpdateProductInput): Promise<Product> {
    const product = await this.getProductDetail(id)
    this.assertVersion(product.version, input.version)

    if (input.name !== undefined) product.name = input.name
    if (input.description !== undefined) product.description = input.description ?? undefined
    if (input.saleMode !== undefined && input.saleMode !== product.saleMode) {
      const hasOpenPrice = product.prices.getItems().some((price) => !price.validTo)
      if (hasOpenPrice) {
        throw new ConflictException(
          'Changing the sale mode changes what the price means — set a new price with the price endpoint at the same time',
        )
      }
      product.saleMode = input.saleMode
    }
    if (input.selectionUnit !== undefined) product.selectionUnit = input.selectionUnit ?? undefined
    if (input.quantityStepGrams !== undefined) {
      product.quantityStepGrams = input.quantityStepGrams ?? undefined
    }
    if (input.orderingMode !== undefined) product.orderingMode = input.orderingMode
    if (input.photos !== undefined) product.photos = input.photos
    if (input.labels !== undefined) product.labels = input.labels
    if (input.barcode !== undefined) product.barcode = input.barcode ?? undefined
    if (input.averageWeightGrams !== undefined) {
      product.averageWeightGrams = input.averageWeightGrams ?? undefined
    }
    if (input.weightTolerancePercent !== undefined) {
      product.weightTolerancePercent = input.weightTolerancePercent ?? undefined
    }
    if (input.supplierId !== undefined) {
      product.supplier = this.em.getReference(Supplier, input.supplierId)
    }
    if (input.categoryId !== undefined) {
      product.category = this.em.getReference(Category, input.categoryId)
    }

    await this.em.flush()
    return product
  }

  async setProductPrice(id: string, input: SetProductPriceInput, userId: string): Promise<Product> {
    return this.em.transactional(async (em) => {
      // Lock the product row so two concurrent price changes serialise: without this both
      // readers see the same open row, both close it, and both insert a new open row —
      // leaving two rows with `validTo IS NULL` and a corrupt "current price".
      const product = await em.findOne(Product, { id }, { lockMode: LockMode.PESSIMISTIC_WRITE })
      if (!product) throw new NotFoundException('Product not found')
      await em.populate(product, ['prices'])

      const effectiveFrom = input.effectiveFrom ?? new Date()
      const current = product.prices.getItems().find((price) => !price.validTo)
      if (current) {
        if (effectiveFrom < current.validFrom) {
          throw new ConflictException('The new price cannot start before the current price began')
        }
        current.validTo = effectiveFrom
        // Close the open row before inserting its replacement: the partial unique index
        // ("one open price per product") is checked per statement, not deferred.
        await em.flush()
      }

      const next = new ProductPrice()
      next.product = product
      next.amountCents = eurToCents(input.amountEur)
      next.validFrom = effectiveFrom
      next.setByUser = em.getReference(User, userId)
      product.prices.add(next)
      em.persist(next)

      try {
        await em.flush()
      } catch (error) {
        if (error instanceof UniqueConstraintViolationException) {
          throw new ConflictException('This product’s price just changed — reload and try again')
        }
        throw error
      }
      return product
    })
  }

  async archiveProduct(id: string): Promise<Product> {
    const product = await this.em.findOne(Product, { id })
    if (!product) throw new NotFoundException('Product not found')
    product.archivedAt = new Date()
    await this.em.flush()
    return product
  }

  async unarchiveProduct(id: string): Promise<Product> {
    const product = await this.em.findOne(Product, { id }, { populate: ['supplier', 'category'] })
    if (!product) throw new NotFoundException('Product not found')

    if (product.supplier.archivedAt) {
      throw new ConflictException('Unarchive the supplier first')
    }
    if (product.category.archivedAt) {
      throw new ConflictException('Unarchive the category first')
    }
    product.archivedAt = undefined
    await this.em.flush()
    return product
  }

  // ============================================================================================
  // Public shop
  // ============================================================================================

  /**
   * Categories the shop filter shows: every category with at least one non-archived product
   * filed directly under it, plus the (non-archived) parent of any such category — so a
   * top-level category whose products all sit in its children still appears. Each entry
   * carries its direct product count; the frontend sums a parent with its children.
   */
  async listShopCategories(): Promise<ShopCategoryEntry[]> {
    // Grouped SQL count instead of loading every active product row just to dedupe category
    // ids in JS — this backs a filter shown on every shop homepage visit.
    const counts = await this.em.countBy(Product, 'category', { where: { archivedAt: null } })
    const directIds = Object.keys(counts)
    if (directIds.length === 0) return []

    const withProducts = await this.em.find(
      Category,
      { id: { $in: directIds }, archivedAt: null },
      { populate: ['parent'], orderBy: { name: QueryOrder.ASC } },
    )

    const entries = new Map<string, ShopCategoryEntry>()
    for (const category of withProducts) {
      entries.set(category.id, { category, productCount: counts[category.id] ?? 0 })
      const parent = category.parent
      if (parent && !parent.archivedAt && !entries.has(parent.id)) {
        entries.set(parent.id, { category: parent, productCount: counts[parent.id] ?? 0 })
      }
    }
    return [...entries.values()].sort((a, b) =>
      a.category.name.localeCompare(b.category.name, 'fr'),
    )
  }

  async listShopProducts(
    pagination: ShopProductPagination,
    sort?: ShopProductSorting,
    filter?: ShopProductFiltering,
  ): Promise<ProductsListResult> {
    // Collect each clause separately and AND them: `categoryId` and `q` both need an `$or`,
    // so merging them onto one object would drop the first.
    const clauses: FilterQuery<Product>[] = []
    for (const item of filter ?? []) {
      if (item.property === 'categoryId') {
        // A top-level category also matches its children's products (one level deep).
        clauses.push({
          $or: [{ category: item.value }, { category: { parent: item.value } }],
        })
      }
      if (item.property === 'q' && item.value) {
        clauses.push(buildSearchFilter<Product>(item.value, SHOP_PRODUCT_SEARCH_PATHS))
      }
    }
    const where: FilterQuery<Product> =
      clauses.length > 0 ? { archivedAt: null, $and: clauses } : { archivedAt: null }

    const [products, total] = await this.em.findAndCount(Product, where, {
      populate: ['category', 'prices'],
      orderBy: this.resolveProductSort(sort),
      limit: pagination.pageSize,
      offset: pagination.offset,
    })
    return { products, total, pagination }
  }

  /** `404`s for an archived or unknown id — no "this exists but you can't see it" leak. */
  async getShopProductDetail(id: string): Promise<Product> {
    const product = await this.em.findOne(
      Product,
      { id, archivedAt: null },
      { populate: ['category', 'prices'] },
    )
    if (!product) throw new NotFoundException('Product not found')
    return product
  }

  // ============================================================================================
  // Helpers
  // ============================================================================================

  /** Shared by the admin and shop product lists — both only ever sort by name or createdAt. */
  private resolveProductSort(
    sort?: readonly { property: string; direction: string }[],
  ): { name: QueryOrder } | { createdAt: QueryOrder } {
    const sortItem = sort?.[0]
    const direction =
      sortItem && String(sortItem.direction).toUpperCase() === 'ASC'
        ? QueryOrder.ASC
        : QueryOrder.DESC
    return sortItem?.property === 'name' ? { name: direction } : { createdAt: direction }
  }

  private assertVersion(actual: number, sent: number): void {
    if (actual !== sent) {
      throw new ConflictException('This record changed since you opened it — reload and try again')
    }
  }

  /**
   * Copies the schedule onto the supplier. `scheduleActiveSince` moves to `now` when the schedule
   * goes from off to on, or when it stays on and one rule field changes, so a sending moment that
   * came before the change is never run or alerted. `scheduleHandledDay` is never written here.
   */
  private applyOrderSchedule(supplier: Supplier, schedule: SupplierOrderSchedule, now: Date): void {
    const before = {
      frequency: supplier.scheduleFrequency ?? null,
      weekParity: supplier.scheduleWeekParity ?? null,
      monthWeek: supplier.scheduleMonthWeek ?? null,
      distributionWeekday: supplier.scheduleDistributionWeekday ?? null,
      sendingWeekday: supplier.scheduleSendingWeekday ?? null,
      sendingHour: supplier.scheduleSendingHour ?? null,
    }
    const after = {
      frequency: schedule.frequency ?? null,
      weekParity: schedule.weekParity ?? null,
      monthWeek: schedule.monthWeek ?? null,
      distributionWeekday: schedule.distributionWeekday ?? null,
      sendingWeekday: schedule.sendingWeekday ?? null,
      sendingHour: schedule.sendingHour ?? null,
    }
    const ruleChanged = (Object.keys(after) as Array<keyof typeof after>).some(
      (key) => after[key] !== before[key],
    )
    if (schedule.enabled && (!supplier.scheduleEnabled || ruleChanged)) {
      supplier.scheduleActiveSince = now
    }
    supplier.scheduleEnabled = schedule.enabled
    supplier.scheduleFrequency = after.frequency ?? undefined
    supplier.scheduleWeekParity = after.weekParity ?? undefined
    supplier.scheduleMonthWeek = after.monthWeek ?? undefined
    supplier.scheduleDistributionWeekday = after.distributionWeekday ?? undefined
    supplier.scheduleSendingWeekday = after.sendingWeekday ?? undefined
    supplier.scheduleSendingHour = after.sendingHour ?? undefined
  }

  private stripNullish<T extends Record<string, unknown>>(input: T): Partial<T> {
    return Object.fromEntries(
      Object.entries(input).filter(([, value]) => value !== null && value !== undefined),
    ) as Partial<T>
  }
}
